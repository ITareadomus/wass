import mysql from "mysql2/promise";
import { databaseConfig } from "../../config/database";
import { query } from "../../shared/pg-db";
import {
  buildKeyRegistry,
  calendarDateInRome,
  daysSinceWorkDate,
  hasClassicKey,
  isLostKeyListed,
  isLostKeyVisible,
  keyHandoverStatus,
  keyRegistryExceptionClientIds,
  logisticCodeKeys,
  staleUnreturnedHandovers,
  type KeyDayPresence,
  type KeyHandoverIdentity,
  type KeyHandoverStatus,
  type KeyPriorAlert,
  type KeyRegistryApartment,
  type KeyRegistryCleaner,
  type KeyRegistryCleanerInput,
  type KeyRegistryTaskInput,
} from "../../shared/key-registry";
import {
  loadStructureAccessBundlesByLogisticCodes,
  toDialogAccessBundles,
} from "./adam-structure-keys";
import type { StructureAccessBundle } from "../../shared/structure-access-keys";
import { loadTimeline } from "./workspace-files";

export type KeyRegistryPayload = {
  date: string;
  totals: { keys: number; warehouse: number; prepared: number; withCleaner: number; returned: number };
  cleaners: KeyRegistryCleaner[];
};

export type LostKeyRow = {
  workDate: string;
  taskId: number;
  logisticCode: string;
  cleanerId: number | null;
  cleanerName: string;
  matricola: string | null;
  aptCode: string | null;
  customerName: string | null;
  daysMissing: number;
  internalNote: string | null;
  driverKey: boolean;
};

export type LostKeysPayload = {
  today: string;
  keys: LostKeyRow[];
};

let tableReady = false;

export async function ensureHkKeyHandoverTable(): Promise<void> {
  if (tableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS hk_key_handovers (
      work_date DATE NOT NULL,
      task_id INTEGER NOT NULL,
      cleaner_id INTEGER NOT NULL,
      logistic_code TEXT NOT NULL,
      delivered BOOLEAN NOT NULL DEFAULT FALSE,
      delivered_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (work_date, task_id)
    )
  `);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS lost BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS lost_at TIMESTAMPTZ`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS cleaner_name TEXT`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS matricola TEXT`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS apt_code TEXT`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS customer_name TEXT`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS returned BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS returned_at TIMESTAMPTZ`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS driver_key BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS driver_key_at TIMESTAMPTZ`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS big_key BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS big_key_at TIMESTAMPTZ`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS prepared BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS prepared_at TIMESTAMPTZ`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS internal_note TEXT`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS bag_ready BOOLEAN NOT NULL DEFAULT FALSE`);
  await query(`ALTER TABLE hk_key_handovers ADD COLUMN IF NOT EXISTS bag_ready_at TIMESTAMPTZ`);
  tableReady = true;
  console.log("✅ PG: Tabella hk_key_handovers verificata");
}

function asText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function operationIdOf(task: any): number | null {
  const id = Number(task?.operation_id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function isConfirmedOperation(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function asClock(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  const match = text.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return text;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function readTimelineInputs(timeline: any): {
  cleaners: KeyRegistryCleanerInput[];
  tasks: KeyRegistryTaskInput[];
} {
  const cleaners: KeyRegistryCleanerInput[] = [];
  const tasks: KeyRegistryTaskInput[] = [];
  const seenCleaners = new Set<number>();

  for (const entry of timeline?.cleaners_assignments ?? []) {
    const cleanerId = Number(entry?.cleaner?.id);
    if (!Number.isInteger(cleanerId) || cleanerId <= 0) continue;
    if (!seenCleaners.has(cleanerId)) {
      seenCleaners.add(cleanerId);
      cleaners.push({
        id: cleanerId,
        name: asText(entry.cleaner?.name) ?? "",
        lastname: asText(entry.cleaner?.lastname) ?? "",
      });
    }

    for (const task of entry?.tasks ?? []) {
      const taskId = Number(task?.task_id);
      const logisticCode = asText(task?.logistic_code);
      if (!Number.isInteger(taskId) || taskId <= 0 || !logisticCode) continue;
      const isPrimary =
        task?.is_primary === true ? true : task?.is_primary === false ? false : null;
      const sequence = Number(task?.sequence);
      tasks.push({
        taskId,
        logisticCode,
        cleanerId,
        sequence: Number.isFinite(sequence) ? sequence : 0,
        startTime: asClock(task?.start_time),
        address: asText(task?.address),
        aptCode: asText(task?.apt_code),
        customerName: asText(task?.customer_name),
        customerId: (() => {
          const id = Number(task?.client_id);
          return Number.isInteger(id) && id > 0 ? id : null;
        })(),
        interventionType: null,
        isPrimary,
        operationId: operationIdOf(task),
        confirmedOperation: isConfirmedOperation(task?.confirmed_operation),
      });
    }
  }

  return { cleaners, tasks };
}

async function loadMatricole(cleanerIds: number[]): Promise<Map<number, string>> {
  const ids = [...new Set(cleanerIds.filter((id) => Number.isInteger(id) && id > 0))];
  const out = new Map<number, string>();
  if (ids.length === 0 || !databaseConfig.isMysqlConfigured()) return out;

  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: databaseConfig.mysql.host,
      port: databaseConfig.mysql.port,
      user: databaseConfig.mysql.user,
      password: databaseConfig.mysql.password,
      database: databaseConfig.mysql.database,
    });
    const placeholders = ids.map(() => "?").join(",");
    const [rows] = await connection.execute(
      `SELECT id, logistic_number FROM app_users WHERE id IN (${placeholders})`,
      ids
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const record = row as { id?: unknown; logistic_number?: unknown };
      const id = Number(record.id);
      const matricola = asText(record.logistic_number);
      if (Number.isInteger(id) && matricola) out.set(id, matricola);
    }
  } catch (error: any) {
    console.warn("⚠️ Registro chiavi: matricole non caricate:", error?.message || error);
  } finally {
    await connection?.end();
  }
  return out;
}

async function loadExceptionCustomerNames(): Promise<Set<string>> {
  const names = new Set<string>();
  const ids = [...(await loadExceptionClientIds())];
  if (ids.length === 0 || !databaseConfig.isMysqlConfigured()) return names;

  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: databaseConfig.mysql.host,
      port: databaseConfig.mysql.port,
      user: databaseConfig.mysql.user,
      password: databaseConfig.mysql.password,
      database: databaseConfig.mysql.database,
    });
    const placeholders = ids.map(() => "?").join(",");
    const [rows] = await connection.execute(
      `SELECT name FROM app_customers WHERE id IN (${placeholders})`,
      ids
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const name = asText((row as { name?: unknown }).name);
      if (name) names.add(name.toLocaleLowerCase("it"));
    }
  } catch (error: any) {
    console.warn("⚠️ Registro chiavi: nomi eccezioni non caricati:", error?.message || error);
  } finally {
    await connection?.end();
  }
  return names;
}

async function loadHandoverFlags(workDate: string): Promise<{
  preparedTaskIds: Set<number>;
  deliveredTaskIds: Set<number>;
  returnedTaskIds: Set<number>;
  lostTaskIds: Set<number>;
  driverTaskIds: Set<number>;
  bigTaskIds: Set<number>;
  bagTaskIds: Set<number>;
  noteByTaskId: Map<number, string>;
}> {
  const result = await query(
    `SELECT task_id, prepared, delivered, returned, lost, driver_key, big_key, bag_ready, internal_note FROM hk_key_handovers WHERE work_date = $1`,
    [workDate]
  );
  const preparedTaskIds = new Set<number>();
  const deliveredTaskIds = new Set<number>();
  const returnedTaskIds = new Set<number>();
  const lostTaskIds = new Set<number>();
  const driverTaskIds = new Set<number>();
  const bigTaskIds = new Set<number>();
  const bagTaskIds = new Set<number>();
  const noteByTaskId = new Map<number, string>();
  for (const row of result.rows) {
    const taskId = Number(row.task_id);
    if (!Number.isInteger(taskId)) continue;
    if (row.prepared === true) preparedTaskIds.add(taskId);
    if (row.delivered === true) deliveredTaskIds.add(taskId);
    if (row.returned === true) returnedTaskIds.add(taskId);
    if (row.lost === true) lostTaskIds.add(taskId);
    if (row.driver_key === true) driverTaskIds.add(taskId);
    if (row.big_key === true) bigTaskIds.add(taskId);
    if (row.bag_ready === true) bagTaskIds.add(taskId);
    const note = asText(row.internal_note);
    if (note) noteByTaskId.set(taskId, note);
  }
  return { preparedTaskIds, deliveredTaskIds, returnedTaskIds, lostTaskIds, driverTaskIds, bigTaskIds, bagTaskIds, noteByTaskId };
}

async function loadOperationNames(operationIds: number[]): Promise<Map<number, string>> {
  const ids = [...new Set(operationIds.filter((id) => Number.isInteger(id) && id > 0))];
  const out = new Map<number, string>();
  if (ids.length === 0 || !databaseConfig.isMysqlConfigured()) return out;

  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: databaseConfig.mysql.host,
      port: databaseConfig.mysql.port,
      user: databaseConfig.mysql.user,
      password: databaseConfig.mysql.password,
      database: databaseConfig.mysql.database,
    });
    const placeholders = ids.map(() => "?").join(",");
    const [rows] = await connection.execute(
      `SELECT o.id, l.name
       FROM app_structure_operation o
       LEFT JOIN app_structure_operation_langs l
         ON l.structure_operation_id = o.id AND l.id_lang = 1
       WHERE o.id IN (${placeholders})`,
      ids
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      const record = row as { id?: unknown; name?: unknown };
      const id = Number(record.id);
      const name = asText(record.name);
      if (Number.isInteger(id) && name) out.set(id, name);
    }
  } catch (error: any) {
    console.warn("⚠️ Registro chiavi: tipologie intervento non caricate:", error?.message || error);
  } finally {
    await connection?.end();
  }
  return out;
}

function bundlesForCode(
  logisticCode: string,
  byCode: Map<string, StructureAccessBundle[]>
): StructureAccessBundle[] {
  for (const key of logisticCodeKeys(logisticCode)) {
    const bundles = byCode.get(key);
    if (bundles?.length) return bundles;
  }
  return [];
}

async function accessFor(logisticCodes: string[]): Promise<{
  classicCodes: Set<string>;
  dialogBundles: Map<string, StructureAccessBundle[]>;
}> {
  const byCode = await loadStructureAccessBundlesByLogisticCodes(logisticCodes);
  const classicCodes = new Set<string>();
  const dialogBundles = new Map<string, StructureAccessBundle[]>();
  for (const [code, bundles] of byCode) {
    if (hasClassicKey(bundles)) {
      for (const key of logisticCodeKeys(code)) classicCodes.add(key);
    }
    const dialog = toDialogAccessBundles(bundles);
    if (dialog.length === 0) continue;
    for (const key of logisticCodeKeys(code)) dialogBundles.set(key, dialog);
  }
  return { classicCodes, dialogBundles };
}

export async function loadKeyRegistry(workDate: string): Promise<KeyRegistryPayload> {
  await ensureHkKeyHandoverTable();
  const timeline = await loadTimeline(workDate, "housekeeping");
  const { cleaners, tasks } = readTimelineInputs(timeline);
  const operationIds = tasks
    .filter((task) => task.confirmedOperation && task.operationId)
    .map((task) => task.operationId as number);
  const [access, handover, matricole, operationNames] = await Promise.all([
    accessFor(tasks.map((task) => task.logisticCode)),
    loadHandoverFlags(workDate),
    loadMatricole(cleaners.map((cleaner) => cleaner.id)),
    loadOperationNames(operationIds),
  ]);
  const { classicCodes, dialogBundles } = access;

  for (const task of tasks) {
    const operationId = task.operationId;
    task.interventionType =
      task.confirmedOperation && operationId ? operationNames.get(operationId) ?? null : null;
    task.keyBundles = bundlesForCode(task.logisticCode, dialogBundles);
  }

  for (const cleaner of cleaners) {
    cleaner.matricola = matricole.get(cleaner.id) ?? null;
  }

  const rows = buildKeyRegistry({
    cleaners,
    tasks,
    classicCodes,
    deliveredTaskIds: handover.deliveredTaskIds,
    preparedTaskIds: handover.preparedTaskIds,
    returnedTaskIds: handover.returnedTaskIds,
    lostTaskIds: handover.lostTaskIds,
    driverTaskIds: handover.driverTaskIds,
    bigTaskIds: handover.bigTaskIds,
    bagTaskIds: handover.bagTaskIds,
    exceptionClientIds: await loadExceptionClientIds(),
  });
  for (const cleaner of rows) {
    for (const apartment of cleaner.apartments) {
      apartment.internalNote =
        keyHandoverStatus(apartment) === "returned"
          ? null
          : handover.noteByTaskId.get(apartment.taskId) ?? null;
    }
  }
  const priorAlerts = await loadPriorAlerts(
    workDate,
    rows.flatMap((cleaner) => cleaner.apartments.map((apartment) => apartment.logisticCode))
  );
  attachPriorAlerts(rows, priorAlerts);
  const apartments = rows.flatMap((cleaner) => cleaner.apartments).filter((apartment) => apartment.physicalKey);
  const totals = {
    keys: apartments.length,
    warehouse: apartments.filter((apartment) => keyHandoverStatus(apartment) === "warehouse").length,
    prepared: apartments.filter((apartment) => keyHandoverStatus(apartment) === "prepared").length,
    withCleaner: apartments.filter((apartment) => keyHandoverStatus(apartment) === "with_cleaner").length,
    returned: apartments.filter((apartment) => keyHandoverStatus(apartment) === "returned").length,
  };

  return { date: workDate, totals, cleaners: rows };
}

async function loadPriorAlerts(workDate: string, logisticCodes: string[]): Promise<Map<string, KeyPriorAlert[]>> {
  const codes = [...new Set(logisticCodes.flatMap((code) => logisticCodeKeys(code)))];
  const byCode = new Map<string, KeyPriorAlert[]>();
  if (codes.length === 0) return byCode;
  const result = await query(
    `
      SELECT to_char(work_date, 'YYYY-MM-DD') AS work_date, logistic_code, cleaner_name, matricola, apt_code, customer_name, lost
      FROM hk_key_handovers
      WHERE work_date < $1::date
        AND logistic_code = ANY($2::text[])
        AND (lost = TRUE OR (delivered = TRUE AND returned = FALSE AND lost = FALSE))
      ORDER BY work_date DESC, logistic_code ASC
    `,
    [workDate, codes]
  );
  for (const row of result.rows) {
    const logisticCode = String(row.logistic_code ?? "");
    const workDay = asWorkDate(row.work_date);
    if (!logisticCode || !workDay) continue;
    const alert: KeyPriorAlert = {
      kind: row.lost === true ? "lost" : "unreturned",
      workDate: workDay,
      logisticCode,
      cleanerName: asText(row.cleaner_name) ?? "",
      matricola: asText(row.matricola),
      aptCode: asText(row.apt_code),
      customerName: asText(row.customer_name),
    };
    for (const key of logisticCodeKeys(logisticCode)) {
      const list = byCode.get(key) ?? [];
      list.push(alert);
      byCode.set(key, list);
    }
  }
  return byCode;
}

function attachPriorAlerts(rows: KeyRegistryCleaner[], byCode: Map<string, KeyPriorAlert[]>): void {
  for (const cleaner of rows) {
    for (const apartment of cleaner.apartments) {
      const seen = new Set<string>();
      const alerts: KeyPriorAlert[] = [];
      for (const key of logisticCodeKeys(apartment.logisticCode)) {
        for (const alert of byCode.get(key) ?? []) {
          const id = `${alert.kind}|${alert.workDate}|${alert.logisticCode}`;
          if (seen.has(id)) continue;
          seen.add(id);
          alerts.push(alert);
        }
      }
      alerts.sort((a, b) => b.workDate.localeCompare(a.workDate) || a.kind.localeCompare(b.kind));
      apartment.priorAlerts = alerts;
    }
  }
}

async function loadExceptionClientIds(): Promise<Set<number>> {
  try {
    const { pgSettingsService } = await import("./pg-settings-service");
    await pgSettingsService.ensureTables();
    const settings = await pgSettingsService.getSettings("app_settings");
    return keyRegistryExceptionClientIds(settings);
  } catch (error: any) {
    console.warn("⚠️ Registro chiavi: eccezioni cliente non caricate:", error?.message || error);
    return new Set();
  }
}

function assertKeyStatesEnabled(apartment: KeyRegistryApartment): void {
  if (apartment.keyStatesLocked) {
    throw new Error("Stati chiave disattivati per questo cliente");
  }
}

function findRegistryApartment(
  registry: KeyRegistryPayload,
  taskId: number
): { cleaner: KeyRegistryCleaner; apartment: KeyRegistryApartment } | null {
  for (const cleaner of registry.cleaners) {
    const apartment = cleaner.apartments.find((item) => item.taskId === taskId);
    if (apartment) return { cleaner, apartment };
  }
  return null;
}

export async function setKeyLost(
  workDate: string,
  taskId: number
): Promise<{ taskId: number; lost: true }> {
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  if (!found) {
    throw new Error("Appartamento non presente nel registro di questa giornata");
  }
  assertKeyStatesEnabled(found.apartment);
  const cleanerName = [found.cleaner.name, found.cleaner.lastname].filter(Boolean).join(" ").trim();
  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, delivered, lost, lost_at,
        cleaner_name, matricola, apt_code, customer_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, FALSE, TRUE, NOW(), $5, $6, $7, $8, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        lost = TRUE,
        lost_at = COALESCE(hk_key_handovers.lost_at, NOW()),
        returned = FALSE,
        returned_at = NULL,
        cleaner_name = EXCLUDED.cleaner_name,
        matricola = EXCLUDED.matricola,
        apt_code = EXCLUDED.apt_code,
        customer_name = EXCLUDED.customer_name,
        updated_at = NOW()
    `,
    [
      workDate,
      taskId,
      found.cleaner.cleanerId,
      found.apartment.logisticCode,
      cleanerName || null,
      found.cleaner.matricola,
      found.apartment.aptCode,
      found.apartment.customerName,
    ]
  );
  return { taskId, lost: true };
}

export async function setKeyDriver(
  workDate: string,
  taskId: number,
  taken: boolean
): Promise<{ taskId: number; driverKey: boolean }> {
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  if (!found) {
    throw new Error("Appartamento non presente nel registro di questa giornata");
  }
  assertKeyStatesEnabled(found.apartment);
  const cleanerName = [found.cleaner.name, found.cleaner.lastname].filter(Boolean).join(" ").trim();
  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, prepared, prepared_at,
        delivered, delivered_at, returned, returned_at,
        driver_key, driver_key_at, cleaner_name, matricola, apt_code, customer_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, FALSE, NULL,
        FALSE, NULL, FALSE, NULL,
        $5, CASE WHEN $5 THEN NOW() ELSE NULL END, $6, $7, $8, $9, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        driver_key = EXCLUDED.driver_key,
        driver_key_at = CASE
          WHEN EXCLUDED.driver_key THEN COALESCE(hk_key_handovers.driver_key_at, NOW())
          ELSE NULL
        END,
        cleaner_name = EXCLUDED.cleaner_name,
        matricola = EXCLUDED.matricola,
        apt_code = EXCLUDED.apt_code,
        customer_name = EXCLUDED.customer_name,
        updated_at = NOW()
    `,
    [
      workDate,
      taskId,
      found.cleaner.cleanerId,
      found.apartment.logisticCode,
      taken,
      cleanerName || null,
      found.cleaner.matricola,
      found.apartment.aptCode,
      found.apartment.customerName,
    ]
  );
  return { taskId, driverKey: taken };
}

export async function setKeyBig(
  workDate: string,
  taskId: number,
  taken: boolean
): Promise<{ taskId: number; bigKey: boolean }> {
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  if (!found) {
    throw new Error("Appartamento non presente nel registro di questa giornata");
  }
  const cleanerName = [found.cleaner.name, found.cleaner.lastname].filter(Boolean).join(" ").trim();
  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, prepared, prepared_at,
        delivered, delivered_at, returned, returned_at,
        big_key, big_key_at, cleaner_name, matricola, apt_code, customer_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, FALSE, NULL,
        FALSE, NULL, FALSE, NULL,
        $5, CASE WHEN $5 THEN NOW() ELSE NULL END, $6, $7, $8, $9, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        big_key = EXCLUDED.big_key,
        big_key_at = CASE
          WHEN EXCLUDED.big_key THEN COALESCE(hk_key_handovers.big_key_at, NOW())
          ELSE NULL
        END,
        cleaner_name = EXCLUDED.cleaner_name,
        matricola = EXCLUDED.matricola,
        apt_code = EXCLUDED.apt_code,
        customer_name = EXCLUDED.customer_name,
        updated_at = NOW()
    `,
    [
      workDate,
      taskId,
      found.cleaner.cleanerId,
      found.apartment.logisticCode,
      taken,
      cleanerName || null,
      found.cleaner.matricola,
      found.apartment.aptCode,
      found.apartment.customerName,
    ]
  );
  return { taskId, bigKey: taken };
}

export async function setKeyBag(
  workDate: string,
  taskId: number,
  ready: boolean
): Promise<{ taskId: number; bagReady: boolean }> {
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  if (!found) {
    throw new Error("Appartamento non presente nel registro di questa giornata");
  }
  const cleanerName = [found.cleaner.name, found.cleaner.lastname].filter(Boolean).join(" ").trim();
  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, prepared, prepared_at,
        delivered, delivered_at, returned, returned_at,
        bag_ready, bag_ready_at, cleaner_name, matricola, apt_code, customer_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, FALSE, NULL,
        FALSE, NULL, FALSE, NULL,
        $5, CASE WHEN $5 THEN NOW() ELSE NULL END, $6, $7, $8, $9, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        bag_ready = EXCLUDED.bag_ready,
        bag_ready_at = CASE
          WHEN EXCLUDED.bag_ready THEN COALESCE(hk_key_handovers.bag_ready_at, NOW())
          ELSE NULL
        END,
        cleaner_name = EXCLUDED.cleaner_name,
        matricola = EXCLUDED.matricola,
        apt_code = EXCLUDED.apt_code,
        customer_name = EXCLUDED.customer_name,
        updated_at = NOW()
    `,
    [
      workDate,
      taskId,
      found.cleaner.cleanerId,
      found.apartment.logisticCode,
      ready,
      cleanerName || null,
      found.cleaner.matricola,
      found.apartment.aptCode,
      found.apartment.customerName,
    ]
  );
  return { taskId, bagReady: ready };
}

const KEY_NOTE_MAX = 1000;

export async function setKeyNote(
  workDate: string,
  taskId: number,
  note: string
): Promise<{ taskId: number; internalNote: string | null }> {
  const internalNote = note.trim().slice(0, KEY_NOTE_MAX) || null;
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  if (!found) {
    await ensureHkKeyHandoverTable();
    const updated = await query(
      `
        UPDATE hk_key_handovers
        SET internal_note = $3, updated_at = NOW()
        WHERE work_date = $1
          AND task_id = $2
          AND (lost = TRUE OR (delivered = TRUE AND returned = FALSE AND lost = FALSE))
      `,
      [workDate, taskId, internalNote]
    );
    if (!updated.rowCount) {
      throw new Error("Appartamento non presente nel registro di questa giornata");
    }
    return { taskId, internalNote };
  }
  const cleanerName = [found.cleaner.name, found.cleaner.lastname].filter(Boolean).join(" ").trim();
  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, internal_note,
        cleaner_name, matricola, apt_code, customer_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        internal_note = EXCLUDED.internal_note,
        cleaner_name = EXCLUDED.cleaner_name,
        matricola = EXCLUDED.matricola,
        apt_code = EXCLUDED.apt_code,
        customer_name = EXCLUDED.customer_name,
        updated_at = NOW()
    `,
    [
      workDate,
      taskId,
      found.cleaner.cleanerId,
      found.apartment.logisticCode,
      internalNote,
      cleanerName || null,
      found.cleaner.matricola,
      found.apartment.aptCode,
      found.apartment.customerName,
    ]
  );
  return { taskId, internalNote };
}

export async function setKeyRecovered(
  workDate: string,
  taskId: number
): Promise<{ taskId: number; lost: false; delivered: true }> {
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  if (found) assertKeyStatesEnabled(found.apartment);
  await ensureHkKeyHandoverTable();
  const result = await query(
    `
      UPDATE hk_key_handovers
      SET lost = FALSE,
          lost_at = NULL,
          prepared = TRUE,
          prepared_at = COALESCE(prepared_at, NOW()),
          delivered = TRUE,
          delivered_at = COALESCE(delivered_at, NOW()),
          returned = TRUE,
          returned_at = COALESCE(returned_at, NOW()),
          internal_note = NULL,
          updated_at = NOW()
      WHERE work_date = $1 AND task_id = $2 AND lost = TRUE
    `,
    [workDate, taskId]
  );
  if (!result.rowCount) {
    throw new Error("Chiave smarrita non presente");
  }
  return { taskId, lost: false, delivered: true };
}

function asWorkDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  const text = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

export async function loadLostKeys(now = new Date()): Promise<LostKeysPayload> {
  return loadOutstandingKeys("lost", now);
}

export async function loadUnreturnedKeys(now = new Date()): Promise<LostKeysPayload> {
  await reconcileStaleUnreturnedKeys(now);
  return loadOutstandingKeys("unreturned", now);
}

function timelineKeyPresence(timeline: any): KeyDayPresence {
  const taskIds = new Set<number>();
  const codes = new Set<string>();
  for (const entry of timeline?.cleaners_assignments ?? []) {
    for (const task of entry?.tasks ?? []) {
      const taskId = Number(task?.task_id);
      const logisticCode = asText(task?.logistic_code);
      if (!Number.isInteger(taskId) || taskId <= 0 || !logisticCode) continue;
      taskIds.add(taskId);
      for (const key of logisticCodeKeys(logisticCode)) codes.add(key);
    }
  }
  return { taskIds, codes };
}

/** Chiude le righe non restituite rimaste aperte dopo una restituzione o un cambio di task. */
async function reconcileStaleUnreturnedKeys(now = new Date()): Promise<number> {
  await ensureHkKeyHandoverTable();
  const today = calendarDateInRome(now);
  const open = await query(
    `
      SELECT to_char(work_date, 'YYYY-MM-DD') AS work_date, task_id, logistic_code
      FROM hk_key_handovers
      WHERE delivered = TRUE AND returned = FALSE AND lost = FALSE
        AND work_date <= $1::date
    `,
    [today]
  );
  const outstanding: KeyHandoverIdentity[] = open.rows.flatMap((row) => {
    const workDate = asWorkDate(row.work_date);
    const taskId = Number(row.task_id);
    const logisticCode = asText(row.logistic_code);
    if (!workDate || !Number.isInteger(taskId) || taskId <= 0 || !logisticCode) return [];
    return [{ workDate, taskId, logisticCode }];
  });
  if (outstanding.length === 0) return 0;

  const codes = [...new Set(outstanding.flatMap((row) => logisticCodeKeys(row.logisticCode)))];
  const returnedRows = await query(
    `
      SELECT to_char(work_date, 'YYYY-MM-DD') AS work_date, task_id, logistic_code
      FROM hk_key_handovers
      WHERE returned = TRUE AND lost = FALSE
        AND work_date <= $1::date
        AND (
          logistic_code = ANY($2::text[])
          OR ltrim(logistic_code, '0') = ANY($2::text[])
        )
    `,
    [today, codes]
  );
  const returned: KeyHandoverIdentity[] = returnedRows.rows.flatMap((row) => {
    const workDate = asWorkDate(row.work_date);
    const taskId = Number(row.task_id);
    const logisticCode = asText(row.logistic_code);
    if (!workDate || !Number.isInteger(taskId) || taskId <= 0 || !logisticCode) return [];
    return [{ workDate, taskId, logisticCode }];
  });

  const dayByDate = new Map<string, KeyDayPresence | null>();
  for (const workDate of new Set(outstanding.map((row) => row.workDate))) {
    try {
      const timeline = await loadTimeline(workDate, "housekeeping");
      dayByDate.set(workDate, timeline ? timelineKeyPresence(timeline) : null);
    } catch (error: any) {
      console.warn(`⚠️ Registro chiavi: ricontrollo ${workDate} non letto:`, error?.message || error);
      dayByDate.set(workDate, null);
    }
  }

  const stale = staleUnreturnedHandovers(outstanding, returned, dayByDate);
  if (stale.length === 0) return 0;
  await query(
    `
      UPDATE hk_key_handovers AS handover
      SET returned = TRUE,
          returned_at = COALESCE(handover.returned_at, NOW()),
          updated_at = NOW()
      FROM unnest($1::date[], $2::int[]) AS stale(work_date, task_id)
      WHERE handover.work_date = stale.work_date
        AND handover.task_id = stale.task_id
        AND handover.returned = FALSE
        AND handover.lost = FALSE
    `,
    [stale.map((row) => row.workDate), stale.map((row) => row.taskId)]
  );
  console.log(`🔑 Registro chiavi: ${stale.length} chiavi non restituite riallineate`);
  return stale.length;
}

async function loadOutstandingKeys(
  kind: "lost" | "unreturned",
  now = new Date()
): Promise<LostKeysPayload> {
  await ensureHkKeyHandoverTable();
  const today = calendarDateInRome(now);
  const exceptionNames = await loadExceptionCustomerNames();
  const filter =
    kind === "lost"
      ? "lost = TRUE"
      : "delivered = TRUE AND returned = FALSE AND lost = FALSE";
  const dateFilter = "work_date <= $1::date";
  const result = await query(
    `
      SELECT to_char(work_date, 'YYYY-MM-DD') AS work_date, task_id, cleaner_id, logistic_code, cleaner_name, matricola, apt_code, customer_name, internal_note, driver_key
      FROM hk_key_handovers
      WHERE ${filter}
        AND ${dateFilter}
      ORDER BY work_date ASC, cleaner_name ASC NULLS LAST, logistic_code ASC
    `,
    [today]
  );
  const keys: LostKeyRow[] = [];
  for (const row of result.rows) {
    const workDate = asWorkDate(row.work_date);
    const visible = kind === "lost" ? isLostKeyListed(workDate, today) : isLostKeyVisible(workDate, today);
    if (!visible) continue;
    const customerName = asText(row.customer_name);
    if (customerName && exceptionNames.has(customerName.toLocaleLowerCase("it"))) continue;
    const cleanerId = Number(row.cleaner_id);
    keys.push({
      workDate,
      taskId: Number(row.task_id),
      logisticCode: String(row.logistic_code ?? ""),
      cleanerId: Number.isInteger(cleanerId) && cleanerId > 0 ? cleanerId : null,
      cleanerName: asText(row.cleaner_name) ?? "",
      matricola: asText(row.matricola),
      aptCode: asText(row.apt_code),
      customerName: asText(row.customer_name),
      daysMissing: daysSinceWorkDate(workDate, today),
      internalNote: asText(row.internal_note),
      driverKey: row.driver_key === true,
    });
  }
  return { today, keys };
}

export async function setKeyDelivered(
  workDate: string,
  taskId: number,
  delivered: boolean
): Promise<{ taskId: number; delivered: boolean }> {
  const registry = await loadKeyRegistry(workDate);
  let cleanerId = 0;
  let logisticCode = "";
  for (const cleaner of registry.cleaners) {
    const apartment = cleaner.apartments.find((item) => item.taskId === taskId);
    if (!apartment) continue;
    assertKeyStatesEnabled(apartment);
    cleanerId = cleaner.cleanerId;
    logisticCode = apartment.logisticCode;
    break;
  }
  if (!cleanerId || !logisticCode) {
    throw new Error("Appartamento non presente nel registro di questa giornata");
  }

  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, delivered, delivered_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, CASE WHEN $5 THEN NOW() ELSE NULL END, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        delivered = EXCLUDED.delivered,
        delivered_at = CASE
          WHEN EXCLUDED.delivered THEN COALESCE(hk_key_handovers.delivered_at, NOW())
          ELSE NULL
        END,
        updated_at = NOW()
    `,
    [workDate, taskId, cleanerId, logisticCode, delivered]
  );

  return { taskId, delivered };
}

const HANDOVER_FLAGS: Record<KeyHandoverStatus, { prepared: boolean; delivered: boolean; returned: boolean }> = {
  warehouse: { prepared: false, delivered: false, returned: false },
  prepared: { prepared: true, delivered: false, returned: false },
  with_cleaner: { prepared: true, delivered: true, returned: false },
  returned: { prepared: true, delivered: true, returned: true },
};

export async function setKeyHandover(
  workDate: string,
  taskId: number,
  status: KeyHandoverStatus
): Promise<{ taskId: number; status: KeyHandoverStatus }> {
  const registry = await loadKeyRegistry(workDate);
  const found = findRegistryApartment(registry, taskId);
  const flags = HANDOVER_FLAGS[status];
  let cleanerId = 0;
  let logisticCode = "";
  let cleanerName = "";
  let matricola: string | null = null;
  let aptCode: string | null = null;
  let customerName: string | null = null;
  if (found) {
    assertKeyStatesEnabled(found.apartment);
    cleanerId = found.cleaner.cleanerId;
    logisticCode = found.apartment.logisticCode;
    cleanerName = [found.cleaner.name, found.cleaner.lastname].filter(Boolean).join(" ").trim();
    matricola = found.cleaner.matricola;
    aptCode = found.apartment.aptCode;
    customerName = found.apartment.customerName;
  } else {
    const existing = await query(
      `
        SELECT cleaner_id, logistic_code, cleaner_name, matricola, apt_code, customer_name
        FROM hk_key_handovers
        WHERE work_date = $1::date AND task_id = $2
      `,
      [workDate, taskId]
    );
    const row = existing.rows[0];
    const storedCleanerId = Number(row?.cleaner_id);
    const storedCode = asText(row?.logistic_code);
    if (!row || !Number.isInteger(storedCleanerId) || storedCleanerId <= 0 || !storedCode) {
      throw new Error("Appartamento non presente nel registro di questa giornata");
    }
    cleanerId = storedCleanerId;
    logisticCode = storedCode;
    cleanerName = asText(row.cleaner_name) ?? "";
    matricola = asText(row.matricola);
    aptCode = asText(row.apt_code);
    customerName = asText(row.customer_name);
  }
  await query(
    `
      INSERT INTO hk_key_handovers (
        work_date, task_id, cleaner_id, logistic_code, prepared, prepared_at,
        delivered, delivered_at,
        returned, returned_at, lost, lost_at,
        cleaner_name, matricola, apt_code, customer_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, CASE WHEN $5 THEN NOW() ELSE NULL END,
        $6, CASE WHEN $6 THEN NOW() ELSE NULL END,
        $7, CASE WHEN $7 THEN NOW() ELSE NULL END, FALSE, NULL,
        $8, $9, $10, $11, NOW()
      )
      ON CONFLICT (work_date, task_id) DO UPDATE SET
        cleaner_id = EXCLUDED.cleaner_id,
        logistic_code = EXCLUDED.logistic_code,
        prepared = EXCLUDED.prepared,
        prepared_at = CASE
          WHEN EXCLUDED.prepared THEN COALESCE(hk_key_handovers.prepared_at, NOW())
          ELSE NULL
        END,
        delivered = EXCLUDED.delivered,
        delivered_at = CASE
          WHEN EXCLUDED.delivered THEN COALESCE(hk_key_handovers.delivered_at, NOW())
          ELSE NULL
        END,
        returned = EXCLUDED.returned,
        returned_at = CASE
          WHEN EXCLUDED.returned THEN COALESCE(hk_key_handovers.returned_at, NOW())
          ELSE NULL
        END,
        lost = FALSE,
        lost_at = NULL,
        cleaner_name = EXCLUDED.cleaner_name,
        matricola = EXCLUDED.matricola,
        apt_code = EXCLUDED.apt_code,
        customer_name = EXCLUDED.customer_name,
        internal_note = CASE WHEN EXCLUDED.returned THEN NULL ELSE hk_key_handovers.internal_note END,
        updated_at = NOW()
    `,
    [
      workDate,
      taskId,
      cleanerId,
      logisticCode,
      flags.prepared,
      flags.delivered,
      flags.returned,
      cleanerName || null,
      matricola,
      aptCode,
      customerName,
    ]
  );
  return { taskId, status };
}
