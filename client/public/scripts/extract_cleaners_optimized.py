import mysql.connector
import sys
from datetime import datetime, timedelta
from db_config import db_config

# --- UTIL ---------------------------------------------------------------

def _today():
    return datetime.now().date()

def _monday_of(d):
    return d - timedelta(days=d.weekday())

def _month_start(d):
    return d.replace(day=1)

def _next_month_start(d):
    if d.month == 12:
        return d.replace(year=d.year + 1, month=1, day=1)
    return d.replace(month=d.month + 1, day=1)

def _daterange(start, end_excl):
    cur = start
    while cur < end_excl:
        yield cur
        cur += timedelta(days=1)

# --- CALCOLO DATE -------------------------------------------------------
# Manteniamo la stessa semantica dello script originale:
# - target_date = oggi se non specificato da argv
# - counter_days si basa su "ieri" rispetto ad OGGI reale
scope = "housekeeping"
if len(sys.argv) > 2:
    scope_arg = str(sys.argv[2]).strip().lower()
    if scope_arg in ("housekeeping", "office"):
        scope = scope_arg

if len(sys.argv) > 1:
    try:
        selected_date_str = sys.argv[1]
        target_date = datetime.strptime(selected_date_str, "%Y-%m-%d").date()
        print(f"📅 DATA SPECIFICATA DALL'INTERFACCIA: {selected_date_str}")
        print(f"✅ Generando dati cleaner per la data: {target_date}")
    except ValueError:
        print(f"❌ Formato data non valido: {sys.argv[1]}. Usando oggi come default.")
        target_date = _today()
        print(f"📅 Fallback - usando oggi: {target_date}")
else:
    target_date = _today()
    print(f"📅 NESSUNA DATA SPECIFICATA - usando oggi come default: {target_date}")
    print("⚠️ Per usare una data specifica, passa il parametro YYYY-MM-DD")

today = _today()
# Per "giorni consecutivi": ultimo giorno che conta è il giorno PRIMA della data selezionata
# (es. convocazioni per domani → conta fino a oggi; se oggi non ha lavorato → 0)
day_before_target = target_date - timedelta(days=1)

# IMPORTANTE: Calcola la settimana basandosi sulla target_date, NON su oggi
# Questo permette di vedere le ore corrette anche per date future
week_start = _monday_of(target_date)
week_end_excl = week_start + timedelta(days=7)  # [week_start, week_end_excl)
month_start = _month_start(target_date)
month_end_excl = _next_month_start(target_date)  # [month_start, month_end_excl)

# --- CONNESSIONE DB -----------------------------------------------------
conn = mysql.connector.connect(**db_config)
cur = conn.cursor(dictionary=True)

# 1) Lista cleaners scope-aware
# - office: solo user_role_id=17 (Cleaner Ufficio)
# - housekeeping: escludi role ufficio per evitare conflitti cross-scope in PostgreSQL
# NOTA: Leggiamo tw_start da ADAM per usarlo come default se non c'è custom PostgreSQL
if scope == "office":
    cur.execute("""
        SELECT id, name, lastname, user_role_id, active, contract_type_id, telegram_id, tw_start
        FROM app_users
        WHERE user_role_id = 17 AND active = 1;
    """)
else:
    cur.execute("""
        SELECT id, name, lastname, user_role_id, active, contract_type_id, telegram_id, tw_start
        FROM app_users
        WHERE user_role_id IN (7, 13, 15, 20) AND active = 1;
    """)
cleaners = cur.fetchall()

# 2) Ore settimanali (set-based, senza DATE(colonna))
cur.execute("""        SELECT user_id,
           ROUND(SUM(
               CASE
                 WHEN duration IS NULL OR duration = '' THEN 0
                 WHEN INSTR(duration, ':') > 0 THEN
                      CAST(SUBSTRING_INDEX(duration, ':', 1) AS DECIMAL(10,2))
                    + CAST(SUBSTRING_INDEX(duration, ':', -1) AS DECIMAL(10,2))/60
                 ELSE CAST(duration AS DECIMAL(10,2))
               END
           ), 2) AS weekly_hours
    FROM app_housekeeping_report
    WHERE updated_at >= %s AND updated_at < %s
    GROUP BY user_id
""", (week_start, week_end_excl))
weekly_rows = cur.fetchall()
weekly_hours = {r["user_id"]: float(r["weekly_hours"] or 0.0) for r in weekly_rows}

# 2b) Ore mensili (stessa fonte e stessa formula delle ore settimanali)
cur.execute("""        SELECT user_id,
           ROUND(SUM(
               CASE
                 WHEN duration IS NULL OR duration = '' THEN 0
                 WHEN INSTR(duration, ':') > 0 THEN
                      CAST(SUBSTRING_INDEX(duration, ':', 1) AS DECIMAL(10,2))
                    + CAST(SUBSTRING_INDEX(duration, ':', -1) AS DECIMAL(10,2))/60
                 ELSE CAST(duration AS DECIMAL(10,2))
               END
           ), 2) AS monthly_hours
    FROM app_housekeeping_report
    WHERE updated_at >= %s AND updated_at < %s
    GROUP BY user_id
""", (month_start, month_end_excl))
monthly_rows = cur.fetchall()
monthly_hours = {r["user_id"]: float(r["monthly_hours"] or 0.0) for r in monthly_rows}

# 3) Date lavorate nei 60 giorni prima della data selezionata (per streak rispetto a target_date)
# Streak = giorni consecutivi lavorati fino al giorno prima di target_date (es. convocazioni per domani → fino a oggi)
start_window = target_date - timedelta(days=60)
cur.execute("""        SELECT user_id, DATE(updated_at) AS d
    FROM app_housekeeping_report
    WHERE updated_at >= %s AND updated_at < %s
    GROUP BY user_id, DATE(updated_at)
    ORDER BY user_id, d DESC
""", (start_window, target_date))  # date strettamente prima di target_date

date_rows = cur.fetchall()
worked_dates = {}
for r in date_rows:
    worked_dates.setdefault(r["user_id"], set()).add(r["d"])

# 3b) Collaboratore-only: giorno conta se c'è riga in app_housekeeping_report_collaboration (join report)
try:
    cur.execute(
        """
        SELECT c.user_id, DATE(COALESCE(c.updated_at, r.updated_at)) AS d
        FROM app_housekeeping_report_collaboration c
        INNER JOIN app_housekeeping_report r ON r.id = c.housekeeping_report_id
        WHERE COALESCE(c.updated_at, r.updated_at) >= %s AND COALESCE(c.updated_at, r.updated_at) < %s
          AND (r.deleted IS NULL OR r.deleted = 0)
        GROUP BY c.user_id, DATE(COALESCE(c.updated_at, r.updated_at))
        """,
        (start_window, target_date),
    )
    for r in cur.fetchall():
        worked_dates.setdefault(r["user_id"], set()).add(r["d"])
except mysql.connector.Error as e:
    print(f"⚠️ app_housekeeping_report_collaboration (giorni lavorati): {e}")

def streak_ending_at(uid, last_day):
    """Conta i giorni consecutivi lavorati fino a last_day (incluso), andando indietro."""
    s = worked_dates.get(uid, set())
    if last_day not in s:
        return 0
    cnt = 0
    day = last_day
    while day in s:
        cnt += 1
        day = day - timedelta(days=1)
    return cnt

# 4) Assenze (ferie/malattia/permesso) nella data target – UNA query
# Qualsiasi riga in app_attendance nel periodo start_date–stop_date rende il cleaner non disponibile,
# indipendentemente da status (0 o 1).
cur.execute("""        SELECT user_id
    FROM app_attendance
    WHERE %s BETWEEN start_date AND stop_date
    GROUP BY user_id
""", (target_date,))
leave_set = {r["user_id"] for r in cur.fetchall()}

# 5) Preferenze cliente – UNA query
cur.execute("""        SELECT user_id, GROUP_CONCAT(customer_id ORDER BY customer_id) AS preferred_customers
    FROM app_customer_user
    GROUP BY user_id
""" )
prefs_map = {}
for r in cur.fetchall():
    pref = r.get("preferred_customers") or ""
    if pref:
        prefs_map[r["user_id"]] = [int(x) for x in pref.split(",") if x]
    else:
        prefs_map[r["user_id"]] = []

# --- CARICA CLEANERS ESISTENTI DA PostgreSQL (per preservarli) ----------------
# IMPORTANTE: I cleaners esistenti in PostgreSQL devono essere preservati
# anche se non esistono più in ADAM (potrebbero essere stati aggiunti manualmente)
custom_start_times = {}
existing_pg_cleaners = {}  # {cleaner_id: full_cleaner_data}
target_date_str = target_date.strftime("%Y-%m-%d")
try:
    import psycopg2
    from psycopg2.extras import RealDictCursor
    import os
    db_url = os.environ.get("DATABASE_URL")
    if db_url:
        from urllib.parse import urlparse
        parsed = urlparse(db_url)
        pg_config = {
            "host": parsed.hostname,
            "port": parsed.port or 5432,
            "user": parsed.username,
            "password": parsed.password,
            "database": parsed.path.lstrip("/"),
            "sslmode": "require"
        }
        try:
            pg_conn = psycopg2.connect(**pg_config)
            pg_cur = pg_conn.cursor(cursor_factory=RealDictCursor)
            # Leggi TUTTI i cleaners esistenti da PostgreSQL per questa data
            # Li preserveremo se non sono in ADAM
            roster_sql = """
                SELECT c.cleaner_id, c.name, c.lastname, c.role, c.active, c.ranking,
                       c.counter_hours, c.monthly_hours, c.counter_days, c.available, c.contract_type,
                       c.preferred_customers, c.telegram_id, c.start_time, c.end_time,
                       COALESCE(c.start_time_manual, false) AS start_time_manual,
                       COALESCE(c.end_time_manual, false) AS end_time_manual,
                       a.default_start_time,
                       a.default_end_time,
                       a.preferred_customers AS anagrafica_preferred,
                       COALESCE(a.preferred_customers_custom, false) AS preferred_customers_custom
                FROM cleaners c
                LEFT JOIN cleaner_anagrafica a ON a.cleaner_id = c.cleaner_id
                WHERE c.work_date = %s
                  AND {role_filter}
            """
            role_filter = (
                "LOWER(TRIM(COALESCE(c.role, ''))) = 'ufficio'"
                if scope == "office"
                else "LOWER(TRIM(COALESCE(c.role, ''))) <> 'ufficio'"
            )
            pg_cur.execute(roster_sql.format(role_filter=role_filter), (target_date_str,))
            for row in pg_cur.fetchall():
                cid = row["cleaner_id"]
                manual_start = bool(row.get("start_time_manual"))
                manual_end = bool(row.get("end_time_manual"))
                existing_pg_cleaners[cid] = {
                    "id": cid,
                    "name": row["name"],
                    "lastname": row["lastname"],
                    "role": row["role"],
                    "active": row["active"],
                    "ranking": row["ranking"],
                    "counter_hours": float(row["counter_hours"]) if row["counter_hours"] else 0.0,
                    "monthly_hours": float(row["monthly_hours"]) if row.get("monthly_hours") else 0.0,
                    "counter_days": int(row["counter_days"]) if row["counter_days"] else 0,
                    "available": row["available"],
                    "contract_type": row["contract_type"],
                    "preferred_customers": row["preferred_customers"] or [],
                    "telegram_id": row["telegram_id"],
                    "start_time": row["start_time"],
                    "end_time": row.get("end_time"),
                    "start_time_manual": manual_start,
                    "end_time_manual": manual_end,
                    "default_start_time": row.get("default_start_time") or None,
                    "default_end_time": row.get("default_end_time") or None,
                    "anagrafica_preferred": row.get("anagrafica_preferred") or [],
                    "preferred_customers_custom": bool(row.get("preferred_customers_custom")),
                }
                if manual_start and row["start_time"]:
                    custom_start_times[cid] = row["start_time"]
            if existing_pg_cleaners:
                print(f"✅ Trovati {len(existing_pg_cleaners)} cleaners esistenti in PostgreSQL per {target_date_str}")
            if custom_start_times:
                print(f"✅ Trovati {len(custom_start_times)} start_time custom da PostgreSQL")
            pg_cur.close()
            pg_conn.close()
        except Exception as pg_error:
            print(f"⚠️ Impossibile leggere da PostgreSQL: {pg_error}, continuo con tw_start come default")
    else:
        print(f"⚠️ DATABASE_URL non disponibile, uso tw_start come default")
except ImportError:
    print(f"⚠️ psycopg2 non disponibile, uso tw_start come default")

# --- COSTRUZIONE OUTPUT -------------------------------------------------
cleaners_data = []
contract_map = {1: "A", 2: "B", 3: "C", 4: "a chiamata"}

for u in cleaners:
    cid = u["id"] # cleaner ID
    role_id = u.get("user_role_id")
    if role_id == 20:
        role = "Straordinario"
    elif role_id == 15:
        role = "Premium"
    elif role_id == 17:
        role = "Ufficio"
    elif role_id == 13:
        role = "Formatore"
    else:
        role = "Standard"
    available = 0 if cid in leave_set else 1

    # Gerarchia orari:
    # 1. Orario già modificato per questa data
    # 2. Orario predefinito salvato in anagrafica
    # 3. tw_start da ADAM per l'inizio, altrimenti None
    pg_row = existing_pg_cleaners.get(cid)
    if pg_row and pg_row.get("start_time_manual") and pg_row.get("start_time"):
        start_time = pg_row["start_time"]
    elif pg_row and pg_row.get("default_start_time"):
        start_time = pg_row["default_start_time"]
    else:
        adam_tw_start = u.get("tw_start")
        start_time = adam_tw_start if adam_tw_start else None

    if pg_row and pg_row.get("end_time_manual") and pg_row.get("end_time"):
        end_time = pg_row["end_time"]
    elif pg_row and pg_row.get("default_end_time"):
        end_time = pg_row["default_end_time"]
    else:
        end_time = pg_row.get("end_time") if pg_row and pg_row.get("end_time") else None

    if pg_row and pg_row.get("preferred_customers_custom"):
        preferred_customers = pg_row.get("anagrafica_preferred") or []
    else:
        preferred_customers = prefs_map.get(cid, [])

    # counter_hours: ore lavorate nella settimana target da app_housekeeping_report (query #2)
    counter_hours = weekly_hours.get(cid, 0.0)
    # monthly_hours: ore lavorate nel mese della data target (stessa fonte)
    monthly_hours_value = monthly_hours.get(cid, 0.0)

    # counter_days: giorni consecutivi lavorati fino al giorno prima della data target.
    # - Se target_date > oggi (es. programma di domani): lo streak si basa su day_before_target (oggi).
    #   Se oggi non ha report → streak = 0 (corretto: per domani partiamo da 0).
    # - Se target_date == oggi: usiamo last_reported così non si azzera se è in programma oggi ma non ha ancora compilato il report.
    if target_date > today:
        if cid in worked_dates and day_before_target in worked_dates[cid]:
            counter_days = int(streak_ending_at(cid, day_before_target))
        else:
            counter_days = 0
    else:
        last_reported = None
        if cid in worked_dates:
            candidates = [d for d in worked_dates[cid] if d <= day_before_target]
            if candidates:
                last_reported = max(candidates)
        counter_days = int(streak_ending_at(cid, last_reported)) if last_reported is not None else 0

    cleaner = {
        "id": cid,
        "name": u.get("name"),
        "lastname": u.get("lastname"),
        "role": role,
        "active": bool(u.get("active")),
        "ranking": 0,
        "counter_hours": counter_hours,
        "monthly_hours": monthly_hours_value,
        "counter_days": counter_days,
        "available": bool(available),
        "contract_type": contract_map.get(u.get("contract_type_id"), u.get("contract_type_id")),
        "preferred_customers": preferred_customers,
        "telegram_id": u.get("telegram_id"),
        "start_time": start_time,
        "end_time": end_time,
    }
    cleaners_data.append(cleaner)

# Solo gli utenti ADAM con active = 1. Chi non è più attivo non viene riportato
# dalla copia già presente in PostgreSQL.
print(f"👥 Cleaners attivi in ADAM: {len(cleaners_data)}")

# SALVATAGGIO SU POSTGRESQL VIA API (UNICA DESTINAZIONE)
# Il file cleaners.json non viene più utilizzato - PostgreSQL è la fonte unica
from api_client import ApiClient

print(f"📅 Data target: {target_date_str}")
print(f"👥 Cleaners trovati: {len(cleaners_data)}")

api = ApiClient(scope=scope)
result = api.save_cleaners(target_date_str, cleaners_data)
print(f"✅ Cleaners salvati su PostgreSQL via API: {result.get('message', 'OK')}")
print(f"🔄 Completato - {len(cleaners_data)} cleaners salvati per {target_date_str}")