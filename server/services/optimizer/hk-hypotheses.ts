import pool from "../../../shared/pg-db";
import type { HkHypothesisAssignment, HkHypothesisPickerItem } from "../../../shared/hk-assignment-hypotheses";
import type { TriadeShortage } from "../../../shared/balanced-assignment";
import { loadHkConstraintSettings } from "./load-hk-constraints";
import { runBalancedDay } from "./runBalancedDay";
import type { AssignmentScope } from "../../../shared/assignment-scope";
import type { WorkloadBalanceChoice } from "../../../shared/workload-balance-choice";

export class AssignmentBlockedError extends Error {
  code: "TRIADE_INSUFFICIENT" | "NO_CLEANERS";
  shortages: TriadeShortage[];

  constructor(code: "TRIADE_INSUFFICIENT" | "NO_CLEANERS", message: string, shortages: TriadeShortage[] = []) {
    super(message);
    this.name = "AssignmentBlockedError";
    this.code = code;
    this.shortages = shortages;
  }
}

async function loadHypothesisAssignments(runId: string): Promise<{
  assignments: HkHypothesisAssignment[];
  totalTravelMin: number;
}> {
  const rows = await pool.query<{
    task_id: number;
    cleaner_id: number;
    sequence: number | null;
    start_time: string | null;
    end_time: string | null;
    travel_minutes_from_prev: number | null;
    priority_type: string | null;
  }>(
    `SELECT task_id, cleaner_id, sequence, start_time::text, end_time::text,
            travel_minutes_from_prev, priority_type
     FROM optimizer.optimizer_assignment
     WHERE run_id = $1
     ORDER BY cleaner_id, sequence`,
    [runId]
  );
  const assignments = rows.rows.map((row) => ({
    taskId: Number(row.task_id),
    cleanerId: Number(row.cleaner_id),
    sequence: Number(row.sequence ?? 0),
    startTime: row.start_time,
    endTime: row.end_time,
    travelMin: Number(row.travel_minutes_from_prev ?? 0),
    priority: row.priority_type,
  }));
  const totalTravelMin = assignments.reduce((sum, row) => sum + row.travelMin, 0);
  return { assignments, totalTravelMin };
}

export async function runHkAssignmentHypotheses(
  workDate: string,
  scope: AssignmentScope = "housekeeping",
  workloadChoice?: WorkloadBalanceChoice,
  ignoreTriade = false,
): Promise<HkHypothesisPickerItem[]> {
  const settings = await loadHkConstraintSettings();
  console.log(`[hk-hypotheses] Calcolo assegnazione per ${workDate} (${scope})${ignoreTriade ? ", triade ignorata" : ""}`);
  const result = await runBalancedDay(workDate, settings, scope, workloadChoice, ignoreTriade);
  if (result.status === "blocked") {
    throw new AssignmentBlockedError(result.blocked.code, result.blocked.message, result.blocked.shortages);
  }
  if (result.status === "failed") {
    throw new Error(result.error || "Assegnazione non calcolata");
  }
  const loaded = await loadHypothesisAssignments(result.runId);
  return [
    {
      summary: {
        id: "assegnazione",
        title: ignoreTriade ? "Assegnazione senza triade" : "Assegnazione",
        description: ignoreTriade
          ? "Tutti gli appartamenti sono assegnati. La triade è stata ignorata su tua richiesta. Restano prima checkout e check-in, poi la distanza."
          : "Tutti gli appartamenti sono assegnati. Prima checkout e check-in, poi triade, poi distanza. Il carico segue le ore scelte prima.",
        assignedTaskCount: result.summary.tasksAssigned,
        droppedTaskCount: result.summary.tasksUnassigned,
        totalTravelMin: Math.round(loaded.totalTravelMin),
      },
      runId: result.runId,
      assignments: loaded.assignments,
    },
  ];
}
