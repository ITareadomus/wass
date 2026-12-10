import {
  constraintOrderOf,
  formatoreTriadeViolated,
  type ConstraintMode,
  type HkConstraintRankId,
  type HkConstraintSettings,
} from "./hk-constraint-settings";

/** Posti normali per cleaner. Un quinto si apre solo se con 4 i task non entrano. */
export const BALANCED_BASE_TASKS = 4;
export const BALANCED_EXTRA_TASKS = 5;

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

export interface BalancedPriorityWindow {
  startMin: number;
  endMin: number | null;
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
  priorityWindows: Record<BalancedPriority, BalancedPriorityWindow> | null;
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

export interface BalancedResult {
  assignments: BalancedAssignmentRow[];
  unassigned: BalancedUnassigned[];
  /** Cleaner che hanno ricevuto il quinto task. */
  fifthTaskCleaners: number;
}

interface CleanerEval {
  cleanerId: number;
  /** Costo obbligatorio, nello stesso ordine di constraintOrder. */
  hard: number[];
  /** Costo preferibile, nello stesso ordine di constraintOrder. */
  soft: number[];
  travel: number;
  load: number;
  count: number;
  rows: BalancedAssignmentRow[];
}

interface SolutionScore {
  fifths: number;
  hard: number[];
  soft: number[];
  travel: number;
}

function travelMinutes(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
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

function blankCosts(settings: HkConstraintSettings): { hard: number[]; soft: number[] } {
  const length = constraintOrderOf(settings.constraintOrder).length;
  return { hard: Array(length).fill(0), soft: Array(length).fill(0) };
}

function addRankCost(
  hard: number[],
  soft: number[],
  order: readonly HkConstraintRankId[],
  id: HkConstraintRankId,
  mode: ConstraintMode,
  amount: number,
) {
  if (mode === "off" || !(amount > 0)) return;
  const index = order.indexOf(id);
  if (index < 0) return;
  if (mode === "hard") hard[index] += amount;
  else soft[index] += amount;
}

function compareLists(a: number[], b: number[]): number {
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index++) {
    const delta = (a[index] ?? 0) - (b[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function capsByCleaner(cleaners: BalancedCleaner[], taskCount: number, mode: ConstraintMode): Map<number, number> {
  const caps = new Map<number, number>();
  if (mode === "off") {
    for (const cleaner of cleaners) caps.set(cleaner.cleanerId, taskCount);
    return caps;
  }
  const roomAt = (limit: number) =>
    cleaners.reduce((sum, cleaner) => sum + Math.max(0, limit - cleaner.fixedCount), 0);
  const limit = taskCount <= roomAt(BALANCED_BASE_TASKS) ? BALANCED_BASE_TASKS : BALANCED_EXTRA_TASKS;
  for (const cleaner of cleaners) caps.set(cleaner.cleanerId, Math.max(0, limit - cleaner.fixedCount));
  return caps;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = items.slice(0, i).concat(items.slice(i + 1));
    for (const tail of permutations(rest)) out.push([items[i], ...tail]);
  }
  return out;
}

function nearestOrder(tasks: BalancedTask[], origin: { lat: number; lng: number } | null): BalancedTask[] {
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
    cursor = next;
  }
  return ordered;
}

function orderCandidates(tasks: BalancedTask[], anchor: BalancedCleaner["anchor"]): BalancedTask[][] {
  if (tasks.length <= BALANCED_EXTRA_TASKS) return permutations(tasks);
  const byWindow = tasks.slice().sort((a, b) => {
    const aKey = a.checkinMin ?? a.checkoutMin ?? 24 * 60;
    const bKey = b.checkinMin ?? b.checkoutMin ?? 24 * 60;
    if (aKey !== bKey) return aKey - bKey;
    return a.taskId - b.taskId;
  });
  const origin = anchor ? { lat: anchor.lat, lng: anchor.lng } : null;
  return [byWindow, nearestOrder(tasks, origin)];
}

function pairViolations(
  cleaner: BalancedCleaner,
  task: BalancedTask,
  input: BalancedInput,
  order: readonly HkConstraintRankId[],
): { hard: number[]; soft: number[]; codes: string[] } {
  const settings = input.settings;
  const cost = blankCosts(settings);
  const codes: string[] = [];
  const cleanerLevel = cleaner.triadeWeight;
  const taskLevel = task.triadeWeight;
  const formatore = String(cleaner.role || "").toLowerCase().includes("formatore");
  if (formatore && settings.formatoreTriade !== "off" && formatoreTriadeViolated(settings, taskLevel)) {
    addRankCost(cost.hard, cost.soft, order, "formatoreTriade", settings.formatoreTriade, 1);
    codes.push("FORMATORE_TRIADE");
  }
  const violated = !formatore && cleanerLevel < taskLevel;
  if (violated && settings.triadeCeiling !== "off") {
    addRankCost(
      cost.hard,
      cost.soft,
      order,
      "triadeCeiling",
      settings.triadeCeiling,
      Math.max(1, taskLevel - cleanerLevel),
    );
    codes.push("TRIADE_CEILING");
  }
  return { ...cost, codes };
}

/** Tetto triade obbligatorio: un cleaner di livello più basso non riceve il task. */
function triadeCeilingBlocks(cleaner: BalancedCleaner, task: BalancedTask, input: BalancedInput): boolean {
  if (input.settings.triadeCeiling !== "hard") return false;
  const formatore = String(cleaner.role || "").toLowerCase().includes("formatore");
  if (formatore) return false;
  return cleaner.triadeWeight < task.triadeWeight;
}

function routeShapeViolations(
  legs: number[],
  settings: HkConstraintSettings,
  order: readonly HkConstraintRankId[],
): { hard: number[]; soft: number[]; codes: string[] } {
  const cost = blankCosts(settings);
  const codes: string[] = [];
  if (settings.travel !== "off") {
    const overflow = legs.reduce((sum, leg) => sum + Math.max(0, leg - settings.travelHardMaxMin), 0);
    if (overflow > 0) {
      addRankCost(cost.hard, cost.soft, order, "travel", settings.travel, overflow);
      codes.push("TRAVEL_MAX");
    }
  }
  return { ...cost, codes };
}

function addLists(target: number[], extra: number[]) {
  for (let index = 0; index < extra.length; index++) target[index] = (target[index] ?? 0) + (extra[index] ?? 0);
}

/** Il check-in vince sul checkout solo se è più forte, o se è alla pari e sta più in alto nella lista. */
function checkinBeatsCheckout(settings: HkConstraintSettings): boolean {
  if (settings.checkin === "off") return false;
  if (settings.checkout === "off") return true;
  const checkinHard = settings.checkin === "hard";
  const checkoutHard = settings.checkout === "hard";
  if (checkinHard !== checkoutHard) return checkinHard;
  const order = constraintOrderOf(settings.constraintOrder);
  return order.indexOf("checkin") < order.indexOf("checkout");
}

function simulateOrder(
  cleaner: BalancedCleaner,
  order: BalancedTask[],
  input: BalancedInput,
): CleanerEval {
  const settings = input.settings;
  const rank = constraintOrderOf(settings.constraintOrder);
  const rows: BalancedAssignmentRow[] = [];
  const costs = blankCosts(settings);
  let travelSum = 0;
  let cleaning = 0;
  let cursor = cleaner.anchor?.endMin ?? cleaner.startMin;
  let prev: { lat: number; lng: number } | null = cleaner.anchor ? { lat: cleaner.anchor.lat, lng: cleaner.anchor.lng } : null;
  const legs: number[] = [];
  const checkinFirst = checkinBeatsCheckout(settings);
  const fixedBlocks = [...(cleaner.fixedBlocks ?? [])].sort((a, b) => a.startMin - b.startMin);

  for (const task of order) {
    const pair = pairViolations(cleaner, task, input, rank);
    addLists(costs.hard, pair.hard);
    addLists(costs.soft, pair.soft);
    let travel = prev ? travelMinutes(prev, task) : 0;
    let from: { lat: number; lng: number } | null = prev;
    const place = (fromPoint: { lat: number; lng: number } | null, afterMin: number) => {
      const leg = fromPoint ? travelMinutes(fromPoint, task) : 0;
      const arrival = afterMin + leg;
      let start = arrival;
      if (settings.checkout !== "off" && task.checkoutMin != null && arrival < task.checkoutMin) {
        const waited = task.checkoutMin;
        const missesIfWait = task.checkinMin != null && waited + task.cleaningMin > task.checkinMin;
        if (!(missesIfWait && checkinFirst)) start = waited;
      }
      return { leg, start, end: start + task.cleaningMin };
    };
    let placed = place(from, cursor);
    for (let guard = 0; guard < fixedBlocks.length + 1; guard += 1) {
      const hit = fixedBlocks.find((block) => placed.start < block.endMin && placed.end > block.startMin);
      if (!hit) break;
      from = hit;
      placed = place(hit, hit.endMin);
    }
    travel = placed.leg;
    const start = placed.start;
    const end = placed.end;
    const arrival = cursor + (prev ? travelMinutes(prev, task) : 0);
    let checkoutEarly = 0;
    if (settings.checkout !== "off" && task.checkoutMin != null && arrival < task.checkoutMin && start < task.checkoutMin) {
      checkoutEarly = task.checkoutMin - arrival;
    }
    legs.push(travel);
    travelSum += travel;
    cleaning += task.cleaningMin;
    const codes = pair.codes.slice();
    if (checkoutEarly > 0) {
      addRankCost(costs.hard, costs.soft, rank, "checkout", settings.checkout, checkoutEarly);
      codes.push("CHECKOUT");
    }
    const late = task.checkinMin != null && end > task.checkinMin ? end - task.checkinMin : 0;
    if (late > 0 && settings.checkin !== "off") {
      addRankCost(costs.hard, costs.soft, rank, "checkin", settings.checkin, late);
      codes.push("CHECKIN");
    }

    rows.push({
      taskId: task.taskId,
      cleanerId: cleaner.cleanerId,
      sequence: rows.length + 1,
      startMin: start,
      endMin: end,
      travelMin: travel,
      priority: task.priority,
      violations: codes,
    });
    cursor = end;
    prev = task;
  }

  const shape = routeShapeViolations(legs, settings, rank);
  addLists(costs.hard, shape.hard);
  addLists(costs.soft, shape.soft);
  if (shape.codes.length > 0 && rows.length > 0) {
    rows[0] = { ...rows[0], violations: [...rows[0].violations, ...shape.codes] };
  }

  const load = cleaner.fixedWorkMin + cleaning;
  return {
    cleanerId: cleaner.cleanerId,
    hard: costs.hard,
    soft: costs.soft,
    travel: travelSum,
    load,
    count: order.length,
    rows,
  };
}

function averageCleaning(input: BalancedInput): number {
  if (input.cleaners.length === 0) return 0;
  const fixed = input.cleaners.reduce((sum, cleaner) => sum + cleaner.fixedWorkMin, 0);
  const fresh = input.tasks.reduce((sum, task) => sum + task.cleaningMin, 0);
  return (fixed + fresh) / input.cleaners.length;
}

function bestOrder(cleaner: BalancedCleaner, tasks: BalancedTask[], input: BalancedInput): CleanerEval {
  if (tasks.length === 0) {
    const costs = blankCosts(input.settings);
    return {
      cleanerId: cleaner.cleanerId,
      hard: costs.hard,
      soft: costs.soft,
      travel: 0,
      load: cleaner.fixedWorkMin,
      count: 0,
      rows: [],
    };
  }
  let best: CleanerEval | null = null;
  for (const order of orderCandidates(tasks, cleaner.anchor)) {
    const trial = simulateOrder(cleaner, order, input);
    if (!best || compareEval(trial, best) < 0) best = trial;
  }
  return best!;
}

function compareEval(a: CleanerEval, b: CleanerEval): number {
  const hard = compareLists(a.hard, b.hard);
  if (hard !== 0) return hard;
  const soft = compareLists(a.soft, b.soft);
  if (soft !== 0) return soft;
  return a.travel - b.travel;
}

function betterScore(a: SolutionScore, b: SolutionScore): boolean {
  if (a.fifths !== b.fifths) return a.fifths < b.fifths;
  const hard = compareLists(a.hard, b.hard);
  if (hard !== 0) return hard < 0;
  const soft = compareLists(a.soft, b.soft);
  if (soft !== 0) return soft < 0;
  return a.travel < b.travel;
}

function withWorkload(item: CleanerEval, settings: HkConstraintSettings, target: number): { hard: number[]; soft: number[] } {
  const hard = item.hard.slice();
  const soft = item.soft.slice();
  const index = constraintOrderOf(settings.constraintOrder).indexOf("workloadBalance");
  if (index < 0 || settings.workloadBalance === "off") return { hard, soft };
  const gap = hourGap(item.load, target);
  if (settings.workloadBalance === "hard") hard[index] += gap.over;
  else soft[index] += gap.over * 10_000 + gap.under;
  return { hard, soft };
}

function scoreOf(
  evals: CleanerEval[],
  settings: HkConstraintSettings,
  travelMatters: boolean,
  targetOf: (cleanerId: number) => number,
): SolutionScore {
  let fifths = 0;
  let travel = 0;
  const hard: number[] = [];
  const soft: number[] = [];
  for (const item of evals) {
    const costs = withWorkload(item, settings, targetOf(item.cleanerId));
    addLists(hard, costs.hard);
    addLists(soft, costs.soft);
    travel += travelMatters ? item.travel : 0;
    if (item.count > BALANCED_BASE_TASKS) fifths += 1;
  }
  return { fifths, hard, soft, travel };
}

function targetMinutes(cleaner: BalancedCleaner, shared: number): number {
  return cleaner.targetMin != null && cleaner.targetMin > 0 ? cleaner.targetMin : shared;
}

/** Minuti oltre il target e minuti ancora sotto. Oltre conta prima: 9h su un target di 5h non è “più vicino” di 0h. */
function hourGap(load: number, target: number): { over: number; under: number } {
  return {
    over: Math.max(0, load - target),
    under: Math.max(0, target - load),
  };
}

function taskById(tasks: BalancedTask[]): Map<number, BalancedTask> {
  return new Map(tasks.map((task) => [task.taskId, task]));
}

function dueMinute(task: BalancedTask): number {
  return task.checkinMin ?? 24 * 60;
}

/** Ogni livello triade anticipa il task di un'ora e mezza quando il vincolo è preferibile. */
const HIGH_LEVEL_SOFT_MINUTES = 90;

function levelBeforeCheckin(settings: HkConstraintSettings): boolean {
  if (settings.highLevelFirst === "off") return false;
  if (settings.checkin === "off") return true;
  const levelHard = settings.highLevelFirst === "hard";
  const checkinHard = settings.checkin === "hard";
  if (levelHard !== checkinHard) return levelHard;
  const order = constraintOrderOf(settings.constraintOrder);
  return order.indexOf("highLevelFirst") < order.indexOf("checkin");
}

function compareAssignmentOrder(a: BalancedTask, b: BalancedTask, settings: HkConstraintSettings): number {
  const mode = settings.highLevelFirst;
  if (levelBeforeCheckin(settings) && mode === "hard" && a.triadeWeight !== b.triadeWeight) {
    return b.triadeWeight - a.triadeWeight;
  }
  if (levelBeforeCheckin(settings) && mode === "soft") {
    const aKey = dueMinute(a) - a.triadeWeight * HIGH_LEVEL_SOFT_MINUTES;
    const bKey = dueMinute(b) - b.triadeWeight * HIGH_LEVEL_SOFT_MINUTES;
    if (aKey !== bKey) return aKey - bKey;
  }
  const aDue = dueMinute(a);
  const bDue = dueMinute(b);
  if (aDue !== bDue) return aDue - bDue;
  if (b.cleaningMin !== a.cleaningMin) return b.cleaningMin - a.cleaningMin;
  return a.taskId - b.taskId;
}

export function assignBalancedDay(input: BalancedInput): BalancedResult {
  const tasks = input.tasks.slice().sort((a, b) => compareAssignmentOrder(a, b, input.settings));
  const cleaners = input.cleaners.slice().sort((a, b) => a.cleanerId - b.cleanerId);
  if (cleaners.length === 0) {
    return {
      assignments: [],
      unassigned: tasks.map((task) => ({ taskId: task.taskId, reason: "NO_CLEANERS" })),
      fifthTaskCleaners: 0,
    };
  }

  const caps = capsByCleaner(cleaners, tasks.length, "hard");
  const buckets = new Map<number, number[]>(cleaners.map((cleaner) => [cleaner.cleanerId, []]));
  const lookup = taskById(tasks);
  const unassigned: BalancedUnassigned[] = [];
  const sharedTarget = averageCleaning(input);
  const targetOf = (cleanerId: number) => {
    const cleaner = cleaners.find((item) => item.cleanerId === cleanerId);
    return cleaner ? targetMinutes(cleaner, sharedTarget) : sharedTarget;
  };

  const rankOrder = constraintOrderOf(input.settings.constraintOrder);
  const triadeIndex = rankOrder.indexOf("triadeCeiling");
  for (const task of tasks) {
    let bestCleaner: BalancedCleaner | null = null;
    let bestRank: number[] | null = null;
    let bestBreaksTriade = false;
    let sawRoom = false;
    let sawLegal = false;
    for (const cleaner of cleaners) {
      const current = buckets.get(cleaner.cleanerId)!;
      const cap = caps.get(cleaner.cleanerId) ?? 0;
      if (current.length >= cap) continue;
      sawRoom = true;
      const breaksTriade = input.settings.triadeCeiling === "hard" && triadeCeilingBlocks(cleaner, task, input);
      if (!breaksTriade) sawLegal = true;
      const trialTasks = current.map((id) => lookup.get(id)!).concat(task);
      const trial = bestOrder(cleaner, trialTasks, input);
      const currentEval = bestOrder(cleaner, current.map((id) => lookup.get(id)!), input);
      const trialCosts = withWorkload(trial, input.settings, targetOf(cleaner.cleanerId));
      const hardDelta = trialCosts.hard.map((value, index) => value - (currentEval.hard[index] ?? 0));
      const softDelta = trialCosts.soft.map((value, index) => value - (currentEval.soft[index] ?? 0));
      const rank = [
        cleaner.fixedCount + trial.count > BALANCED_BASE_TASKS ? 1 : 0,
        ...hardDelta,
        ...softDelta,
        input.settings.travel === "off" ? 0 : trial.travel,
        cleaner.cleanerId,
      ];
      if (!bestRank || compareRank(rank, bestRank) < 0) {
        bestRank = rank;
        bestCleaner = cleaner;
        bestBreaksTriade = breaksTriade;
      }
    }
    if (!bestCleaner || (bestBreaksTriade && !sawLegal)) {
      unassigned.push({
        taskId: task.taskId,
        reason: sawRoom && triadeIndex >= 0 && !sawLegal ? "TRIADE_CEILING" : "CAPACITY",
      });
      continue;
    }
    buckets.get(bestCleaner.cleanerId)!.push(task.taskId);
  }

  improve(cleaners, buckets, lookup, input, caps, targetOf);

  const assignments: BalancedAssignmentRow[] = [];
  let fifthTaskCleaners = 0;
  for (const cleaner of cleaners) {
    const ids = buckets.get(cleaner.cleanerId)!;
    const evaluated = bestOrder(cleaner, ids.map((id) => lookup.get(id)!), input);
    if (cleaner.fixedCount + ids.length > BALANCED_BASE_TASKS) fifthTaskCleaners += 1;
    assignments.push(...evaluated.rows);
  }

  return { assignments, unassigned, fifthTaskCleaners };
}

function compareRank(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function improve(
  cleaners: BalancedCleaner[],
  buckets: Map<number, number[]>,
  lookup: Map<number, BalancedTask>,
  input: BalancedInput,
  caps: Map<number, number>,
  targetOf: (cleanerId: number) => number,
) {
  const travelMatters = input.settings.travel !== "off";
  const workload = input.settings.workloadBalance;
  const evals = new Map<number, CleanerEval>();
  const refresh = (cleaner: BalancedCleaner) => {
    const ids = buckets.get(cleaner.cleanerId)!;
    evals.set(cleaner.cleanerId, bestOrder(cleaner, ids.map((id) => lookup.get(id)!), input));
  };
  for (const cleaner of cleaners) refresh(cleaner);

  const currentScore = () =>
    scoreOf(
      cleaners.map((cleaner) => evals.get(cleaner.cleanerId)!),
      input.settings,
      travelMatters,
      targetOf,
    );

  let score = currentScore();
  let guard = 0;
  let improved = true;
  while (improved && guard < 12) {
    improved = false;
    guard += 1;
    for (const source of cleaners) {
      const sourceIds = buckets.get(source.cleanerId)!;
      for (let index = 0; index < sourceIds.length; index++) {
        const taskId = sourceIds[index];
        for (const dest of cleaners) {
          if (dest.cleanerId === source.cleanerId) continue;
          const destIds = buckets.get(dest.cleanerId)!;
          if (destIds.length >= (caps.get(dest.cleanerId) ?? 0)) continue;
          sourceIds.splice(index, 1);
          destIds.push(taskId);
          const nextSource = bestOrder(source, sourceIds.map((id) => lookup.get(id)!), input);
          const nextDest = bestOrder(dest, destIds.map((id) => lookup.get(id)!), input);
          const previousSource = evals.get(source.cleanerId)!;
          const previousDest = evals.get(dest.cleanerId)!;
          evals.set(source.cleanerId, nextSource);
          evals.set(dest.cleanerId, nextDest);
          const nextScore = currentScore();
          if (betterScore(nextScore, score)) {
            score = nextScore;
            improved = true;
            index -= 1;
            break;
          }
          destIds.pop();
          sourceIds.splice(index, 0, taskId);
          evals.set(source.cleanerId, previousSource);
          evals.set(dest.cleanerId, previousDest);
        }
      }
    }
    if (!improved && workload !== "off") {
      const swapped = swapOvertime(cleaners, buckets, lookup, input, evals, targetOf, currentScore);
      if (swapped) {
        score = swapped;
        improved = true;
      }
    }
  }
}

/** Scambia un task lungo di chi è sopra il target con uno più corto di chi è sotto, quando i posti sono già pieni. */
function swapOvertime(
  cleaners: BalancedCleaner[],
  buckets: Map<number, number[]>,
  lookup: Map<number, BalancedTask>,
  input: BalancedInput,
  evals: Map<number, CleanerEval>,
  targetOf: (cleanerId: number) => number,
  rescore: () => SolutionScore,
): SolutionScore | null {
  const baseline = rescore();
  let best: {
    sourceId: number;
    destId: number;
    sourceIndex: number;
    destIndex: number;
    sourceEval: CleanerEval;
    destEval: CleanerEval;
    score: SolutionScore;
  } | null = null;

  for (const source of cleaners) {
    const sourceEval = evals.get(source.cleanerId)!;
    if (hourGap(sourceEval.load, targetOf(source.cleanerId)).over < 30) continue;
    const sourceIds = buckets.get(source.cleanerId)!;
    for (const dest of cleaners) {
      if (dest.cleanerId === source.cleanerId) continue;
      const destEval = evals.get(dest.cleanerId)!;
      if (destEval.load >= sourceEval.load) continue;
      const destIds = buckets.get(dest.cleanerId)!;
      for (let i = 0; i < sourceIds.length; i++) {
        const sourceTask = lookup.get(sourceIds[i]);
        if (!sourceTask) continue;
        for (let j = 0; j < destIds.length; j++) {
          const destTask = lookup.get(destIds[j]);
          if (!destTask || sourceTask.cleaningMin <= destTask.cleaningMin) continue;
          const outgoing = sourceIds[i];
          const incoming = destIds[j];
          sourceIds[i] = incoming;
          destIds[j] = outgoing;
          const nextSource = bestOrder(source, sourceIds.map((id) => lookup.get(id)!), input);
          const nextDest = bestOrder(dest, destIds.map((id) => lookup.get(id)!), input);
          evals.set(source.cleanerId, nextSource);
          evals.set(dest.cleanerId, nextDest);
          const nextScore = rescore();
          if (betterScore(nextScore, best?.score ?? baseline)) {
            best = {
              sourceId: source.cleanerId,
              destId: dest.cleanerId,
              sourceIndex: i,
              destIndex: j,
              sourceEval: nextSource,
              destEval: nextDest,
              score: nextScore,
            };
          }
          sourceIds[i] = outgoing;
          destIds[j] = incoming;
          evals.set(source.cleanerId, sourceEval);
          evals.set(dest.cleanerId, destEval);
        }
      }
    }
  }

  if (!best) return null;
  const sourceIds = buckets.get(best.sourceId)!;
  const destIds = buckets.get(best.destId)!;
  const outgoing = sourceIds[best.sourceIndex];
  sourceIds[best.sourceIndex] = destIds[best.destIndex];
  destIds[best.destIndex] = outgoing;
  evals.set(best.sourceId, best.sourceEval);
  evals.set(best.destId, best.destEval);
  return best.score;
}
