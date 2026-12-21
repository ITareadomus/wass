/** Snapshot in sola lettura della giornata, per il tutorial. Non scrive sul database. */

import { query } from "../../shared/pg-db";
import {
  parseTutorialDay,
  stripTutorialAssignments,
  type TutorialDay,
  type TutorialPriority,
  type TutorialTriade,
} from "../../shared/tutorial-day";
import { loadActiveTriadeLevels, loadCleanerTriadeByIds, type CleanerTriadeLevel } from "./adam-triade";
import { resolveTaskTriade } from "./adam-task-triade";
import { pgDailyAssignmentsService } from "./pg-daily-assignments-service";
import { loadSelectedCleaners } from "./workspace-files";

function asPriority(value: unknown, fallback: TutorialPriority): TutorialPriority {
  const raw = String(value ?? "").trim().toLowerCase().replace(/_/g, "-");
  if (raw === "early-out" || raw === "eo" || raw === "earlyout") return "early-out";
  if (raw === "high" || raw === "high-priority" || raw === "hp") return "high";
  if (raw === "low" || raw === "low-priority" || raw === "lp") return "low";
  return fallback;
}

function num(value: unknown, fallback = 0): number {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}

function text(value: unknown, fallback = ""): string {
  const next = String(value ?? "").trim();
  return next || fallback;
}

function clock(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return `${String(Number(match[1])).padStart(2, "0")}:${match[2]}`;
}

function levelByWeight(levels: CleanerTriadeLevel[], weight: number | null | undefined): TutorialTriade | null {
  if (weight == null || !Number.isFinite(weight) || weight < 1) return null;
  return levels.find((level) => level.weight === weight) ?? { weight };
}

async function readTaskTriadeOverrides(workDate: string): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  try {
    const result = await query(
      `SELECT task_id, weight FROM daily_task_triade_override WHERE work_date = $1`,
      [workDate],
    );
    for (const row of result.rows) {
      const taskId = Number(row.task_id);
      const weight = Number(row.weight);
      if (Number.isFinite(taskId) && taskId > 0 && Number.isInteger(weight) && weight >= 0) {
        out.set(taskId, weight);
      }
    }
  } catch {
    /* tabella assente: nessuna eccezione di giornata */
  }
  return out;
}

async function readCleanerTriadeOverrides(
  workDate: string,
): Promise<Map<number, { weight: number; trial: boolean }>> {
  const out = new Map<number, { weight: number; trial: boolean }>();
  try {
    const promoted = await query(
      `SELECT cleaner_id, weight
       FROM cleaner_triade_promotion
       WHERE start_date <= $1::date
         AND start_date + (days - 1) >= $1::date`,
      [workDate],
    );
    for (const row of promoted.rows) {
      const cleanerId = Number(row.cleaner_id);
      const weight = Number(row.weight);
      if (Number.isFinite(cleanerId) && cleanerId > 0 && Number.isInteger(weight) && weight >= 1) {
        out.set(cleanerId, { weight, trial: true });
      }
    }
  } catch {
    /* nessuna promozione */
  }
  try {
    const manual = await query(
      `SELECT cleaner_id, weight FROM daily_cleaner_triade_override WHERE work_date = $1`,
      [workDate],
    );
    for (const row of manual.rows) {
      const cleanerId = Number(row.cleaner_id);
      const weight = Number(row.weight);
      if (Number.isFinite(cleanerId) && cleanerId > 0 && Number.isInteger(weight) && weight >= 1) {
        out.set(cleanerId, { weight, trial: false });
      }
    }
  } catch {
    /* nessuna eccezione cleaner */
  }
  return out;
}

async function readLockedCleanerIds(workDate: string): Promise<Set<number>> {
  const out = new Set<number>();
  try {
    const result = await query(
      `SELECT cleaner_id FROM daily_cleaner_locks WHERE work_date = $1 AND is_locked = true`,
      [workDate],
    );
    for (const row of result.rows) {
      const id = Number(row.cleaner_id);
      if (Number.isFinite(id)) out.add(id);
    }
  } catch {
    /* nessun lock cleaner */
  }
  return out;
}

export async function buildTutorialDaySnapshot(
  workDate: string,
  includeAssignments: boolean,
): Promise<TutorialDay> {
  const [containers, timeline, selected, lockedCleaners, levels, taskOverrides, cleanerOverrides] =
    await Promise.all([
      pgDailyAssignmentsService.loadContainers(workDate, "housekeeping", { ensureCancelledLocks: false }),
      pgDailyAssignmentsService.loadTimeline(workDate, "housekeeping"),
      loadSelectedCleaners(workDate, "housekeeping"),
      readLockedCleanerIds(workDate),
      loadActiveTriadeLevels().catch(() => [] as CleanerTriadeLevel[]),
      readTaskTriadeOverrides(workDate),
      readCleanerTriadeOverrides(workDate),
    ]);

  const aliases = await pgDailyAssignmentsService.getAllCleanerAliases();
  const cleanerMap = new Map<number, Record<string, unknown>>();

  for (const cleaner of selected?.cleaners ?? []) {
    const id = Number(cleaner?.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    cleanerMap.set(id, { ...cleaner });
  }
  for (const entry of timeline?.cleaners_assignments ?? []) {
    const id = Number(entry?.cleaner?.id);
    if (!Number.isFinite(id) || id <= 0 || cleanerMap.has(id)) continue;
    cleanerMap.set(id, { ...entry.cleaner });
  }

  const cleanerIds = [...cleanerMap.keys()];
  const triadeByCleaner = await loadCleanerTriadeByIds(cleanerIds).catch(
    () => new Map<number, CleanerTriadeLevel>(),
  );

  const cleaners = cleanerIds.map((id) => {
    const row = cleanerMap.get(id) ?? { id };
    const alias = aliases.get(id);
    const override = cleanerOverrides.get(id);
    const base = (row.triade as TutorialTriade | undefined) ?? triadeByCleaner.get(id) ?? null;
    return {
      id,
      name: text(row.name, alias?.name || `ID ${id}`),
      lastname: text(row.lastname, alias?.lastname || ""),
      alias: text(row.alias, alias?.alias || ""),
      role: text(row.role, "Standard"),
      premium: Boolean(row.premium),
      start_time: clock(row.start_time) ?? "10:00",
      end_time: clock(row.end_time) ?? "18:00",
      contract_type: text(row.contract_type, "Full time"),
      address: text(row.address),
      lat: row.lat == null || row.lat === "" ? null : num(row.lat),
      lng: row.lng == null || row.lng === "" ? null : num(row.lng),
      locked: lockedCleaners.has(id),
      triade: override ? levelByWeight(levels, override.weight) : base,
      triade_trial: override?.trial === true,
    };
  });

  type AptDraft = Record<string, unknown> & { priority: TutorialPriority };
  const apartments = new Map<number, AptDraft>();

  const takeTask = (task: any, fallbackPriority: TutorialPriority) => {
    const taskId = Number(task?.task_id ?? task?.id);
    if (!Number.isFinite(taskId) || taskId <= 0) return;
    const current = apartments.get(taskId) ?? { priority: fallbackPriority };
    apartments.set(taskId, {
      ...current,
      ...task,
      task_id: taskId,
      priority: asPriority(task?.priority, current.priority ?? fallbackPriority),
    });
  };

  for (const task of containers?.containers?.early_out?.tasks ?? []) takeTask(task, "early-out");
  for (const task of containers?.containers?.high_priority?.tasks ?? []) takeTask(task, "high");
  for (const task of containers?.containers?.low_priority?.tasks ?? []) takeTask(task, "low");

  const assignmentByTask = new Map<
    number,
    { cleanerId: number; sequence: number; collaboratorIds: number[]; primary: boolean }
  >();
  for (const entry of timeline?.cleaners_assignments ?? []) {
    const cleanerId = Number(entry?.cleaner?.id);
    if (!Number.isFinite(cleanerId)) continue;
    for (const task of entry?.tasks ?? []) {
      takeTask(task, asPriority(task?.priority, "low"));
      const taskId = Number(task?.task_id ?? task?.id);
      if (!Number.isFinite(taskId)) continue;
      const collaboratorIds = Array.isArray(task?.collaborator_ids)
        ? task.collaborator_ids.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id))
        : [];
      const primary = task?.is_primary !== false;
      const existing = assignmentByTask.get(taskId);
      if (!existing || (primary && !existing.primary)) {
        assignmentByTask.set(taskId, {
          cleanerId,
          sequence: Math.max(1, Math.round(num(task?.sequence, 1))),
          collaboratorIds,
          primary,
        });
      }
    }
  }

  const triadeInputs = [...apartments.values()].map((task) => ({
    id: Number(task.task_id),
    operation_id: task.operation_id == null || task.operation_id === "" ? null : Number(task.operation_id),
    client_id: task.client_id == null || task.client_id === "" ? null : Number(task.client_id),
  }));
  const triadeRows = await resolveTaskTriade(triadeInputs).catch(() => []);
  const triadeByTask = new Map(triadeRows.map((row) => [row.id, row]));

  const apartmentRows = [...apartments.values()].map((task) => {
    const taskId = Number(task.task_id);
    const assignment = assignmentByTask.get(taskId);
    const resolved = triadeByTask.get(taskId);
    const overrideWeight = taskOverrides.get(taskId);
    const cleaning = num(task.cleaning_time, 0);
    return {
      task_id: taskId,
      logistic_code: text(task.logistic_code ?? task.name, String(taskId)),
      alias: text(task.alias, text(task.logistic_code, String(taskId))),
      address: text(task.address, "Indirizzo non disponibile"),
      apt_code: text(task.apt_code),
      lat: num(task.lat, 0),
      lng: num(task.lng, 0),
      type_apt: text(task.type_apt, "Appartamento"),
      premium: Boolean(task.premium),
      straordinaria: Boolean(task.straordinaria),
      priority: task.priority,
      cleaning_time: cleaning > 0 ? cleaning : 60,
      checkout_date: text(task.checkout_date, workDate),
      checkout_time: clock(task.checkout_time),
      checkin_date: text(task.checkin_date, workDate),
      checkin_time: clock(task.checkin_time),
      pax_out: Math.max(0, Math.round(num(task.pax_out, 0))),
      pax_in: Math.max(0, Math.round(num(task.pax_in, 0))),
      customer_name: text(task.customer_name, "Cliente"),
      customer_reference: text(task.customer_reference),
      customer_note: text(task.customer_note),
      operation_id: Math.round(num(task.operation_id, 1)),
      confirmed_operation: task.confirmed_operation !== false,
      small_equipment: Boolean(task.small_equipment),
      structure_id: Math.round(num(task.structure_id, taskId)),
      locked: Boolean(task.locked),
      locked_reason: text(task.locked_reason),
      assigned_cleaner_id: includeAssignments ? assignment?.cleanerId ?? null : null,
      sequence: includeAssignments ? assignment?.sequence ?? null : null,
      collaborator_ids: includeAssignments ? assignment?.collaboratorIds ?? [] : [],
      triade:
        overrideWeight != null
          ? overrideWeight < 1
            ? null
            : levelByWeight(levels, overrideWeight)
          : resolved?.triade ?? null,
      customer_triade: resolved?.customer_triade ?? null,
    };
  });

  if (cleaners.length === 0) {
    throw new Error("Nessun cleaner convocato in questa data.");
  }
  if (apartmentRows.length === 0) {
    throw new Error("Nessun appartamento in questa data.");
  }

  const day = parseTutorialDay({ workDate, cleaners, apartments: apartmentRows });
  return includeAssignments ? day : stripTutorialAssignments(day);
}
