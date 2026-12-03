export type LogisticsTaskExecutionStatus =
  | "not_started"
  | "in_progress"
  | "paused"
  | "completed";

/** True when Adam time/value is present (not null/empty). */
export function isLogisticsExecutionFieldSet(value: unknown): boolean {
  if (value == null) return false;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (typeof value === "number") return Number.isFinite(value);
  const text = String(value).trim();
  if (!text) return false;
  // MySQL TIME zero / empty placeholders
  if (text === "00:00:00" || text === "0") return false;
  return true;
}

export function parseLogisticsPaused(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value == null) return false;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
  }
  return Boolean(value);
}

/**
 * Stato esecuzione task logistica da campi Adam:
 * - non iniziato: start null, end null, paused false
 * - in corso: start valorizzato, end null, paused false
 * - in pausa: start valorizzato, end null, paused true
 * - completato: start e end valorizzati (paused pulito)
 */
export function resolveLogisticsTaskExecutionStatus(input: {
  lgRealStart?: unknown;
  lgRealEnd?: unknown;
  lgPaused?: unknown;
  lg_real_start?: unknown;
  lg_real_end?: unknown;
  lg_paused?: unknown;
}): LogisticsTaskExecutionStatus {
  const hasStart = isLogisticsExecutionFieldSet(
    input.lgRealStart ?? input.lg_real_start
  );
  const hasEnd = isLogisticsExecutionFieldSet(
    input.lgRealEnd ?? input.lg_real_end
  );
  const paused = parseLogisticsPaused(input.lgPaused ?? input.lg_paused);

  if (hasStart && hasEnd) return "completed";
  if (hasStart && !hasEnd && paused) return "paused";
  if (hasStart && !hasEnd && !paused) return "in_progress";
  return "not_started";
}

/** Campi Adam da preservare nei mapper UI timeline/container. */
export function pickLogisticsExecutionStatusFields(task: any): {
  lg_real_start: string | null;
  lg_real_end: string | null;
  lg_paused: boolean;
  logistics_execution_status: LogisticsTaskExecutionStatus;
} {
  const rawStart = task?.lg_real_start ?? task?.lgRealStart;
  const rawEnd = task?.lg_real_end ?? task?.lgRealEnd;
  const lg_real_start =
    rawStart == null || String(rawStart).trim() === "" ? null : String(rawStart);
  const lg_real_end =
    rawEnd == null || String(rawEnd).trim() === "" ? null : String(rawEnd);
  const lg_paused = parseLogisticsPaused(task?.lg_paused ?? task?.lgPaused);
  const logistics_execution_status =
    (task?.logistics_execution_status as LogisticsTaskExecutionStatus | undefined) ??
    resolveLogisticsTaskExecutionStatus({
      lg_real_start,
      lg_real_end,
      lg_paused,
    });

  return {
    lg_real_start,
    lg_real_end,
    lg_paused,
    logistics_execution_status,
  };
}

export type LogisticsTaskExecutionStatusFields = ReturnType<
  typeof pickLogisticsExecutionStatusFields
>;

export function logisticsExecutionStatusFieldsEqual(
  task: any,
  fields: LogisticsTaskExecutionStatusFields
): boolean {
  const current = pickLogisticsExecutionStatusFields(task);
  return (
    current.lg_real_start === fields.lg_real_start &&
    current.lg_real_end === fields.lg_real_end &&
    current.lg_paused === fields.lg_paused &&
    current.logistics_execution_status === fields.logistics_execution_status
  );
}

function parseLogisticsClockToMinutes(value: unknown): number | null {
  if (!isLogisticsExecutionFieldSet(value)) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.getHours() * 60 + value.getMinutes() + value.getSeconds() / 60;
  }
  const match = String(value).trim().match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  if (hours > 47 || minutes > 59 || seconds > 59) return null;
  return hours * 60 + minutes + seconds / 60;
}

function logisticsExecutionStatusOf(task: any): LogisticsTaskExecutionStatus {
  return (
    (task?.logistics_execution_status as LogisticsTaskExecutionStatus | undefined) ??
    resolveLogisticsTaskExecutionStatus(task ?? {})
  );
}

/**
 * Minuti dell'ultima azione Adam sul task (fine se compilato, altrimenti apertura).
 * null se il task non è ancora stato aperto.
 */
export function logisticsExecutionActivityMinutes(task: any): number | null {
  const status = logisticsExecutionStatusOf(task);
  if (status === "not_started") return null;
  const start = parseLogisticsClockToMinutes(task?.lgRealStart ?? task?.lg_real_start);
  const end = parseLogisticsClockToMinutes(task?.lgRealEnd ?? task?.lg_real_end);
  if (status === "completed") return end ?? start ?? 0;
  return start ?? end ?? 0;
}

/**
 * Ordine reale della giornata: quando il task è stato aperto.
 * Se manca l'apertura, si usa la fine. null se non è ancora stato aperto.
 */
export function logisticsVisitOrderMinutes(task: any): number | null {
  const status = logisticsExecutionStatusOf(task);
  if (status === "not_started") return null;
  const start = parseLogisticsClockToMinutes(task?.lgRealStart ?? task?.lg_real_start);
  const end = parseLogisticsClockToMinutes(task?.lgRealEnd ?? task?.lg_real_end);
  return start ?? end ?? 0;
}

export function logisticsExecutionTaskKey(task: any): string {
  return String(task?.id ?? task?.task_id ?? "");
}

/**
 * Task aperti, in pausa o compilati prima degli altri, nell'ordine in cui sono stati aperti.
 * Quelli ancora da fare restano dopo, nell'ordine di sequenza già salvato.
 */
export function compareLogisticsTasksByLiveSequence(a: any, b: any): number {
  const actA = logisticsVisitOrderMinutes(a);
  const actB = logisticsVisitOrderMinutes(b);
  const touchedA = actA != null;
  const touchedB = actB != null;
  if (touchedA !== touchedB) return touchedA ? -1 : 1;
  if (touchedA && touchedB && actA !== actB) return (actA as number) - (actB as number);

  const seqA = Number(a?.sequence);
  const seqB = Number(b?.sequence);
  const hasA = Number.isFinite(seqA);
  const hasB = Number.isFinite(seqB);
  if (hasA && hasB && seqA !== seqB) return seqA - seqB;
  if (hasA !== hasB) return hasA ? -1 : 1;
  return 0;
}

/** Id del task aperto o compilato più di recente. Uno solo per lista. */
export function latestLogisticsExecutionTaskId(tasks: any[]): string | null {
  let latestKey = "";
  let latestMinutes = -1;
  let latestSequence = Number.POSITIVE_INFINITY;

  for (const task of tasks) {
    const minutes = logisticsExecutionActivityMinutes(task);
    if (minutes == null) continue;
    const key = logisticsExecutionTaskKey(task);
    if (!key) continue;
    const sequence = Number(task?.sequence);
    const sequenceRank = Number.isFinite(sequence) ? sequence : Number.POSITIVE_INFINITY;
    const isNewer =
      minutes > latestMinutes ||
      (minutes === latestMinutes && sequenceRank < latestSequence);
    if (!isNewer) continue;
    latestMinutes = minutes;
    latestSequence = sequenceRank;
    latestKey = key;
  }

  return latestKey || null;
}

/** Riordina una corsia già isolata (live oppure leftover) secondo l'esecuzione reale. */
export function reorderLogisticsTasksByActualExecution<T>(tasks: T[]): {
  tasks: T[];
  changed: boolean;
} {
  if (!Array.isArray(tasks) || tasks.length < 2) return { tasks, changed: false };
  if (!tasks.some((task) => logisticsVisitOrderMinutes(task) != null)) {
    return { tasks, changed: false };
  }

  const ordered = [...tasks].sort(compareLogisticsTasksByLiveSequence);
  const changed = ordered.some(
    (task, index) => logisticsExecutionTaskKey(task) !== logisticsExecutionTaskKey(tasks[index])
  );
  return { tasks: changed ? ordered : tasks, changed };
}

/** Applica gli stati Adam alle assegnazioni timeline senza toccare orari/sequenza. */
export function mergeLogisticsExecutionStatusIntoAssignments<
  T extends { tasks?: any[] },
>(
  assignments: T[],
  statuses: Record<string, LogisticsTaskExecutionStatusFields>
): { assignments: T[]; changed: boolean } {
  let changed = false;
  const next = assignments.map((row) => {
    const tasks = row.tasks;
    if (!Array.isArray(tasks) || tasks.length === 0) return row;

    let rowChanged = false;
    const nextTasks = tasks.map((task) => {
      const id = String(task?.task_id ?? task?.id ?? "").trim();
      if (!id) return task;
      const fields = statuses[id];
      if (!fields || logisticsExecutionStatusFieldsEqual(task, fields)) return task;
      rowChanged = true;
      changed = true;
      return { ...task, ...fields };
    });

    if (!rowChanged) return row;
    return { ...row, tasks: nextTasks };
  });

  return { assignments: changed ? next : assignments, changed };
}
