import * as mysql from "mysql2/promise";
import { formatInTimeZone } from "date-fns-tz";
import { databaseConfig } from "../../config/database";
import { ADAM_ACTIVE_STRUCTURE_JOIN_FROM_HOUSEKEEPING } from "./adam-active-structure-join";
import * as workspaceFiles from "./workspace-files";
import { pgDailyAssignmentsService } from "./pg-daily-assignments-service";
import { recalculateCleanerTimes } from "./housekeeping-recalculate-times";
import {
  hasManualCleaningSplit,
  hasManualCleaningTime,
  WASS_CLEANING_SPLIT_MANUAL_REASON,
  WASS_CLEANING_TIME_MANUAL_REASON,
  withManualCleaningSplitReason,
  withManualCleaningTimeReason,
} from "../../shared/wass-cleaning-time";
import {
  hasManualCheckin,
  hasManualCheckout,
  hasManualCustomerNote,
  hasManualOperation,
  hasManualPax,
  WASS_CHECKIN_CHECKOUT_MANUAL_REASON,
  WASS_CHECKIN_MANUAL_REASON,
  WASS_CHECKOUT_MANUAL_REASON,
  WASS_CUSTOMER_NOTE_MANUAL_REASON,
  WASS_OPERATION_MANUAL_REASON,
  WASS_PAX_MANUAL_REASON,
  withoutManualScheduleReason,
} from "../../shared/wass-manual-schedule";
import {
  classifyTaskPriority,
  parsePrioritySettings,
  priorityToContainerFormat,
} from "../../shared/taskPriorityClassification";

export type RefreshSyncMode = "apt" | "assignments";

export interface LockedConflictTask {
  task_id: number;
  logistic_code: number | null;
  locked_reason: string | null;
  currentCleanerId: number | null;
  adamCleanerId: number | null;
}

export interface AssignmentSyncResult {
  success: boolean;
  moved?: number;
  assigned?: number;
  /** Tolte dalla timeline (ADAM senza cleaner) e rimesse nei containers. */
  unassigned?: number;
  /** Tolte dalla timeline senza rientro nei containers: tipologia non gestita da WASS. */
  removedUnhandled?: number;
  /** Ignorate: tipologia non gestita da WASS e cleaner ADAM non convocato. */
  skippedReadonly?: number;
  collaborationUpdated?: number;
  recalculatedCleaners?: number;
  unlockedTaskIds?: number[];
  autoConvokedCleaners?: number;
  prunedEmptyCleaners?: number;
  error?: string;
}

interface AdamAssignmentRow {
  task_id: number;
  logistic_code: number | null;
  client_id: number | null;
  premium: boolean;
  address: string | null;
  lat: string | null;
  lng: string | null;
  cleaning_time: number;
  checkin_date: string | null;
  checkout_date: string | null;
  checkin_time: string | null;
  checkout_time: string | null;
  pax_in: number;
  pax_out: number;
  small_equipment: boolean;
  operation_id: number | null;
  confirmed_operation: boolean;
  straordinaria: boolean;
  type_apt: string | null;
  alias: string | null;
  customer_name: string | null;
  customer_reference: string | null;
  customer_note: string | null;
  primaryCleanerId: number | null;
  sequence: number;
  secondaryCleanerIds: number[];
  enableWassReadonly: boolean;
}

const PREASSIGNED_REASON_NORMAL = "preassigned_enable_wass";
const PREASSIGNED_REASON_READONLY = "preassigned_enable_wass_readonly";

function isTrue(value: any): boolean {
  return value === true || value === 1 || value === "1";
}

function applyPreassignedMode(task: any, mode: "normal" | "readonly"): any {
  const reasons = Array.isArray(task?.reasons) ? task.reasons : [];
  const nextReasons: string[] = [];
  const seen = new Set<string>();
  for (const entry of reasons) {
    const reason = String(entry ?? "").trim();
    if (
      !reason ||
      seen.has(reason) ||
      reason === PREASSIGNED_REASON_NORMAL ||
      reason === PREASSIGNED_REASON_READONLY
    ) {
      continue;
    }
    seen.add(reason);
    nextReasons.push(reason);
  }
  nextReasons.push(
    mode === "readonly" ? PREASSIGNED_REASON_READONLY : PREASSIGNED_REASON_NORMAL
  );
  task.reasons = nextReasons;
  task.preAssignedMode = mode;
  return task;
}

function mapStructureTypeToLetter(structureTypeId: number): string {
  const map: Record<number, string> = { 1: "A", 2: "B", 3: "C", 4: "D", 5: "E", 6: "F" };
  return map[structureTypeId] || "X";
}

function getRomeTimestamp(): string {
  return formatInTimeZone(new Date(), "Europe/Rome", "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function normalizeIdSet(ids: Iterable<number | null | undefined>): number[] {
  return Array.from(
    new Set(
      Array.from(ids)
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0)
    )
  ).sort((a, b) => a - b);
}

function sameIdSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Stessi ruoli di extract_cleaners_optimized.py: solo personale cleaner. */
const HOUSEKEEPING_CLEANER_ROLE_IDS = [7, 13, 15, 20];
const OFFICE_CLEANER_ROLE_IDS = [17];

let activeHousekeepingCleanerIdsCache: { at: number; ids: Set<number> } | null = null;

/** Cleaner operativi attivi: Standard, Premium, Straordinario, Formatore. Non ufficio e non altri dipendenti. */
export async function loadActiveHousekeepingCleanerIds(): Promise<Set<number> | null> {
  if (activeHousekeepingCleanerIdsCache && Date.now() - activeHousekeepingCleanerIdsCache.at < 60_000) {
    return activeHousekeepingCleanerIdsCache.ids;
  }
  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: databaseConfig.mysql.host,
      port: databaseConfig.mysql.port,
      user: databaseConfig.mysql.user,
      password: databaseConfig.mysql.password,
      database: databaseConfig.mysql.database,
    });
    const [rows]: any = await connection.execute(
      `SELECT id FROM app_users WHERE active = 1 AND user_role_id IN (${HOUSEKEEPING_CLEANER_ROLE_IDS.join(",")})`
    );
    const ids = new Set<number>(
      (Array.isArray(rows) ? rows : [])
        .map((row: any) => Number(row?.id))
        .filter((id: number) => Number.isInteger(id) && id > 0)
    );
    activeHousekeepingCleanerIdsCache = { at: Date.now(), ids };
    return ids;
  } catch (error) {
    console.warn("⚠️ Elenco cleaner operativi ADAM non disponibile:", error);
    return activeHousekeepingCleanerIdsCache?.ids ?? null;
  } finally {
    if (connection) {
      try {
        await connection.end();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Ricontrolla su ADAM il ruolo degli utenti indicati sulle task.
 * Restituisce solo gli id con ruolo cleaner dello scope.
 */
async function fetchCleanerRoleUserIds(
  userIds: number[],
  scope: "housekeeping" | "office"
): Promise<Set<number>> {
  const ids = normalizeIdSet(userIds);
  if (ids.length === 0) return new Set();
  const roleIds =
    scope === "office" ? OFFICE_CLEANER_ROLE_IDS : HOUSEKEEPING_CLEANER_ROLE_IDS;
  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: databaseConfig.mysql.host,
      port: databaseConfig.mysql.port,
      user: databaseConfig.mysql.user,
      password: databaseConfig.mysql.password,
      database: databaseConfig.mysql.database,
    });
    const [rows]: any = await connection.execute(
      `
        SELECT id
        FROM app_users
        WHERE id IN (${ids.map(() => "?").join(",")})
          AND user_role_id IN (${roleIds.map(() => "?").join(",")})
      `,
      [...ids, ...roleIds]
    );
    return new Set(
      (Array.isArray(rows) ? rows : [])
        .map((row: any) => Number(row?.id))
        .filter((id: number) => Number.isFinite(id) && id > 0)
    );
  } finally {
    if (connection) {
      try {
        await connection.end();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Stato ADAM della giornata sulle operazioni di interesse WASS, incluse le task
 * senza cleaner: la sync è uno specchio, quindi anche l'assenza di assegnazione
 * è un'informazione da riportare in timeline.
 */
async function fetchAdamAssignmentsForDate(
  workDate: string,
  scope: "housekeeping" | "office",
  extraTaskIds: number[] = []
): Promise<AdamAssignmentRow[]> {
  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: databaseConfig.mysql.host,
      port: databaseConfig.mysql.port,
      user: databaseConfig.mysql.user,
      password: databaseConfig.mysql.password,
      database: databaseConfig.mysql.database,
    });

    const officeFilter =
      scope === "office"
        ? "AND h.operation_id IN (15, 38)"
        : `AND (COALESCE(o.enable_wass, 0) = 1 OR COALESCE(o.enable_wass_readonly, 0) = 1)`;

    const includedTaskIds = Array.from(
      new Set(
        extraTaskIds.filter((id) => Number.isFinite(id) && id > 0)
      )
    );
    const extraIdClause =
      includedTaskIds.length > 0
        ? `OR h.id IN (${includedTaskIds.map(() => "?").join(",")})`
        : "";

    const [rows]: any = await connection.execute(
      `
        SELECT
          h.id AS task_id,
          s.logistic_code AS logistic_code,
          s.customer_id AS client_id,
          s.premium AS premium,
          s.address1 AS address,
          s.lat,
          s.lng,
          (
              SELECT duration_minutes
              FROM app_structure_timings ast
              WHERE ast.structure_type_id = s.structure_type_id
                  AND ast.customer_id = s.customer_id
                  AND ast.structure_operation_id = (
                      CASE WHEN h.operation_id = 0 THEN 2 ELSE h.operation_id END
                  )
                  AND ast.structure_activity_id = h.activity_id
                  AND ast.data_contratto <= h.checkout
                  AND ast.deleted_at IS NULL
              ORDER BY ast.data_contratto DESC
              LIMIT 1
          ) AS cleaning_time,
          h.checkin,
          h.checkout,
          h.checkin_time,
          h.checkout_time,
          h.checkin_pax AS pax_in,
          h.checkout_pax AS pax_out,
          s.structure_type_id,
          h.operation_id,
          c.alias AS alias,
          c.name AS customer_name,
          s.customer_structure_reference AS customer_reference,
          h.notes AS customer_note,
          h.cleaned_by_us AS primary_cleaner_id,
          h.sequence AS adam_sequence,
          COALESCE(o.enable_wass_readonly, 0) AS enable_wass_readonly
        FROM app_housekeeping h
        ${ADAM_ACTIVE_STRUCTURE_JOIN_FROM_HOUSEKEEPING}
        LEFT JOIN app_customers c ON s.customer_id = c.id
        LEFT JOIN app_structure_operation o ON o.id = h.operation_id
        WHERE h.deleted_at IS NULL
          AND h.deleted_at_client IS NULL
          AND (
            (
              h.checkout = ?
              AND s.lat IS NOT NULL AND s.lng IS NOT NULL
              AND s.lat != '' AND s.lng != ''
              AND s.lat != '0' AND s.lng != '0'
              ${officeFilter}
            )
            ${extraIdClause}
          )
        ORDER BY h.cleaned_by_us ASC, h.sequence ASC, h.id ASC
      `,
      [workDate, ...includedTaskIds]
    );

    const list = Array.isArray(rows) ? rows : [];
    const taskIds = list
      .map((r: any) => Number(r?.task_id))
      .filter((id: number) => Number.isFinite(id));

    const collabByTask = new Map<number, number[]>();
    if (taskIds.length > 0) {
      const placeholders = taskIds.map(() => "?").join(",");
      const [collabRows]: any = await connection.execute(
        `
          SELECT housekeeping_id, user_id
          FROM app_housekeeping_collaborations
          WHERE housekeeping_id IN (${placeholders})
            AND deleted_at IS NULL
            AND user_id IS NOT NULL
            AND user_id > 0
        `,
        taskIds
      );
      for (const row of Array.isArray(collabRows) ? collabRows : []) {
        const taskId = Number(row?.housekeeping_id);
        const userId = Number(row?.user_id);
        if (!Number.isFinite(taskId) || !Number.isFinite(userId) || userId <= 0) continue;
        if (!collabByTask.has(taskId)) collabByTask.set(taskId, []);
        collabByTask.get(taskId)!.push(userId);
      }
    }

    return list
      .map((r: any) => {
        const taskId = Number(r?.task_id);
        if (!Number.isFinite(taskId)) return null;
        const operationIdRaw = r?.operation_id;
        const operationId = operationIdRaw != null ? Number(operationIdRaw) : null;
        const normalizedOperationId = operationId === 0 ? 2 : operationId;
        const clientId = r?.client_id != null ? Number(r.client_id) : null;
        const primaryRaw = Number(r?.primary_cleaner_id);
        const primaryCleanerId =
          Number.isFinite(primaryRaw) && primaryRaw > 0 ? primaryRaw : null;
        const sequenceRaw = Number(r?.adam_sequence);
        const sequence =
          Number.isFinite(sequenceRaw) && sequenceRaw > 0 ? sequenceRaw : 9999;
        const secondaries = normalizeIdSet(
          (collabByTask.get(taskId) || []).filter((id) => id !== primaryCleanerId)
        );

        return {
          task_id: taskId,
          logistic_code: r?.logistic_code != null ? Number(r.logistic_code) : null,
          client_id: clientId,
          premium: isTrue(r?.premium),
          address: r?.address ? String(r.address) : null,
          lat: r?.lat != null ? String(r.lat).replace(",", ".").trim() : null,
          lng: r?.lng != null ? String(r.lng).replace(",", ".").trim() : null,
          cleaning_time: Number(r?.cleaning_time ?? 0) || 0,
          checkin_date: r?.checkin
            ? formatInTimeZone(new Date(r.checkin), "Europe/Rome", "yyyy-MM-dd")
            : null,
          checkout_date: r?.checkout
            ? formatInTimeZone(new Date(r.checkout), "Europe/Rome", "yyyy-MM-dd")
            : null,
          checkin_time:
            r?.checkin_time != null ? String(r.checkin_time).trim() || null : null,
          checkout_time:
            r?.checkout_time != null ? String(r.checkout_time).trim() || null : null,
          pax_in: r?.pax_in != null ? Number(r.pax_in) : 0,
          pax_out: r?.pax_out != null ? Number(r.pax_out) : 0,
          small_equipment: Number(r?.structure_type_id) === 1,
          operation_id: normalizedOperationId,
          confirmed_operation: operationId !== 0,
          straordinaria: Number(normalizedOperationId) === 3,
          type_apt: mapStructureTypeToLetter(Number(r?.structure_type_id)),
          alias: r?.alias != null ? String(r.alias).trim() || null : null,
          customer_name:
            r?.customer_name != null ? String(r.customer_name).trim() || null : null,
          customer_reference:
            clientId === 3 && r?.customer_reference != null
              ? String(r.customer_reference).trim() || null
              : null,
          customer_note:
            r?.customer_note != null ? String(r.customer_note).trim() || null : null,
          primaryCleanerId,
          sequence,
          secondaryCleanerIds: secondaries,
          enableWassReadonly: isTrue(r?.enable_wass_readonly),
        } as AdamAssignmentRow;
      })
      .filter((row: AdamAssignmentRow | null): row is AdamAssignmentRow => row !== null);
  } finally {
    if (connection) {
      try {
        await connection.end();
      } catch {
        // ignore
      }
    }
  }
}

function cloneTaskPayload(source: any, overrides: Record<string, any> = {}): any {
  const baseCleaning =
    Number(source?.base_cleaning_time ?? source?.cleaning_time ?? 0) || 0;
  return {
    task_id: Number(source.task_id),
    logistic_code: Number(source.logistic_code ?? source.name ?? 0) || 0,
    client_id: source.client_id ?? null,
    premium: Boolean(source.premium),
    address: source.address ?? null,
    lat: source.lat ?? null,
    lng: source.lng ?? null,
    cleaning_time: Number(source.cleaning_time ?? baseCleaning) || 0,
    base_cleaning_time: baseCleaning || undefined,
    checkin_date: source.checkin_date ?? null,
    checkout_date: source.checkout_date ?? null,
    checkin_time: source.checkin_time ?? null,
    checkout_time: source.checkout_time ?? null,
    pax_in: Number(source.pax_in ?? 0) || 0,
    pax_out: Number(source.pax_out ?? 0) || 0,
    small_equipment: Boolean(source.small_equipment),
    operation_id: source.operation_id ?? 2,
    confirmed_operation: source.confirmed_operation !== undefined
      ? Boolean(source.confirmed_operation)
      : true,
    straordinaria: Boolean(source.straordinaria),
    type_apt: source.type_apt ?? null,
    alias: source.alias ?? null,
    customer_name: source.customer_name ?? null,
    customer_reference: source.customer_reference ?? null,
    customer_note: source.customer_note ?? null,
    customer_note_history: source.customer_note_history ?? null,
    reasons: Array.isArray(source.reasons) ? [...source.reasons] : [],
    preAssignedMode: source.preAssignedMode ?? undefined,
    priority: source.priority || "low_priority",
    start_time: null,
    end_time: null,
    followup: false,
    sequence: 0,
    travel_time: 0,
    manually_moved: false,
    manual_start_time: null,
    ...overrides,
  };
}

function keptManualReasons(existing: any): string[] {
  const reasons = Array.isArray(existing?.reasons) ? existing.reasons : [];
  const keep = new Set<string>([
    WASS_CLEANING_TIME_MANUAL_REASON,
    WASS_CLEANING_SPLIT_MANUAL_REASON,
    WASS_CHECKIN_CHECKOUT_MANUAL_REASON,
    WASS_CHECKOUT_MANUAL_REASON,
    WASS_CHECKIN_MANUAL_REASON,
    WASS_PAX_MANUAL_REASON,
    WASS_OPERATION_MANUAL_REASON,
    WASS_CUSTOMER_NOTE_MANUAL_REASON,
  ]);
  const next: string[] = [];
  for (const entry of reasons) {
    const reason = String(entry ?? "").trim();
    if (!reason || !keep.has(reason) || next.includes(reason)) continue;
    next.push(reason);
  }
  return next;
}

function buildTaskFromAdam(row: AdamAssignmentRow, existing?: any): any {
  const keepWassDuration = hasManualCleaningTime(existing);
  const keepWassCheckin = hasManualCheckin(existing);
  const keepWassCheckout = hasManualCheckout(existing);
  const keepWassPax = hasManualPax(existing);
  const keepWassOperation = hasManualOperation(existing);
  const keepWassNote = hasManualCustomerNote(existing);
  const source = {
    ...row,
    cleaning_time: keepWassDuration
      ? (existing?.cleaning_time ?? existing?.base_cleaning_time ?? row.cleaning_time)
      : row.cleaning_time,
    base_cleaning_time: keepWassDuration
      ? (existing?.base_cleaning_time ?? existing?.cleaning_time ?? row.cleaning_time)
      : row.cleaning_time,
    checkin_date: keepWassCheckin
      ? (existing?.checkin_date ?? row.checkin_date)
      : row.checkin_date,
    checkin_time: keepWassCheckin
      ? (existing?.checkin_time ?? row.checkin_time)
      : row.checkin_time,
    checkout_date: keepWassCheckout
      ? (existing?.checkout_date ?? row.checkout_date)
      : row.checkout_date,
    checkout_time: keepWassCheckout
      ? (existing?.checkout_time ?? row.checkout_time)
      : row.checkout_time,
    pax_in: keepWassPax ? (existing?.pax_in ?? row.pax_in) : row.pax_in,
    operation_id: keepWassOperation
      ? (existing?.operation_id ?? row.operation_id)
      : row.operation_id,
    confirmed_operation: keepWassOperation
      ? existing?.confirmed_operation
      : row.confirmed_operation,
    straordinaria: keepWassOperation ? Boolean(existing?.straordinaria) : row.straordinaria,
    customer_note: keepWassNote
      ? (existing?.customer_note ?? row.customer_note)
      : row.customer_note,
    customer_note_history: existing?.customer_note_history ?? null,
    reasons: keptManualReasons(existing),
    priority: existing?.priority || "low_priority",
  };
  const payload = cloneTaskPayload(source);
  payload.manual_start_time = null;
  payload.start_time = null;
  payload.end_time = null;
  payload.reasons = withoutManualScheduleReason(payload.reasons);
  return applyPreassignedMode(payload, row.enableWassReadonly ? "readonly" : "normal");
}

function assignmentDiffers(
  currentCleanerIds: number[],
  currentPrimary: number | null,
  currentSequence: number | null,
  desired: AdamAssignmentRow
): boolean {
  const desiredCleaners = normalizeIdSet([
    desired.primaryCleanerId,
    ...desired.secondaryCleanerIds,
  ]);
  if (!desired.primaryCleanerId) {
    return currentCleanerIds.length > 0;
  }
  if (!sameIdSet(currentCleanerIds, desiredCleaners)) return true;
  if (currentPrimary !== desired.primaryCleanerId) return true;
  const desiredSeq = desired.sequence >= 9999 ? null : desired.sequence;
  if (
    desiredSeq != null &&
    currentSequence != null &&
    Number(currentSequence) !== Number(desiredSeq)
  ) {
    return true;
  }
  return false;
}

function countAssignedTasks(entry: any): number {
  return Array.isArray(entry?.tasks) ? entry.tasks.length : 0;
}

function collectTimelineTaskIds(timelineData: any): number[] {
  const ids = new Set<number>();
  for (const entry of timelineData?.cleaners_assignments || []) {
    for (const task of entry?.tasks || []) {
      const taskId = Number(task?.task_id);
      if (Number.isFinite(taskId) && taskId > 0) ids.add(taskId);
    }
  }
  return Array.from(ids);
}

const ADAM_APARTMENT_FIELDS = [
  "logistic_code",
  "client_id",
  "premium",
  "address",
  "lat",
  "lng",
  "checkin_date",
  "checkout_date",
  "checkin_time",
  "checkout_time",
  "pax_in",
  "pax_out",
  "small_equipment",
  "operation_id",
  "confirmed_operation",
  "straordinaria",
  "type_apt",
  "alias",
  "customer_name",
  "customer_reference",
  "customer_note",
] as const;

function applyAdamApartmentFields(task: any, row: AdamAssignmentRow): boolean {
  const fresh = buildTaskFromAdam(row, task);
  let changed = false;
  for (const field of ADAM_APARTMENT_FIELDS) {
    const next = fresh[field];
    if (next === undefined) continue;
    if (task[field] !== next) {
      task[field] = next;
      changed = true;
    }
  }
  if (!hasManualCleaningTime(task)) {
    if (task.cleaning_time !== fresh.cleaning_time) {
      task.cleaning_time = fresh.cleaning_time;
      changed = true;
    }
    if (task.base_cleaning_time !== fresh.base_cleaning_time) {
      task.base_cleaning_time = fresh.base_cleaning_time;
      changed = true;
    }
  }
  return changed;
}

/**
 * Rimuove da timeline e convocati i cleaner senza task.
 * Usato a inizio giornata operativa e dopo ogni sync ADAM con giornata ON.
 */
export async function pruneEmptyTimelineCleaners(
  workDate: string,
  scope: "housekeeping" | "office" = "housekeeping",
  modifiedBy: string = "system"
): Promise<number> {
  const timelineData =
    (await workspaceFiles.loadTimeline(workDate, scope)) || {
      metadata: { date: workDate },
      cleaners_assignments: [],
      meta: {},
    };
  const selectedData =
    (await workspaceFiles.loadSelectedCleaners(workDate, scope)) || { cleaners: [] };

  const assignments = Array.isArray(timelineData.cleaners_assignments)
    ? timelineData.cleaners_assignments
    : [];
  const keptAssignments = assignments.filter((entry: any) => countAssignedTasks(entry) > 0);
  const keepIds = new Set(
    keptAssignments
      .map((entry: any) => Number(entry?.cleaner?.id))
      .filter((id: number) => Number.isFinite(id) && id > 0)
  );
  const previousSelected = Array.isArray(selectedData.cleaners) ? selectedData.cleaners : [];
  const keptSelected = previousSelected.filter((cleaner: any) => keepIds.has(Number(cleaner?.id)));
  const removed = previousSelected.length - keptSelected.length;
  const assignmentsChanged = keptAssignments.length !== assignments.length;

  if (removed === 0 && !assignmentsChanged) return 0;

  timelineData.cleaners_assignments = keptAssignments;
  timelineData.metadata = {
    ...(timelineData.metadata || {}),
    date: workDate,
    last_updated: getRomeTimestamp(),
  };
  const assignedTasks = keptAssignments.reduce(
    (sum: number, entry: any) => sum + countAssignedTasks(entry),
    0
  );
  timelineData.meta = {
    ...(timelineData.meta || {}),
    total_cleaners: keptAssignments.length,
    used_cleaners: keptAssignments.length,
    assigned_tasks: assignedTasks,
    total_tasks: assignedTasks,
  };

  await workspaceFiles.saveTimeline(
    workDate,
    timelineData,
    false,
    modifiedBy,
    "prune_empty_operational_day",
    undefined,
    scope
  );
  await workspaceFiles.saveSelectedCleaners(
    workDate,
    {
      cleaners: keptSelected,
      total_selected: keptSelected.length,
      metadata: { date: workDate },
    },
    false,
    modifiedBy,
    "PRUNE_EMPTY_OPERATIONAL_DAY",
    scope
  );
  return removed;
}

async function reclassifyTaskPriorities(entries: any[]): Promise<void> {
  try {
    const { pgSettingsService } = await import("./pg-settings-service");
    const settings = parsePrioritySettings(
      (await pgSettingsService.getSettings("app_settings")) ?? {}
    );
    for (const entry of entries) {
      for (const task of entry?.tasks || []) {
        task.priority = priorityToContainerFormat(
          classifyTaskPriority(task, settings)
        );
      }
    }
  } catch (error: any) {
    console.warn(
      `⚠️ Reclassify priorità dopo sync ADAM: ${error?.message || error}`
    );
  }
}

function snapshotTaskTimes(entries: any[]): Map<number, any> {
  const previous = new Map<number, any>();
  for (const entry of entries || []) {
    for (const task of entry?.tasks || []) {
      const taskId = Number(task?.task_id);
      if (!Number.isFinite(taskId) || previous.has(taskId)) continue;
      previous.set(taskId, {
        start_time: task?.start_time ?? null,
        end_time: task?.end_time ?? null,
        travel_time: task?.travel_time ?? 0,
      });
    }
  }
  return previous;
}

function restoreTaskTimes(entry: any, previous: Map<number, any>): void {
  for (const task of entry?.tasks || []) {
    const prev = previous.get(Number(task?.task_id));
    if (!prev) continue;
    task.start_time = prev.start_time;
    task.end_time = prev.end_time;
    task.travel_time = prev.travel_time;
    task.sequence = Number(task.sequence) || 0;
  }
}

/**
 * Priorità dalla finestra ADAM (o dal check-in/out tenuto a mano), poi
 * travel_time, start e end sulla rotta corrente di ogni cleaner.
 */
async function recalculateTimelineFromAdam(
  timelineData: any,
  workDate: string,
  scope: "housekeeping" | "office",
  previousTimes: Map<number, any>
): Promise<number> {
  const assignments = Array.isArray(timelineData?.cleaners_assignments)
    ? timelineData.cleaners_assignments
    : [];
  await reclassifyTaskPriorities(assignments);
  let recalculatedCleaners = 0;
  for (let i = 0; i < assignments.length; i++) {
    let entry = assignments[i];
    if (!entry?.tasks?.length) continue;
    try {
      entry = await recalculateCleanerTimes(entry, workDate, scope);
      assignments[i] = entry;
      recalculatedCleaners += 1;
    } catch (error: any) {
      console.warn(
        `⚠️ Recalc dopo sync ADAM fallito per cleaner ${entry?.cleaner?.id}: ${error?.message || error}`
      );
      restoreTaskTimes(entry, previousTimes);
      entry.tasks.forEach((task: any, index: number) => {
        task.sequence = index + 1;
        task.followup = index > 0;
      });
      assignments[i] = entry;
    }
  }
  timelineData.cleaners_assignments = assignments;
  return recalculatedCleaners;
}

/**
 * Rilegge su ADAM ogni task già in timeline e riscrive le specifiche appartamento.
 * I dettagli impostati a mano restano. Cleaner, sequenza e orari restano:
 * li riallinea solo lo specchio assegnazioni.
 */
export async function refreshTimelineApartmentFieldsFromAdam(
  workDate: string,
  modifiedBy: string = "system",
  scope: "housekeeping" | "office" = "housekeeping"
): Promise<{ success: boolean; updated: number; error?: string }> {
  try {
    const timelineData = await workspaceFiles.loadTimeline(workDate, scope);
    if (!timelineData?.cleaners_assignments?.length) {
      return { success: true, updated: 0 };
    }

    const timelineTaskIds = collectTimelineTaskIds(timelineData);
    const adamRows = await fetchAdamAssignmentsForDate(
      workDate,
      scope,
      timelineTaskIds
    );
    const adamById = new Map(adamRows.map((row) => [row.task_id, row]));

    let updated = 0;
    for (const entry of timelineData.cleaners_assignments) {
      for (const task of entry?.tasks || []) {
        const taskId = Number(task?.task_id);
        const row = adamById.get(taskId);
        if (!row) continue;
        if (applyAdamApartmentFields(task, row)) updated += 1;
      }
    }

    if (updated > 0) {
      await workspaceFiles.saveTimeline(
        workDate,
        timelineData,
        false,
        modifiedBy,
        "timeline_specs_synced_from_adam",
        undefined,
        scope
      );
    }

    console.log(
      `✅ Specifiche ADAM→WASS ${workDate}: ${updated} task aggiornate su ${timelineTaskIds.length}`
    );
    return { success: true, updated };
  } catch (error: any) {
    console.error("❌ refreshTimelineApartmentFieldsFromAdam:", error);
    return {
      success: false,
      updated: 0,
      error: error?.message || String(error),
    };
  }
}

/**
 * Porta la timeline WASS allo stato corrente di ADAM (cleaner, sequenza, collaborazioni).
 *
 * - task con cleaner in ADAM → assegnata a quel cleaner, che viene auto-convocato;
 * - task senza cleaner in ADAM → esce dalla timeline e torna nei containers;
 * - tipologia intervento non gestita da WASS (enable_wass_readonly) → passa solo se
 *   il cleaner ADAM che la possiede è già convocato, e non convoca mai nessuno;
 *   se in ADAM non ha cleaner esce dalla timeline senza tornare nei containers
 *   (i containers coprono solo le operazioni enable_wass, vedi create_containers.py).
 *
 * I task già in timeline vengono riletti su ADAM per id, anche se la query
 * del giorno li esclude (coordinate mancanti sulla struttura attiva, ecc.).
 * Da ADAM arrivano cleaner, sequenza, collaborazioni e tutte le specifiche.
 * Restano solo il cleaning time e il check-in/out segnati a mano su WASS.
 * Lo start fissato col drag viene sciolto: travel, inizio e fine si ricalcolano.
 * Se il task non è più su ADAM, la riga WASS resta com'è.
 * ADAM wins: locked WASS tasks that would move are unlocked automatically.
 */
export async function syncTimelineAssignmentsFromAdam(
  workDate: string,
  modifiedBy: string = "system",
  scope: "housekeeping" | "office" = "housekeeping"
): Promise<AssignmentSyncResult> {
  try {
    const timelineData =
      (await workspaceFiles.loadTimeline(workDate, scope)) ||
      {
        metadata: { date: workDate, last_updated: getRomeTimestamp(), created_by: modifiedBy },
        cleaners_assignments: [],
        meta: { total_cleaners: 0, used_cleaners: 0, assigned_tasks: 0, total_tasks: 0 },
      };
    timelineData.cleaners_assignments = Array.isArray(timelineData.cleaners_assignments)
      ? timelineData.cleaners_assignments
      : [];

    const timelineTaskIds = collectTimelineTaskIds(timelineData);
    const allAdamRows = await fetchAdamAssignmentsForDate(
      workDate,
      scope,
      timelineTaskIds
    );

    const selectedCleanersData =
      (await workspaceFiles.loadSelectedCleaners(workDate, scope)) || { cleaners: [] };
    const selectedById = new Map<number, any>(
      (selectedCleanersData.cleaners || [])
        .map((cleaner: any) => [Number(cleaner?.id), cleaner] as const)
        .filter(([id]: readonly [number, any]) => Number.isFinite(id) && id > 0)
    );
    const initiallySelected = new Set(selectedById.keys());

    // I task enable_wass_readonly restano nello specchio solo per aggiornare chi è già
    // convocato. Non convocano nessuno: un cleaner con solo task non gestiti non entra.
    const skippedReadonlyTaskIds: number[] = [];
    const adamRows = allAdamRows;
    const referencedUserIds = adamRows.flatMap((row) => [
      ...(row.primaryCleanerId ? [row.primaryCleanerId] : []),
      ...row.secondaryCleanerIds,
    ]);
    const cleanerRoleUserIds = await fetchCleanerRoleUserIds(referencedUserIds, scope);
    let skippedNonCleanerTasks = 0;
    for (const row of adamRows) {
      row.secondaryCleanerIds = row.secondaryCleanerIds.filter((id) =>
        cleanerRoleUserIds.has(id)
      );
      if (row.primaryCleanerId && !cleanerRoleUserIds.has(row.primaryCleanerId)) {
        row.primaryCleanerId = null;
        skippedNonCleanerTasks += 1;
      }
    }
    if (skippedNonCleanerTasks > 0) {
      console.log(
        `⏭️ Sync ADAM ${workDate}: ${skippedNonCleanerTasks} task non prese, assegnate in ADAM a personale senza ruolo cleaner`
      );
    }
    const adamById = new Map(adamRows.map((row) => [row.task_id, row]));

    const locksMap = await pgDailyAssignmentsService.getLocksMap(workDate);

    type CurrentAssignment = {
      cleanerIds: number[];
      primaryCleanerId: number | null;
      sequence: number | null;
      task: any;
      // Quota di ogni cleaner: serve a non riappiattire uno split sbilanciato a mano.
      cleaningTimeByCleaner: Map<number, number>;
    };
    const currentByTask = new Map<number, CurrentAssignment>();
    for (const entry of timelineData.cleaners_assignments) {
      const cleanerId = Number(entry?.cleaner?.id);
      if (!Number.isFinite(cleanerId) || cleanerId <= 0) continue;
      for (const task of entry.tasks || []) {
        const taskId = Number(task?.task_id);
        if (!Number.isFinite(taskId)) continue;
        const cleaningTime = Number(task?.cleaning_time ?? 0) || 0;
        const existing = currentByTask.get(taskId);
        if (!existing) {
          currentByTask.set(taskId, {
            cleanerIds: [cleanerId],
            primaryCleanerId:
              task?.is_primary === false ? null : cleanerId,
            sequence: Number(task?.sequence) || null,
            task,
            cleaningTimeByCleaner: new Map([[cleanerId, cleaningTime]]),
          });
        } else {
          existing.cleaningTimeByCleaner.set(cleanerId, cleaningTime);
          if (!existing.cleanerIds.includes(cleanerId)) {
            existing.cleanerIds.push(cleanerId);
          }
          if (task?.is_primary === true) {
            existing.primaryCleanerId = cleanerId;
            existing.sequence = Number(task?.sequence) || existing.sequence;
          } else if (existing.primaryCleanerId == null && task?.is_primary !== false) {
            existing.primaryCleanerId = cleanerId;
          }
          // Prefer richer payload
          existing.task = { ...existing.task, ...task };
        }
      }
    }
    for (const info of currentByTask.values()) {
      info.cleanerIds = normalizeIdSet(info.cleanerIds);
      if (info.primaryCleanerId == null && info.cleanerIds.length === 1) {
        info.primaryCleanerId = info.cleanerIds[0];
      }
    }

    const lockedConflicts: LockedConflictTask[] = [];
    // Conflitto solo dentro il perimetro ADAM: una task locked che ADAM ha spostato o
    // sbiancato viene sbloccata automaticamente (comanda ADAM).
    for (const [taskId, desired] of adamById.entries()) {
      const lock = locksMap.get(taskId);
      if (!lock?.locked) continue;
      const current = currentByTask.get(taskId);

      const differs = assignmentDiffers(
        current?.cleanerIds || [],
        current?.primaryCleanerId ?? null,
        current?.sequence ?? null,
        desired
      );
      if (!differs) continue;

      lockedConflicts.push({
        task_id: taskId,
        logistic_code:
          desired.logistic_code ??
          (current?.task?.logistic_code != null
            ? Number(current.task.logistic_code)
            : null),
        locked_reason: lock.lockedReason,
        currentCleanerId: current?.primaryCleanerId ?? null,
        adamCleanerId: desired.primaryCleanerId,
      });
    }

    const unlockedTaskIds: number[] = [];
    if (lockedConflicts.length > 0) {
      const ids = lockedConflicts.map((t) => t.task_id);
      console.log(
        `🔓 Sync ADAM ${workDate}: sblocco automatico ${ids.length} task locked (comanda ADAM)`
      );
      await pgDailyAssignmentsService.bulkUpdateTaskLockStatus(
        workDate,
        ids,
        false,
        undefined,
        modifiedBy
      );
      for (const taskId of ids) {
        await pgDailyAssignmentsService.syncLockToContainers(
          taskId,
          workDate,
          false,
          undefined
        );
        unlockedTaskIds.push(taskId);
      }
    }

    // Auto-convocazione solo del personale con ruolo cleaner, e solo per task gestiti.
    // Un task enable_wass_readonly non aggiunge il suo cleaner alla convocazione.
    const neededCleanerIds = normalizeIdSet(
      adamRows.flatMap((row) => {
        if (row.enableWassReadonly) return [];
        return row.primaryCleanerId && cleanerRoleUserIds.has(row.primaryCleanerId)
          ? [row.primaryCleanerId, ...row.secondaryCleanerIds]
          : row.secondaryCleanerIds.filter((id) => cleanerRoleUserIds.has(id));
      })
    );
    const missingCleanerIds = neededCleanerIds.filter((id) => !selectedById.has(id));
    if (missingCleanerIds.length > 0) {
      let cleanersFromDb = await pgDailyAssignmentsService.loadCleanersByIds(
        missingCleanerIds,
        workDate,
        scope
      );
      const foundIds = new Set(
        (cleanersFromDb || []).map((c: any) => Number(c?.id)).filter((id: number) => Number.isFinite(id))
      );
      const stillMissing = missingCleanerIds.filter((id) => !foundIds.has(id));
      if (stillMissing.length > 0) {
        const anyScope = await pgDailyAssignmentsService.loadCleanersByIdsAnyScope(
          stillMissing,
          workDate
        );
        cleanersFromDb = [...(cleanersFromDb || []), ...(anyScope || [])];
      }
      for (const cleaner of cleanersFromDb || []) {
        const id = Number(cleaner?.id);
        if (Number.isFinite(id) && !selectedById.has(id)) {
          selectedById.set(id, cleaner);
        }
      }
      // Ultimo fallback: alias anagrafica (nome/cognome) se non in roster del giorno
      const unresolved = missingCleanerIds.filter((id) => !selectedById.has(id));
      if (unresolved.length > 0) {
        try {
          const aliasMap = await pgDailyAssignmentsService.getAllCleanerAliases();
          for (const id of unresolved) {
            const alias = aliasMap.get(id);
            if (!alias) continue;
            selectedById.set(id, {
              id,
              name: alias.name || `ID ${id}`,
              lastname: alias.lastname || "",
              role: "Standard",
              premium: false,
              start_time: "10:00",
              end_time: "20:00",
              alias: alias.alias,
            });
          }
        } catch (error) {
          console.warn("⚠️ Fallback alias cleaner fallito:", error);
        }
      }
    }

    const containersData = await workspaceFiles.loadContainers(workDate, scope);
    const containerTypes = ["early_out", "high_priority", "low_priority"] as const;
    const containerTaskById = new Map<number, any>();
    for (const containerType of containerTypes) {
      for (const task of containersData?.containers?.[containerType]?.tasks || []) {
        const taskId = Number(task?.task_id ?? task?.id);
        if (Number.isFinite(taskId) && !containerTaskById.has(taskId)) {
          containerTaskById.set(taskId, { ...task, priority: containerType });
        }
      }
    }

    // Snapshot existing cleaner entries (keep empty lanes / roster)
    const cleanerEntryById = new Map<number, any>();
    for (const entry of timelineData.cleaners_assignments) {
      const cleanerId = Number(entry?.cleaner?.id);
      if (!Number.isFinite(cleanerId)) continue;
      cleanerEntryById.set(cleanerId, {
        cleaner: { ...entry.cleaner },
        tasks: [],
      });
    }

    const ensureCleanerEntry = (cleanerId: number) => {
      let entry = cleanerEntryById.get(cleanerId);
      if (entry) return entry;
      const info = selectedById.get(cleanerId);
      entry = {
        cleaner: {
          id: cleanerId,
          name: info?.name || `ID ${cleanerId}`,
          lastname: info?.lastname || "",
          role: info?.role || "Standard",
          premium: Boolean(info?.premium),
          start_time: info?.start_time || "10:00",
          end_time: info?.end_time || "20:00",
        },
        tasks: [],
      };
      cleanerEntryById.set(cleanerId, entry);
      if (!selectedById.has(cleanerId)) {
        selectedById.set(cleanerId, { ...entry.cleaner });
      }
      return entry;
    };

    let moved = 0;
    let assigned = 0;
    let unassigned = 0;
    let removedUnhandled = 0;
    let collaborationUpdated = 0;
    const tasksToReturnToContainers: any[] = [];

    // ADAM non ha più un cleaner: la task esce dalla timeline. Torna nei containers solo
    // se la tipologia è gestita da WASS, altrimenti sparisce dal giorno.
    for (const [taskId, current] of currentByTask.entries()) {
      const desired = adamById.get(taskId);
      if (!desired || desired.primaryCleanerId) continue;
      if (desired.enableWassReadonly) {
        removedUnhandled += 1;
        continue;
      }
      const unassignedSource = { ...current.task };
      applyAdamApartmentFields(unassignedSource, desired);
      const unassignedPayload = cloneTaskPayload(unassignedSource, {
          start_time: undefined,
          end_time: undefined,
          travel_time: undefined,
          sequence: undefined,
          followup: undefined,
          collaborator_ids: undefined,
          collaborator_count: undefined,
          is_primary: undefined,
          base_cleaning_time: undefined,
        });
      // Come nel dissolve: fuori dalla collaborazione conta la durata dell'appartamento,
      // non la somma delle quote con cui era stata distribuita.
      if (hasManualCleaningTime(current.task) || hasManualCleaningSplit(current.task)) {
        const storedBase = Number(current.task?.base_cleaning_time ?? 0) || 0;
        const storedCleaning = Number(current.task?.cleaning_time ?? 0) || 0;
        unassignedPayload.cleaning_time = storedBase || storedCleaning;
        unassignedPayload.reasons = withManualCleaningTimeReason(
          unassignedPayload.reasons
        );
      }
      tasksToReturnToContainers.push(unassignedPayload);
      unassigned += 1;
    }

    // Task ancora in timeline ma esclusi dallo specchio cleaner (readonly senza
    // convocazione, oppure assenti da ADAM): le specifiche si aggiornano se la
    // riga ADAM esiste, cleaner e orari WASS restano.
    const adamSpecById = new Map(allAdamRows.map((row) => [row.task_id, row]));
    for (const [taskId, current] of currentByTask.entries()) {
      if (adamById.has(taskId)) continue;
      const adamRow = adamSpecById.get(taskId);
      const source = adamRow ? { ...current.task } : current.task;
      if (adamRow) applyAdamApartmentFields(source, adamRow);
      for (const cleanerId of current.cleanerIds) {
        const entry = ensureCleanerEntry(cleanerId);
        const copy = cloneTaskPayload(source, {
          start_time: current.task?.start_time ?? null,
          end_time: current.task?.end_time ?? null,
          travel_time: Number(current.task?.travel_time ?? 0) || 0,
          sequence: Number(current.task?.sequence ?? 0) || 0,
          is_primary:
            current.primaryCleanerId != null
              ? cleanerId === current.primaryCleanerId
              : current.cleanerIds.length === 1,
          collaborator_ids:
            current.cleanerIds.length > 1 ? current.cleanerIds : undefined,
          collaborator_count:
            current.cleanerIds.length > 1 ? current.cleanerIds.length : undefined,
          _adam_sequence: Number(current.task?.sequence ?? 9999) || 9999,
          _adam_task_id: taskId,
          _is_secondary_copy:
            current.primaryCleanerId != null
              ? cleanerId !== current.primaryCleanerId
              : false,
        });
        entry.tasks.push(copy);
      }
    }

    // Assign / reassign from ADAM
    const assignedAdamRows = adamRows
      .filter((row) => row.primaryCleanerId)
      .sort((a, b) => {
        if (a.primaryCleanerId !== b.primaryCleanerId) {
          return Number(a.primaryCleanerId) - Number(b.primaryCleanerId);
        }
        if (a.sequence !== b.sequence) return a.sequence - b.sequence;
        return a.task_id - b.task_id;
      });

    for (const row of assignedAdamRows) {
      if (
        row.enableWassReadonly &&
        (row.primaryCleanerId == null || !selectedById.has(row.primaryCleanerId))
      ) {
        skippedReadonlyTaskIds.push(row.task_id);
        continue;
      }
      const current = currentByTask.get(row.task_id);
      const existingTask =
        current?.task || containerTaskById.get(row.task_id) || null;
      const taskPayload = buildTaskFromAdam(row, existingTask || undefined);
      // Su readonly nessuna convocazione: entra solo chi è già in roster.
      const collaboratorIds = normalizeIdSet([
        row.primaryCleanerId,
        ...row.secondaryCleanerIds,
      ]).filter(
        (cleanerId) => !row.enableWassReadonly || selectedById.has(cleanerId)
      );
      if (collaboratorIds.length === 0) {
        skippedReadonlyTaskIds.push(row.task_id);
        continue;
      }
      const collabCount = Math.max(1, collaboratorIds.length);
      // ADAM duration is the apartment total. Never reconstruct base as
      // cleaning_time * collaborator count: a prior APT refresh may have
      // overwritten the split with the full duration, and multiplying would
      // double it.
      // WASS manual override: once the user set cleaning_time, never take
      // duration_minutes from ADAM again. Collab split still uses the frozen base.
      const keepWassDuration = hasManualCleaningTime(existingTask);
      // Quote sbilanciate a mano: ogni cleaner tiene la sua, niente divisione equa.
      // Se ADAM cambia i collaboratori, il totale resta e le quote si ridividono.
      const keepWassSplit =
        hasManualCleaningSplit(existingTask) &&
        sameIdSet(current?.cleanerIds || [], collaboratorIds);
      const adamBase = Number(row.cleaning_time ?? 0) || 0;
      const storedBase = Number(existingTask?.base_cleaning_time ?? 0) || 0;
      const storedCleaning = Number(existingTask?.cleaning_time ?? 0) || 0;
      const effectiveBase = keepWassDuration
        ? storedBase || storedCleaning
        : adamBase || storedBase || storedCleaning;
      const splitCleaning = Math.ceil(effectiveBase / collabCount);

      if (collabCount > 1) collaborationUpdated += 1;

      const differs = assignmentDiffers(
        current?.cleanerIds || [],
        current?.primaryCleanerId ?? null,
        current?.sequence ?? null,
        row
      );
      if (!current) {
        assigned += 1;
      } else if (differs) {
        moved += 1;
      }

      for (const cleanerId of collaboratorIds) {
        const entry = ensureCleanerEntry(cleanerId);
        const isPrimary = cleanerId === row.primaryCleanerId;
        const wassShare = current?.cleaningTimeByCleaner.get(cleanerId);
        const copy = cloneTaskPayload(taskPayload, {
          cleaning_time:
            keepWassSplit && wassShare ? wassShare : splitCleaning,
          base_cleaning_time: effectiveBase || undefined,
          is_primary: isPrimary,
          collaborator_ids: collaboratorIds,
          collaborator_count: collabCount,
          manual_start_time: null,
          start_time: null,
          end_time: null,
          ...(keepWassDuration || keepWassSplit
            ? {
                reasons: keepWassSplit
                  ? withManualCleaningSplitReason(
                      withManualCleaningTimeReason(taskPayload.reasons)
                    )
                  : withManualCleaningTimeReason(taskPayload.reasons),
              }
            : {}),
          // Temporary sort key for primary lane; secondaries appended later by adam order
          _adam_sequence: row.sequence,
          _adam_task_id: row.task_id,
          _is_secondary_copy: !isPrimary,
        });
        entry.tasks.push(copy);
      }

      containerTaskById.delete(row.task_id);
    }

    // Sort each cleaner: primary copies by ADAM sequence, secondary copies after / by adam seq
    for (const entry of cleanerEntryById.values()) {
      entry.tasks.sort((a: any, b: any) => {
        const aSec = a._is_secondary_copy ? 1 : 0;
        const bSec = b._is_secondary_copy ? 1 : 0;
        if (aSec !== bSec) return aSec - bSec;
        const aSeq = Number(a._adam_sequence ?? 9999);
        const bSeq = Number(b._adam_sequence ?? 9999);
        if (aSeq !== bSeq) return aSeq - bSeq;
        return Number(a._adam_task_id ?? a.task_id) - Number(b._adam_task_id ?? b.task_id);
      });
      entry.tasks.forEach((task: any, index: number) => {
        task.sequence = index + 1;
        task.followup = index > 0;
        delete task._adam_sequence;
        delete task._adam_task_id;
        delete task._is_secondary_copy;
      });
    }

    const operationalDayStarted = await pgDailyAssignmentsService.isOperationalDayStarted(
      workDate,
      scope
    );
    let prunedEmptyCleaners = 0;
    if (operationalDayStarted) {
      for (const [cleanerId, entry] of Array.from(cleanerEntryById.entries())) {
        if (countAssignedTasks(entry) > 0) continue;
        cleanerEntryById.delete(cleanerId);
        if (selectedById.delete(cleanerId) || initiallySelected.has(cleanerId)) {
          prunedEmptyCleaners += 1;
        }
      }
      for (const cleanerId of Array.from(selectedById.keys())) {
        if (cleanerEntryById.has(cleanerId)) continue;
        selectedById.delete(cleanerId);
        prunedEmptyCleaners += 1;
      }
    }

    timelineData.cleaners_assignments = Array.from(cleanerEntryById.values());
    timelineData.metadata = {
      ...(timelineData.metadata || {}),
      date: workDate,
      last_updated: getRomeTimestamp(),
    };
    timelineData.meta = {
      total_cleaners: timelineData.cleaners_assignments.length,
      used_cleaners: timelineData.cleaners_assignments.filter(
        (e: any) => (e.tasks || []).length > 0
      ).length,
      assigned_tasks: timelineData.cleaners_assignments.reduce(
        (sum: number, e: any) => sum + ((e.tasks || []).length || 0),
        0
      ),
      total_tasks: 0,
    };
    timelineData.meta.total_tasks = timelineData.meta.assigned_tasks;

    const previousTimes = new Map<number, any>();
    for (const current of currentByTask.values()) {
      const taskId = Number(current?.task?.task_id);
      if (!Number.isFinite(taskId)) continue;
      previousTimes.set(taskId, {
        start_time: current.task?.start_time ?? null,
        end_time: current.task?.end_time ?? null,
        travel_time: current.task?.travel_time ?? 0,
      });
    }
    const recalculatedCleaners = await recalculateTimelineFromAdam(
      timelineData,
      workDate,
      scope,
      previousTimes
    );

    await workspaceFiles.saveTimeline(
      workDate,
      timelineData,
      false,
      modifiedBy,
      "timeline_synced_assignments_from_adam",
      undefined,
      scope
    );

    // Rebuild containers: remove tasks now on timeline, add back the unassigned ones
    if (containersData?.containers) {
      const assignedIds = new Set(
        assignedAdamRows.map((r) => r.task_id)
      );

      for (const containerType of containerTypes) {
        const bucket = containersData.containers[containerType];
        if (!bucket) continue;
        bucket.tasks = (bucket.tasks || []).filter((t: any) => {
          const tid = Number(t?.task_id ?? t?.id);
          return !Number.isFinite(tid) || !assignedIds.has(tid);
        });
      }

      for (const task of tasksToReturnToContainers) {
        const tid = Number(task.task_id);
        if (!Number.isFinite(tid) || assignedIds.has(tid)) continue;
        const priority =
          task.priority === "early_out" ||
          task.priority === "high_priority" ||
          task.priority === "low_priority"
            ? task.priority
            : "low_priority";
        const bucket = containersData.containers[priority];
        if (!bucket) continue;
        const already = (bucket.tasks || []).some(
          (t: any) => Number(t?.task_id) === tid
        );
        if (already) continue;
        const {
          start_time: _s,
          end_time: _e,
          travel_time: _t,
          sequence: _seq,
          followup: _f,
          collaborator_ids: _c,
          collaborator_count: _cc,
          is_primary: _p,
          ...rest
        } = task;
        bucket.tasks.push(rest);
      }

      for (const containerType of containerTypes) {
        const bucket = containersData.containers[containerType];
        if (bucket) bucket.count = bucket.tasks?.length || 0;
      }
      if (containersData.summary) {
        containersData.summary.early_out =
          containersData.containers.early_out?.count || 0;
        containersData.summary.high_priority =
          containersData.containers.high_priority?.count || 0;
        containersData.summary.low_priority =
          containersData.containers.low_priority?.count || 0;
        containersData.summary.total_tasks =
          containersData.summary.early_out +
          containersData.summary.high_priority +
          containersData.summary.low_priority;
      }

      await workspaceFiles.saveContainers(
        workDate,
        containersData,
        modifiedBy,
        "containers_after_assignment_sync",
        scope
      );
    }

    const mergedCleaners = Array.from(selectedById.values()).filter((c: any) =>
      Number.isFinite(Number(c?.id))
    );
    const autoConvokedCleaners = mergedCleaners.filter(
      (c: any) => !initiallySelected.has(Number(c.id))
    ).length;
    const selectedChanged =
      autoConvokedCleaners > 0 ||
      prunedEmptyCleaners > 0 ||
      mergedCleaners.length !== initiallySelected.size ||
      mergedCleaners.some((c: any) => !initiallySelected.has(Number(c.id)));
    if (selectedChanged) {
      await workspaceFiles.saveSelectedCleaners(
        workDate,
        {
          cleaners: mergedCleaners,
          total_selected: mergedCleaners.length,
          metadata: { date: workDate },
        },
        false,
        modifiedBy,
        "ADAM_ASSIGNMENT_SYNC",
        scope
      );
    }

    console.log(
      `✅ Sync assegnazioni ADAM→WASS ${workDate}: moved=${moved}, assigned=${assigned}, unassigned=${unassigned}, removedUnhandled=${removedUnhandled}, skipped=${skippedReadonlyTaskIds.length}, recalc=${recalculatedCleaners}, prunedEmpty=${prunedEmptyCleaners}`
    );

    return {
      success: true,
      moved,
      assigned,
      unassigned,
      removedUnhandled,
      skippedReadonly: skippedReadonlyTaskIds.length,
      collaborationUpdated,
      recalculatedCleaners,
      unlockedTaskIds,
      autoConvokedCleaners,
      prunedEmptyCleaners,
    };
  } catch (error: any) {
    console.error("❌ syncTimelineAssignmentsFromAdam:", error);
    return {
      success: false,
      error: error?.message || String(error),
    };
  }
}
