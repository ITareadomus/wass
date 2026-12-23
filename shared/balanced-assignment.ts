import { rankableConstraintOrder, type HkConstraintSettings, type HkRankableConstraintId } from "./hk-constraint-settings";

export interface BalancedApartmentTypes {
  standard_apt: string[];
  premium_apt: string[];
  straordinario_apt: string[];
  formatore_apt: string[];
  ufficio_apt: string[];
}

export interface BalancedFormatoreRules {
  allowedPriorities: string[];
  standardApt: boolean;
}

export type BalancedPriority = "EO" | "HP" | "LP";

export interface BalancedTask {
  taskId: number;
  logisticCode: number;
  lat: number;
  lng: number;
  cleaningMin: number;
  checkoutMin: number | null;
  checkinMin: number | null;
  priority: BalancedPriority | null;
  triadeWeight: number;
  premium: boolean;
  straordinaria: boolean;
  typeApt: string;
  isOffice: boolean;
}

export interface BalancedCleaner {
  cleanerId: number;
  role: string;
  triadeWeight: number;
  startMin: number;
  endMin: number;
  fixedCount: number;
  fixedWorkMin: number;
  /** Orari già occupati da task bloccati o preassegnati. Non si sovrappongono. */
  fixedBlocks?: Array<{ startMin: number; endMin: number; lat: number; lng: number }>;
  fixedHasLongOt: boolean;
  fixedHasAnyOt: boolean;
  anchor: { lat: number; lng: number; endMin: number } | null;
  /** Ore di pulizia a cui avvicinare questo cleaner. Vuoto: usa la media di tutti. */
  targetMin?: number | null;
}

export interface BalancedInput {
  tasks: BalancedTask[];
  cleaners: BalancedCleaner[];
  settings: HkConstraintSettings;
  apartmentTypes: BalancedApartmentTypes;
  formatore: BalancedFormatoreRules | null;
  /** Solo dopo che l'utente ha visto che la triade non è rispettabile. */
  ignoreTriade?: boolean;
}

export interface BalancedAssignmentRow {
  taskId: number;
  cleanerId: number;
  sequence: number;
  startMin: number;
  endMin: number;
  travelMin: number;
  priority: BalancedPriority | null;
  violations: string[];
}

export interface BalancedUnassigned {
  taskId: number;
  reason: string;
}

export interface TriadeShortage {
  level: number;
  apartments: number;
  cleaners: number;
  capacity: number;
}

export interface BalancedBlocked {
  code: "TRIADE_INSUFFICIENT" | "NO_CLEANERS";
  message: string;
  shortages: TriadeShortage[];
}

export interface BalancedResult {
  assignments: BalancedAssignmentRow[];
  unassigned: BalancedUnassigned[];
  fifthTaskCleaners: number;
  blocked?: BalancedBlocked;
  windowViolationMin: number;
  triadeViolations: number;
  travelOverflowMin: number;
  totalTravelMin: number;
}

interface Stop {
  lat: number;
  lng: number;
}

interface CleanerEval {
  cleanerId: number;
  windowMin: number;
  checkoutMin: number;
  checkinMin: number;
  triadeCount: number;
  overflowMin: number;
  travel: number;
  load: number;
  count: number;
  rows: BalancedAssignmentRow[];
}

interface SolutionScore {
  unassigned: number;
  windowMin: number;
  checkoutMin: number;
  checkinMin: number;
  triadeCount: number;
  overflowMin: number;
  travel: number;
  workload: number;
}

interface SolveContext {
  travelMax: number;
  ignoreTriade: boolean;
  rank: HkRankableConstraintId[];
}

const DEFAULT_TRAVEL_MAX = 45;
const MISSING_COORD_TRAVEL = 12;

function hasCoords(point: { lat: number; lng: number } | null | undefined): point is Stop {
  return !!point && Number.isFinite(point.lat) && Number.isFinite(point.lng);
}

function travelMinutes(a: Stop | null, b: Stop | null): number {
  if (!a || !b) return 0;
  if (!hasCoords(a) || !hasCoords(b)) return MISSING_COORD_TRAVEL;
  const meters = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  const distReale = (meters / 1000) * 1.5;
  let moving = distReale * 5;
  if (distReale < 0.8) moving = distReale * 6;
  else if (distReale < 2.5) moving = distReale * 10;
  return Math.round(Math.max(2, 5 + moving));
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

function travelMaxOf(settings: HkConstraintSettings): number {
  const value = Number(settings.travelHardMaxMin);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TRAVEL_MAX;
}

function cleanerCanTake(cleaner: BalancedCleaner, task: BalancedTask, ignoreTriade: boolean): boolean {
  if (ignoreTriade) return true;
  return cleaner.triadeWeight >= task.triadeWeight;
}

function slackOf(task: BalancedTask): number {
  const ready = task.checkoutMin ?? 0;
  const due = task.checkinMin ?? 24 * 60;
  return due - ready - Math.max(0, task.cleaningMin);
}

function compareTasks(a: BalancedTask, b: BalancedTask): number {
  const slack = slackOf(a) - slackOf(b);
  if (slack !== 0) return slack;
  if (b.triadeWeight !== a.triadeWeight) return b.triadeWeight - a.triadeWeight;
  const aDue = a.checkinMin ?? 24 * 60;
  const bDue = b.checkinMin ?? 24 * 60;
  if (aDue !== bDue) return aDue - bDue;
  if (b.cleaningMin !== a.cleaningMin) return b.cleaningMin - a.cleaningMin;
  return a.taskId - b.taskId;
}

function metricValue(
  score: {
    checkoutMin: number;
    checkinMin: number;
    triadeCount: number;
    overflowMin: number;
    travel: number;
    workload?: number;
    load?: number;
  },
  key: HkRankableConstraintId,
): number[] {
  if (key === "checkout") return [score.checkoutMin];
  if (key === "checkin") return [score.checkinMin];
  if (key === "triadeCeiling") return [score.triadeCount];
  if (key === "travel") return [score.overflowMin, score.travel];
  return [score.workload ?? score.load ?? 0];
}

function compareByRank(
  a: {
    checkoutMin: number;
    checkinMin: number;
    triadeCount: number;
    overflowMin: number;
    travel: number;
    workload?: number;
    load?: number;
  },
  b: {
    checkoutMin: number;
    checkinMin: number;
    triadeCount: number;
    overflowMin: number;
    travel: number;
    workload?: number;
    load?: number;
  },
  rank: HkRankableConstraintId[],
): number {
  const keys = rank.length > 0 ? rank : rankableConstraintOrder(null);
  for (const key of keys) {
    const left = metricValue(a, key);
    const right = metricValue(b, key);
    for (let i = 0; i < left.length; i++) {
      if (left[i] !== right[i]) return left[i] - right[i];
    }
  }
  return 0;
}

function compareScore(a: SolutionScore, b: SolutionScore, rank: HkRankableConstraintId[]): number {
  if (a.unassigned !== b.unassigned) return a.unassigned - b.unassigned;
  const ranked = compareByRank(a, b, rank);
  if (ranked !== 0) return ranked;
  if (a.windowMin !== b.windowMin) return a.windowMin - b.windowMin;
  if (a.travel !== b.travel) return a.travel - b.travel;
  return a.workload - b.workload;
}

function compareEval(a: CleanerEval, b: CleanerEval, rank: HkRankableConstraintId[]): number {
  const ranked = compareByRank(a, b, rank);
  if (ranked !== 0) return ranked;
  if (a.windowMin !== b.windowMin) return a.windowMin - b.windowMin;
  if (a.travel !== b.travel) return a.travel - b.travel;
  return a.load - b.load;
}

function averageCleaning(input: BalancedInput): number {
  if (input.cleaners.length === 0) return 0;
  const fixed = input.cleaners.reduce((sum, cleaner) => sum + cleaner.fixedWorkMin, 0);
  const fresh = input.tasks.reduce((sum, task) => sum + task.cleaningMin, 0);
  return (fixed + fresh) / input.cleaners.length;
}

function targetMinutes(cleaner: BalancedCleaner, shared: number): number {
  return cleaner.targetMin != null && cleaner.targetMin > 0 ? cleaner.targetMin : shared;
}

function freeMinutes(cleaner: BalancedCleaner): number {
  const shift = Math.max(0, cleaner.endMin - cleaner.startMin);
  const occupied = (cleaner.fixedBlocks ?? []).reduce((sum, block) => sum + Math.max(0, block.endMin - block.startMin), 0);
  return Math.max(0, shift - occupied);
}

function optimisticCapacity(cleaner: BalancedCleaner, avgCleaning: number): number {
  const perTask = Math.max(25, avgCleaning);
  return Math.max(0, Math.floor(freeMinutes(cleaner) / perTask));
}

export function triadeShortages(tasks: BalancedTask[], cleaners: BalancedCleaner[]): TriadeShortage[] {
  if (tasks.length === 0) return [];
  const shortages: TriadeShortage[] = [];
  const levels = [3, 2, 1];
  for (const level of levels) {
    const needing = tasks.filter((task) => task.triadeWeight >= level);
    if (needing.length === 0) continue;
    const able = cleaners.filter((cleaner) => cleaner.triadeWeight >= level);
    const avg = needing.reduce((sum, task) => sum + Math.max(0, task.cleaningMin), 0) / needing.length;
    const capacity = able.reduce((sum, cleaner) => sum + optimisticCapacity(cleaner, avg), 0);
    if (able.length === 0 || needing.length > capacity) {
      shortages.push({
        level,
        apartments: needing.length,
        cleaners: able.length,
        capacity,
      });
    }
  }
  const uncovered = tasks.filter((task) => !cleaners.some((cleaner) => cleaner.triadeWeight >= task.triadeWeight));
  if (uncovered.length > 0 && shortages.length === 0) {
    const level = Math.max(...uncovered.map((task) => task.triadeWeight));
    shortages.push({
      level,
      apartments: uncovered.length,
      cleaners: 0,
      capacity: 0,
    });
  }
  return shortages;
}

function shortageMessage(shortages: TriadeShortage[]): string {
  const parts = shortages.map((row) => {
    if (row.cleaners === 0) {
      return `livello ${row.level}: ${row.apartments} appartamenti e nessun cleaner di livello sufficiente`;
    }
    return `livello ${row.level}: ${row.apartments} appartamenti, ${row.cleaners} cleaner, capienza stimata ${row.capacity}`;
  });
  return `Assegnazione non avviata: non ci sono abbastanza cleaner per rispettare la triade. ${parts.join(". ")}.`;
}

function simulateOrder(
  cleaner: BalancedCleaner,
  order: BalancedTask[],
  ctx: SolveContext,
): CleanerEval {
  const rows: BalancedAssignmentRow[] = [];
  let windowMin = 0;
  let checkoutMin = 0;
  let checkinMin = 0;
  let triadeCount = 0;
  let overflowMin = 0;
  let travelSum = 0;
  let cleaning = 0;
  let cursor = cleaner.anchor?.endMin ?? cleaner.startMin;
  let prev: Stop | null = cleaner.anchor ? { lat: cleaner.anchor.lat, lng: cleaner.anchor.lng } : null;
  const fixedBlocks = [...(cleaner.fixedBlocks ?? [])].sort((a, b) => a.startMin - b.startMin);

  for (const task of order) {
    if (cleaner.triadeWeight < task.triadeWeight) triadeCount += 1;
    let from: Stop | null = prev;
    const place = (fromPoint: Stop | null, afterMin: number) => {
      const leg = fromPoint ? travelMinutes(fromPoint, task) : 0;
      const arrival = afterMin + leg;
      let start = arrival;
      if (task.checkoutMin != null && arrival < task.checkoutMin) start = task.checkoutMin;
      let end = start + task.cleaningMin;
      if (task.checkinMin != null && end > task.checkinMin && task.checkoutMin != null) {
        const earliest = Math.max(arrival, task.checkoutMin);
        const earliestEnd = earliest + task.cleaningMin;
        if (earliestEnd > task.checkinMin && arrival < task.checkoutMin) {
          const lateIfWait = earliestEnd - task.checkinMin;
          const earlyIfSkip = task.checkoutMin - arrival;
          if (lateIfWait <= earlyIfSkip) {
            start = earliest;
            end = earliestEnd;
          }
        }
      }
      return { leg, start, end, arrival };
    };

    let placed = place(from, cursor);
    for (let guard = 0; guard < fixedBlocks.length + 1; guard += 1) {
      const hit = fixedBlocks.find((block) => placed.start < block.endMin && placed.end > block.startMin);
      if (!hit) break;
      from = { lat: hit.lat, lng: hit.lng };
      placed = place(from, hit.endMin);
    }

    const codes: string[] = [];
    if (task.checkoutMin != null && placed.start < task.checkoutMin) {
      const late = task.checkoutMin - placed.start;
      checkoutMin += late;
      windowMin += late;
      codes.push("CHECKOUT");
    }
    if (task.checkinMin != null && placed.end > task.checkinMin) {
      const late = placed.end - task.checkinMin;
      checkinMin += late;
      windowMin += late;
      codes.push("CHECKIN");
    }
    if (placed.leg > ctx.travelMax) {
      overflowMin += placed.leg - ctx.travelMax;
      codes.push("TRAVEL_MAX");
    }
    if (!cleanerCanTake(cleaner, task, false) && ctx.ignoreTriade) codes.push("TRIADE_CEILING");

    travelSum += placed.leg;
    cleaning += task.cleaningMin;
    rows.push({
      taskId: task.taskId,
      cleanerId: cleaner.cleanerId,
      sequence: rows.length + 1,
      startMin: placed.start,
      endMin: placed.end,
      travelMin: placed.leg,
      priority: task.priority,
      violations: codes,
    });
    cursor = placed.end;
    prev = hasCoords(task) ? { lat: task.lat, lng: task.lng } : prev;
  }

  return {
    cleanerId: cleaner.cleanerId,
    windowMin,
    checkoutMin,
    checkinMin,
    triadeCount,
    overflowMin,
    travel: travelSum,
    load: cleaner.fixedWorkMin + cleaning,
    count: order.length,
    rows,
  };
}

function nearestOrder(tasks: BalancedTask[], origin: Stop | null): BalancedTask[] {
  const left = tasks.slice();
  const ordered: BalancedTask[] = [];
  let cursor = origin;
  while (left.length > 0) {
    let best = 0;
    let bestTravel = Number.POSITIVE_INFINITY;
    for (let i = 0; i < left.length; i++) {
      const travel = cursor ? travelMinutes(cursor, left[i]) : 0;
      if (travel < bestTravel || (travel === bestTravel && left[i].taskId < left[best].taskId)) {
        best = i;
        bestTravel = travel;
      }
    }
    const next = left.splice(best, 1)[0];
    ordered.push(next);
    cursor = hasCoords(next) ? { lat: next.lat, lng: next.lng } : cursor;
  }
  return ordered;
}

function windowOrder(tasks: BalancedTask[]): BalancedTask[] {
  return tasks.slice().sort((a, b) => {
    const aKey = a.checkinMin ?? a.checkoutMin ?? 24 * 60;
    const bKey = b.checkinMin ?? b.checkoutMin ?? 24 * 60;
    if (aKey !== bKey) return aKey - bKey;
    const aOut = a.checkoutMin ?? 0;
    const bOut = b.checkoutMin ?? 0;
    if (aOut !== bOut) return aOut - bOut;
    return a.taskId - b.taskId;
  });
}

function twoOpt(
  cleaner: BalancedCleaner,
  order: BalancedTask[],
  ctx: SolveContext,
): { order: BalancedTask[]; eval: CleanerEval } {
  let bestOrder = order.slice();
  let bestEval = simulateOrder(cleaner, bestOrder, ctx);
  if (bestOrder.length < 3) return { order: bestOrder, eval: bestEval };
  let improved = true;
  let guard = 0;
  while (improved && guard < 8) {
    improved = false;
    guard += 1;
    for (let i = 0; i < bestOrder.length - 1; i++) {
      for (let j = i + 1; j < bestOrder.length; j++) {
        const next = bestOrder.slice(0, i).concat(bestOrder.slice(i, j + 1).reverse(), bestOrder.slice(j + 1));
        const trial = simulateOrder(cleaner, next, ctx);
        if (compareEval(trial, bestEval, ctx.rank) < 0) {
          bestOrder = next;
          bestEval = trial;
          improved = true;
        }
      }
    }
  }
  return { order: bestOrder, eval: bestEval };
}

function bestOrder(
  cleaner: BalancedCleaner,
  tasks: BalancedTask[],
  ctx: SolveContext,
): CleanerEval {
  if (tasks.length === 0) {
    return {
      cleanerId: cleaner.cleanerId,
      windowMin: 0,
      checkoutMin: 0,
      checkinMin: 0,
      triadeCount: 0,
      overflowMin: 0,
      travel: 0,
      load: cleaner.fixedWorkMin,
      count: 0,
      rows: [],
    };
  }
  const origin = cleaner.anchor ? { lat: cleaner.anchor.lat, lng: cleaner.anchor.lng } : null;
  const candidates = [windowOrder(tasks), nearestOrder(tasks, origin), tasks.slice()];
  let best: CleanerEval | null = null;
  for (const candidate of candidates) {
    const improved = twoOpt(cleaner, candidate, ctx);
    if (!best || compareEval(improved.eval, best, ctx.rank) < 0) best = improved.eval;
  }
  return best!;
}

function lookupTasks(tasks: BalancedTask[]): Map<number, BalancedTask> {
  return new Map(tasks.map((task) => [task.taskId, task]));
}

function evaluateAll(
  cleaners: BalancedCleaner[],
  buckets: Map<number, number[]>,
  lookup: Map<number, BalancedTask>,
  ctx: SolveContext,
): Map<number, CleanerEval> {
  const evals = new Map<number, CleanerEval>();
  for (const cleaner of cleaners) {
    const ids = buckets.get(cleaner.cleanerId) ?? [];
    evals.set(
      cleaner.cleanerId,
      bestOrder(
        cleaner,
        ids.map((id) => lookup.get(id)!).filter(Boolean),
        ctx,
      ),
    );
  }
  return evals;
}

function scoreOf(
  evals: Map<number, CleanerEval>,
  cleaners: BalancedCleaner[],
  unassigned: number,
  targetOf: (cleanerId: number) => number,
): SolutionScore {
  let windowMin = 0;
  let checkoutMin = 0;
  let checkinMin = 0;
  let triadeCount = 0;
  let overflowMin = 0;
  let travel = 0;
  let workload = 0;
  for (const cleaner of cleaners) {
    const item = evals.get(cleaner.cleanerId);
    if (!item) continue;
    windowMin += item.windowMin;
    checkoutMin += item.checkoutMin;
    checkinMin += item.checkinMin;
    triadeCount += item.triadeCount;
    overflowMin += item.overflowMin;
    travel += item.travel;
    workload += Math.abs(item.load - targetOf(cleaner.cleanerId));
  }
  return { unassigned, windowMin, checkoutMin, checkinMin, triadeCount, overflowMin, travel, workload };
}

function insertTask(
  cleaner: BalancedCleaner,
  currentIds: number[],
  task: BalancedTask,
  lookup: Map<number, BalancedTask>,
  ctx: SolveContext,
): CleanerEval {
  const current = currentIds.map((id) => lookup.get(id)!).filter(Boolean);
  let best: CleanerEval | null = null;
  for (let index = 0; index <= current.length; index++) {
    const trialTasks = current.slice(0, index).concat(task, current.slice(index));
    const trial = bestOrder(cleaner, trialTasks, ctx);
    if (!best || compareEval(trial, best, ctx.rank) < 0) best = trial;
  }
  return best!;
}

function improve(
  cleaners: BalancedCleaner[],
  buckets: Map<number, number[]>,
  lookup: Map<number, BalancedTask>,
  ctx: SolveContext,
  targetOf: (cleanerId: number) => number,
) {
  let evals = evaluateAll(cleaners, buckets, lookup, ctx);
  let score = scoreOf(evals, cleaners, 0, targetOf);
  let improved = true;
  let guard = 0;
  while (improved && guard < 10) {
    improved = false;
    guard += 1;
    for (const source of cleaners) {
      const sourceIds = buckets.get(source.cleanerId)!;
      for (let index = 0; index < sourceIds.length; index++) {
        const taskId = sourceIds[index];
        const task = lookup.get(taskId);
        if (!task) continue;
        for (const dest of cleaners) {
          if (dest.cleanerId === source.cleanerId) continue;
          if (!cleanerCanTake(dest, task, ctx.ignoreTriade)) continue;
          sourceIds.splice(index, 1);
          const destIds = buckets.get(dest.cleanerId)!;
          destIds.push(taskId);
          const nextEvals = new Map(evals);
          nextEvals.set(source.cleanerId, bestOrder(source, sourceIds.map((id) => lookup.get(id)!), ctx));
          nextEvals.set(dest.cleanerId, bestOrder(dest, destIds.map((id) => lookup.get(id)!), ctx));
          const nextScore = scoreOf(nextEvals, cleaners, 0, targetOf);
          if (compareScore(nextScore, score, ctx.rank) < 0) {
            evals = nextEvals;
            score = nextScore;
            improved = true;
            index -= 1;
            break;
          }
          destIds.pop();
          sourceIds.splice(index, 0, taskId);
        }
      }
    }
    if (improved) continue;
    for (const left of cleaners) {
      const leftIds = buckets.get(left.cleanerId)!;
      for (const right of cleaners) {
        if (right.cleanerId <= left.cleanerId) continue;
        const rightIds = buckets.get(right.cleanerId)!;
        for (let i = 0; i < leftIds.length; i++) {
          for (let j = 0; j < rightIds.length; j++) {
            const leftTask = lookup.get(leftIds[i]);
            const rightTask = lookup.get(rightIds[j]);
            if (!leftTask || !rightTask) continue;
            if (!cleanerCanTake(left, rightTask, ctx.ignoreTriade) || !cleanerCanTake(right, leftTask, ctx.ignoreTriade)) continue;
            leftIds[i] = rightTask.taskId;
            rightIds[j] = leftTask.taskId;
            const nextEvals = new Map(evals);
            nextEvals.set(left.cleanerId, bestOrder(left, leftIds.map((id) => lookup.get(id)!), ctx));
            nextEvals.set(right.cleanerId, bestOrder(right, rightIds.map((id) => lookup.get(id)!), ctx));
            const nextScore = scoreOf(nextEvals, cleaners, 0, targetOf);
            if (compareScore(nextScore, score, ctx.rank) < 0) {
              evals = nextEvals;
              score = nextScore;
              improved = true;
            } else {
              leftIds[i] = leftTask.taskId;
              rightIds[j] = rightTask.taskId;
            }
          }
        }
      }
    }
  }
}

export function assignBalancedDay(input: BalancedInput): BalancedResult {
  const ignoreTriade = input.ignoreTriade === true;
  const ctx: SolveContext = {
    travelMax: travelMaxOf(input.settings),
    ignoreTriade,
    rank: rankableConstraintOrder(input.settings.constraintOrder),
  };
  const tasks = input.tasks.slice().sort(compareTasks);
  const cleaners = input.cleaners.slice().sort((a, b) => a.cleanerId - b.cleanerId);
  const empty = (blocked?: BalancedBlocked): BalancedResult => ({
    assignments: [],
    unassigned: tasks.map((task) => ({ taskId: task.taskId, reason: blocked?.code ?? "NO_CLEANERS" })),
    fifthTaskCleaners: 0,
    blocked,
    windowViolationMin: 0,
    triadeViolations: 0,
    travelOverflowMin: 0,
    totalTravelMin: 0,
  });

  if (cleaners.length === 0) {
    return empty({
      code: "NO_CLEANERS",
      message: "Assegnazione non avviata: nessun cleaner selezionato.",
      shortages: [],
    });
  }

  if (!ignoreTriade) {
    const shortages = triadeShortages(tasks, cleaners);
    if (shortages.length > 0) {
      return empty({
        code: "TRIADE_INSUFFICIENT",
        message: shortageMessage(shortages),
        shortages,
      });
    }
  }

  const lookup = lookupTasks(tasks);
  const buckets = new Map<number, number[]>(cleaners.map((cleaner) => [cleaner.cleanerId, []]));
  const sharedTarget = averageCleaning(input);
  const targetOf = (cleanerId: number) => {
    const cleaner = cleaners.find((item) => item.cleanerId === cleanerId);
    return cleaner ? targetMinutes(cleaner, sharedTarget) : sharedTarget;
  };

  for (const task of tasks) {
    let bestCleaner: BalancedCleaner | null = null;
    let bestEval: CleanerEval | null = null;
    let bestScore: SolutionScore | null = null;
    const currentEvals = evaluateAll(cleaners, buckets, lookup, ctx);
    for (const cleaner of cleaners) {
      if (!cleanerCanTake(cleaner, task, ignoreTriade)) continue;
      const currentIds = buckets.get(cleaner.cleanerId)!;
      const trial = insertTask(cleaner, currentIds, task, lookup, ctx);
      const nextEvals = new Map(currentEvals);
      nextEvals.set(cleaner.cleanerId, trial);
      const nextScore = scoreOf(nextEvals, cleaners, 0, targetOf);
      if (!bestScore || compareScore(nextScore, bestScore, ctx.rank) < 0 || (compareScore(nextScore, bestScore, ctx.rank) === 0 && bestEval && compareEval(trial, bestEval, ctx.rank) < 0)) {
        bestScore = nextScore;
        bestEval = trial;
        bestCleaner = cleaner;
      }
    }
    if (!bestCleaner && ignoreTriade) {
      for (const cleaner of cleaners) {
        const currentIds = buckets.get(cleaner.cleanerId)!;
        const trial = insertTask(cleaner, currentIds, task, lookup, ctx);
        const nextEvals = new Map(currentEvals);
        nextEvals.set(cleaner.cleanerId, trial);
        const nextScore = scoreOf(nextEvals, cleaners, 0, targetOf);
        if (!bestScore || compareScore(nextScore, bestScore, ctx.rank) < 0) {
          bestScore = nextScore;
          bestEval = trial;
          bestCleaner = cleaner;
        }
      }
    }
    if (!bestCleaner) {
      // Non dovrebbe succedere dopo il controllo triade: assegna comunque al primo cleaner.
      bestCleaner = cleaners[0];
    }
    buckets.get(bestCleaner.cleanerId)!.push(task.taskId);
  }

  improve(cleaners, buckets, lookup, ctx, targetOf);

  const assignments: BalancedAssignmentRow[] = [];
  let fifthTaskCleaners = 0;
  let windowViolationMin = 0;
  let triadeViolations = 0;
  let travelOverflowMin = 0;
  let totalTravelMin = 0;
  for (const cleaner of cleaners) {
    const ids = buckets.get(cleaner.cleanerId)!;
    const evaluated = bestOrder(cleaner, ids.map((id) => lookup.get(id)!), ctx);
    if (cleaner.fixedCount + ids.length > 4) fifthTaskCleaners += 1;
    assignments.push(...evaluated.rows);
    windowViolationMin += evaluated.windowMin;
    triadeViolations += evaluated.triadeCount;
    travelOverflowMin += evaluated.overflowMin;
    totalTravelMin += evaluated.travel;
  }

  return {
    assignments,
    unassigned: [],
    fifthTaskCleaners,
    windowViolationMin,
    triadeViolations,
    travelOverflowMin,
    totalTravelMin,
  };
}
