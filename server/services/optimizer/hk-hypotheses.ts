import pool from "../../../shared/pg-db";
import type { HkHypothesisAssignment, HkHypothesisPickerItem } from "../../../shared/hk-assignment-hypotheses";
import { hkRouteHypothesisVariants } from "../../../shared/hk-assignment-hypotheses";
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

function assignmentFingerprint(assignments: HkHypothesisAssignment[]): string {
  return assignments
    .slice()
    .sort((a, b) => a.taskId - b.taskId)
    .map((row) => `${row.taskId}:${row.cleanerId}:${row.sequence}`)
    .join("|");
}

export async function runHkAssignmentHypotheses(
  workDate: string,
  scope: AssignmentScope = "housekeeping",
  workloadChoice?: WorkloadBalanceChoice,
  ignoreTriade = false,
): Promise<HkHypothesisPickerItem[]> {
  const settings = await loadHkConstraintSettings();
  const variants = hkRouteHypothesisVariants(settings);
  console.log(`[hk-hypotheses] Calcolo ${variants.length} ipotesi per ${workDate} (${scope})${ignoreTriade ? ", triade ignorata" : ""}`);

  const hypotheses: HkHypothesisPickerItem[] = [];
  const seen = new Set<string>();

  for (const variant of variants) {
    const result = await runBalancedDay(workDate, variant.settings, scope, workloadChoice, ignoreTriade);
    if (result.status === "blocked") {
      throw new AssignmentBlockedError(result.blocked.code, result.blocked.message, result.blocked.shortages);
    }
    if (result.status === "failed") {
      throw new Error(result.error || "Assegnazione non calcolata");
    }
    const loaded = await loadHypothesisAssignments(result.runId);
    const fingerprint = assignmentFingerprint(loaded.assignments);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    hypotheses.push({
      summary: {
        id: variant.id,
        title: variant.title,
        description: ignoreTriade
          ? `${variant.description} La triade è stata ignorata su tua richiesta.`
          : variant.description,
        assignedTaskCount: result.summary.tasksAssigned,
        droppedTaskCount: result.summary.tasksUnassigned,
        totalTravelMin: Math.round(loaded.totalTravelMin),
      },
      runId: result.runId,
      assignments: loaded.assignments,
    });
  }

  if (hypotheses.length === 0) {
    throw new Error("Nessuna assegnazione disponibile");
  }
  return hypotheses;
}
