import type { Connection } from "mysql2/promise";

/** Nella join con app_housekeeping_report (stesso schema usato altrove in WASS). */
const REPORT_ROW_ACTIVE = `(r.deleted IS NULL OR r.deleted = 0)`;

function mysqlDayToIso(d: unknown): string {
  if (d == null) return "";
  if (typeof d === "string") {
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
  }
  if (d instanceof Date) {
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${mo}-${day}`;
  }
  return "";
}

/**
 * Giorni “lavorati” anche come solo collaboratore su un report (nessuna riga propria in app_housekeeping_report).
 * Arricchisce la stessa mappa usata per counter_days / streak.
 */
export async function mergeWorkedDaysFromReportCollaboration(
  conn: Connection,
  startWindowStr: string,
  endExclusiveStr: string,
  workedByUser: Map<number, Set<string>>
): Promise<void> {
  try {
    const [rows]: any = await conn.execute(
      `SELECT c.user_id AS user_id,
              DATE(COALESCE(c.updated_at, r.updated_at)) AS d
       FROM app_housekeeping_report_collaboration c
       INNER JOIN app_housekeeping_report r ON r.id = c.housekeeping_report_id
       WHERE COALESCE(c.updated_at, r.updated_at) >= ? AND COALESCE(c.updated_at, r.updated_at) < ?
         AND ${REPORT_ROW_ACTIVE}`,
      [startWindowStr, endExclusiveStr]
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = Number(row?.user_id);
      const ds = mysqlDayToIso(row?.d);
      if (!Number.isFinite(id) || !ds) continue;
      if (!workedByUser.has(id)) workedByUser.set(id, new Set());
      workedByUser.get(id)!.add(ds);
    }
  } catch (e: any) {
    console.warn("⚠️ app_housekeeping_report_collaboration (worked-days):", e?.message || e);
  }
}

/**
 * Ultimo giorno lavorato come collaboratore su task housekeeping (checkout del giro, cleaned=1).
 * Integra last_worked oltre al solo titolare (cleaned_by_us).
 */
export async function mergeLastWorkedFromHousekeepingCollaborations(
  conn: Connection,
  lastWorkedByUserId: Map<number, string>
): Promise<void> {
  try {
    const [rows]: any = await conn.execute(
      `SELECT c.user_id AS user_id,
              MAX(DATE(h.checkout)) AS d
       FROM app_housekeeping_collaborations c
       INNER JOIN app_housekeeping h ON h.id = c.housekeeping_id
       WHERE h.cleaned = 1
         AND h.checkout IS NOT NULL
         AND h.deleted_at IS NULL
         AND h.deleted_at_client IS NULL
         AND (c.deleted_at IS NULL OR c.deleted_at = 0)
       GROUP BY c.user_id`
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = Number(row?.user_id);
      const ds = mysqlDayToIso(row?.d);
      if (!Number.isFinite(id) || !ds) continue;
      const prev = lastWorkedByUserId.get(id);
      if (!prev || ds > prev) lastWorkedByUserId.set(id, ds);
    }
  } catch (e: any) {
    console.warn("⚠️ app_housekeeping_collaborations (last_worked):", e?.message || e);
  }
}

/** MAX(data) collaborazione-report per ultimo giorno con attività report (driver / display). */
export async function mergeLastWorkedFromReportCollaboration(
  conn: Connection,
  lastWorkedByUserId: Map<number, string>
): Promise<void> {
  try {
    const [rows]: any = await conn.execute(
      `SELECT c.user_id AS user_id,
              MAX(DATE(COALESCE(c.updated_at, r.updated_at))) AS d
       FROM app_housekeeping_report_collaboration c
       INNER JOIN app_housekeeping_report r ON r.id = c.housekeeping_report_id
       WHERE ${REPORT_ROW_ACTIVE}
       GROUP BY c.user_id`
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = Number(row?.user_id);
      const ds = mysqlDayToIso(row?.d);
      if (!Number.isFinite(id) || !ds) continue;
      const prev = lastWorkedByUserId.get(id);
      if (!prev || ds > prev) lastWorkedByUserId.set(id, ds);
    }
  } catch (e: any) {
    console.warn("⚠️ app_housekeeping_report_collaboration (last_worked):", e?.message || e);
  }
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function mondayOfYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const offset = dow === 0 ? 6 : dow - 1;
  return addDaysYmd(ymd, -offset);
}

function monthStartYmd(ymd: string): string {
  return `${ymd.slice(0, 8)}01`;
}

function nextMonthStartYmd(ymd: string): string {
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  if (month === 12) return `${year + 1}-01-01`;
  return `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/**
 * Giorni distinti con report (titolare o collaboratore) nella settimana e nel mese della data.
 * Stessa finestra usata per le ore settimanali/mensili: settimana lunedì–domenica, mese di calendario.
 */
export async function loadWorkedDayCounts(
  conn: Connection,
  workDate: string,
): Promise<Map<number, { weekly_days: number; monthly_days: number }>> {
  const counts = new Map<number, { weekly_days: number; monthly_days: number }>();
  const weekStart = mondayOfYmd(workDate);
  const weekEnd = addDaysYmd(weekStart, 7);
  const monthStart = monthStartYmd(workDate);
  const monthEnd = nextMonthStartYmd(workDate);
  const rangeStart = weekStart < monthStart ? weekStart : monthStart;
  const rangeEnd = weekEnd > monthEnd ? weekEnd : monthEnd;
  const workedByUser = new Map<number, Set<string>>();

  const addDay = (userId: unknown, day: unknown) => {
    const id = Number(userId);
    const ds = mysqlDayToIso(day);
    if (!Number.isFinite(id) || !ds) return;
    if (!workedByUser.has(id)) workedByUser.set(id, new Set());
    workedByUser.get(id)!.add(ds);
  };

  try {
    const [rows]: any = await conn.execute(
      `SELECT user_id, DATE(updated_at) AS d
       FROM app_housekeeping_report
       WHERE updated_at >= ? AND updated_at < ?
       GROUP BY user_id, DATE(updated_at)`,
      [rangeStart, rangeEnd],
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      addDay(row?.user_id, row?.d);
    }
  } catch (e: any) {
    console.warn("⚠️ app_housekeeping_report (weekly/monthly days):", e?.message || e);
  }

  await mergeWorkedDaysFromReportCollaboration(conn, rangeStart, rangeEnd, workedByUser);

  for (const [id, days] of workedByUser) {
    let weekly = 0;
    let monthly = 0;
    for (const ds of days) {
      if (ds >= weekStart && ds < weekEnd) weekly += 1;
      if (ds >= monthStart && ds < monthEnd) monthly += 1;
    }
    counts.set(id, { weekly_days: weekly, monthly_days: monthly });
  }
  return counts;
}

/** Collaboratori che hanno partecipato al report in workDate (per show_plus_one / has_report). */
export async function addCollaboratorUserIdsWithReportOnDate(
  conn: Connection,
  workDate: string,
  hasReportIds: Set<number>
): Promise<void> {
  try {
    const [rows]: any = await conn.execute(
      `SELECT DISTINCT c.user_id AS user_id
       FROM app_housekeeping_report_collaboration c
       INNER JOIN app_housekeeping_report r ON r.id = c.housekeeping_report_id
       WHERE DATE(COALESCE(c.updated_at, r.updated_at)) = ?
         AND ${REPORT_ROW_ACTIVE}`,
      [workDate]
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = Number(row?.user_id);
      if (Number.isFinite(id)) hasReportIds.add(id);
    }
  } catch (e: any) {
    console.warn("⚠️ app_housekeeping_report_collaboration (has_report):", e?.message || e);
  }
}
