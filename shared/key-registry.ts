import { resolveStructureAccessKeyKind, type StructureAccessBundle } from "./structure-access-keys";

export type KeyRegistryCleanerInput = {
  id: number;
  name: string;
  lastname: string;
  matricola?: string | null;
};

export type KeyRegistryTaskInput = {
  taskId: number;
  logisticCode: string;
  cleanerId: number;
  sequence: number;
  startTime: string | null;
  address: string | null;
  aptCode: string | null;
  customerName?: string | null;
  customerId?: number | null;
  interventionType?: string | null;
  keyBundles?: StructureAccessBundle[];
  operationId?: number | null;
  confirmedOperation?: boolean;
  /** true = cleaner primario della collaborazione, false = collaboratore, null = task singola. */
  isPrimary: boolean | null;
};

export type KeyRegistryApartment = {
  taskId: number;
  logisticCode: string;
  aptCode: string | null;
  customerName: string | null;
  customerId: number | null;
  /** Cliente in eccezione: la chiave si vede, gli stati non si usano. */
  keyStatesLocked: boolean;
  interventionType: string | null;
  keyBundles: StructureAccessBundle[];
  sequence: number;
  startTime: string | null;
  /** Chiave classica: è la vista «solo chiavi fisiche». */
  physicalKey: boolean;
  /** Chiave preparata in magazzino, non ancora consegnata. */
  prepared: boolean;
  delivered: boolean;
  returned: boolean;
  lost: boolean;
  /** Chiave dell'autista presa per questa task. */
  driverKey: boolean;
  /** Chiave Big presa per questa task. Non cambia lo stato di consegna. */
  bigKey: boolean;
  /** Borsone pronto. Resta segnato per ogni stato della chiave. */
  bagReady: boolean;
  /** Nota interna di questa chiave, visibile a chi usa il registro. */
  internalNote: string | null;
  priorAlerts: KeyPriorAlert[];
};

export type KeyPriorAlert = {
  kind: "lost" | "unreturned";
  workDate: string;
  logisticCode: string;
  cleanerName: string;
  matricola: string | null;
  aptCode: string | null;
  customerName: string | null;
};

export function priorAlertTone(alerts: KeyPriorAlert[] | null | undefined): "lost" | "unreturned" | null {
  if (!alerts?.length) return null;
  if (alerts.some((alert) => alert.kind === "lost")) return "lost";
  return "unreturned";
}

export type KeyHandoverStatus = "warehouse" | "prepared" | "with_cleaner" | "returned";

/** Grigio = in magazzino, azzurro = preparata, ambra = consegnata, verde = restituita. */
export function keyHandoverStatus(flags: {
  prepared?: boolean;
  delivered: boolean;
  returned?: boolean;
  lost?: boolean;
}): KeyHandoverStatus {
  if (flags.returned) return "returned";
  if (flags.delivered) return "with_cleaner";
  if (flags.prepared) return "prepared";
  return "warehouse";
}

export function nextKeyHandoverStatus(status: KeyHandoverStatus): KeyHandoverStatus {
  if (status === "warehouse") return "prepared";
  if (status === "prepared") return "with_cleaner";
  if (status === "with_cleaner") return "returned";
  return "warehouse";
}

/** Il check del borsone resta sul codice ADAM per ogni stato della chiave. Scompare solo se è smarrita. */
export function bagCheckApplies(flags: {
  physicalKey?: boolean;
  keyStatesLocked?: boolean;
  lost?: boolean;
  prepared?: boolean;
  delivered?: boolean;
  returned?: boolean;
}): boolean {
  return !flags.lost;
}

/** Pronti: borsone segnato. Mancano: il check è ancora da fare. */
export function bagCheckTotals(
  apartments: Array<Parameters<typeof bagCheckApplies>[0] & { bagReady?: boolean }>
): { ready: number; missing: number } {
  let ready = 0;
  let missing = 0;
  for (const apartment of apartments) {
    if (apartment.bagReady) ready += 1;
    else if (bagCheckApplies(apartment)) missing += 1;
  }
  return { ready, missing };
}

export type KeyRegistryCleaner = {
  cleanerId: number;
  name: string;
  lastname: string;
  matricola: string | null;
  apartments: KeyRegistryApartment[];
};

/** Data di calendario a Roma, nel formato YYYY-MM-DD. */
export function keyRegistryExceptionClientIds(settings: unknown): Set<number> {
  const raw =
    settings && typeof settings === "object"
      ? (settings as { key_registry_exceptions?: unknown }).key_registry_exceptions
      : [];
  const ids = new Set<number>();
  if (!Array.isArray(raw)) return ids;
  for (const value of raw) {
    const id = Number(value);
    if (Number.isInteger(id) && id > 0) ids.add(id);
  }
  return ids;
}

export function calendarDateInRome(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Le chiavi non restituite compaiono anche nella giornata stessa, non solo nei giorni passati. */
export function isLostKeyVisible(workDate: string, today: string): boolean {
  return workDate <= today;
}

/** Le chiavi smarrite compaiono anche se sono state segnate oggi. */
export function isLostKeyListed(workDate: string, today: string): boolean {
  return workDate <= today;
}

export function daysSinceWorkDate(workDate: string, today: string): number {
  const [year, month, day] = workDate.split("-").map(Number);
  const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
  const start = Date.UTC(year, month - 1, day);
  const end = Date.UTC(todayYear, todayMonth - 1, todayDay);
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

/** Un appartamento conta come una sola chiave classica, anche con più mazzi classici. */
export function hasClassicKey(bundles: StructureAccessBundle[] | null | undefined): boolean {
  return (bundles ?? []).some((bundle) => resolveStructureAccessKeyKind(bundle) === "classico");
}

/** Simbolo nel registro: la classica vince; senza classica, Smart e KBox insieme usano la KBox. */
export type RegistryKeyIcon = "classico" | "smart" | "kbox" | "smart-kbox" | "unknown" | "none";

export function registryKeyIcon(bundles: StructureAccessBundle[] | null | undefined): RegistryKeyIcon {
  const list = bundles ?? [];
  if (list.length === 0) return "none";
  let hasClassic = false;
  let hasSmart = false;
  let hasKbox = false;
  for (const bundle of list) {
    if (bundle.keysType == null) continue;
    const kind = resolveStructureAccessKeyKind(bundle);
    if (kind === "classico") hasClassic = true;
    else if (kind === "smart") hasSmart = true;
    else if (kind === "kbox") hasKbox = true;
  }
  if (hasClassic) return "classico";
  if (hasSmart && hasKbox) return "smart-kbox";
  if (hasKbox) return "kbox";
  if (hasSmart) return "smart";
  return "unknown";
}

export function logisticCodeKeys(code: string): string[] {
  const trimmed = String(code ?? "").trim();
  if (!trimmed || trimmed === "0") return [];
  const keys = [trimmed];
  if (/^\d+$/.test(trimmed)) {
    const canonical = String(Number(trimmed));
    if (canonical !== trimmed && canonical !== "0") keys.push(canonical);
  }
  return keys;
}

export function logisticCodesOverlap(left: string, right: string): boolean {
  const keys = new Set(logisticCodeKeys(left));
  return logisticCodeKeys(right).some((key) => keys.has(key));
}

export type KeyHandoverIdentity = {
  workDate: string;
  taskId: number;
  logisticCode: string;
};

/** Presenza della chiave nella timeline di una giornata. Null se la giornata non si può leggere. */
export type KeyDayPresence = {
  taskIds: Set<number>;
  codes: Set<string>;
};

/**
 * Righe "non restituita" da chiudere.
 * La chiave è già tornata in un giorno successivo, oppure il task è uscito dalla giornata
 * e al suo posto c'è un altro task dello stesso appartamento.
 */
export function staleUnreturnedHandovers(
  outstanding: KeyHandoverIdentity[],
  returned: KeyHandoverIdentity[],
  dayByDate: Map<string, KeyDayPresence | null>
): KeyHandoverIdentity[] {
  const stale: KeyHandoverIdentity[] = [];
  for (const row of outstanding) {
    const cameBackLater = returned.some(
      (item) => item.workDate > row.workDate && logisticCodesOverlap(item.logisticCode, row.logisticCode)
    );
    const day = dayByDate.get(row.workDate);
    const replacedOnDay =
      day != null &&
      !day.taskIds.has(row.taskId) &&
      logisticCodeKeys(row.logisticCode).some((key) => day.codes.has(key));
    if (cameBackLater || replacedOnDay) stale.push(row);
  }
  return stale;
}

function matchesClassicCode(logisticCode: string, classicCodes: Set<string>): boolean {
  return logisticCodeKeys(logisticCode).some((key) => classicCodes.has(key));
}

/**
 * Una task condivisa tra più cleaner compare una volta sola:
 * sul cleaner primario, altrimenti su quello con sequenza più bassa.
 */
export function selectKeyRegistryTasks(tasks: KeyRegistryTaskInput[]): KeyRegistryTaskInput[] {
  const byTask = new Map<number, KeyRegistryTaskInput[]>();
  for (const task of tasks) {
    const group = byTask.get(task.taskId) ?? [];
    group.push(task);
    byTask.set(task.taskId, group);
  }

  const selected: KeyRegistryTaskInput[] = [];
  for (const group of byTask.values()) {
    const primary = group.find((task) => task.isPrimary === true);
    if (primary) {
      selected.push(primary);
      continue;
    }
    const solo = group.filter((task) => task.isPrimary == null);
    const pool = solo.length > 0 ? solo : group;
    pool.sort((a, b) => a.sequence - b.sequence || a.cleanerId - b.cleanerId);
    selected.push(pool[0]);
  }
  return selected;
}

function firstStartTime(cleaner: { apartments: { startTime: string | null }[] }): string {
  return cleaner.apartments[0]?.startTime?.trim() || "99:99";
}

export type KeyRegistryOrder = "matricola" | "arrival";

function compareMatricola(a?: string | null, b?: string | null): number {
  const left = a?.trim() ?? "";
  const right = b?.trim() ?? "";
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left.localeCompare(right, "it", { numeric: true, sensitivity: "base" });
}

type SortableKeyCleaner = {
  cleanerId: number;
  name: string;
  lastname: string;
  matricola?: string | null;
  apartments: { startTime: string | null }[];
};

/** Ordine dei cleaner nel registro: matricola numerica, oppure orario del primo appartamento. */
export function sortKeyRegistryCleaners<T extends SortableKeyCleaner>(
  cleaners: T[],
  order: KeyRegistryOrder,
): T[] {
  return [...cleaners].sort((a, b) => {
    if (order === "matricola") {
      const byMatricola = compareMatricola(a.matricola, b.matricola);
      if (byMatricola !== 0) return byMatricola;
    } else {
      const byTime = firstStartTime(a).localeCompare(firstStartTime(b));
      if (byTime !== 0) return byTime;
    }
    const byLastname = a.lastname.localeCompare(b.lastname, "it", { sensitivity: "base" });
    if (byLastname !== 0) return byLastname;
    const byName = a.name.localeCompare(b.name, "it", { sensitivity: "base" });
    if (byName !== 0) return byName;
    return a.cleanerId - b.cleanerId;
  });
}

function compareCleaners(a: KeyRegistryCleaner, b: KeyRegistryCleaner): number {
  const byTime = firstStartTime(a).localeCompare(firstStartTime(b));
  if (byTime !== 0) return byTime;
  const byLastname = a.lastname.localeCompare(b.lastname, "it", { sensitivity: "base" });
  if (byLastname !== 0) return byLastname;
  const byName = a.name.localeCompare(b.name, "it", { sensitivity: "base" });
  if (byName !== 0) return byName;
  return a.cleanerId - b.cleanerId;
}

/** Solo chiavi fisiche, riordinate sullo start time del primo appartamento rimasto. */
export function cleanersWithPhysicalKeys<
  T extends {
    cleanerId: number;
    name: string;
    lastname: string;
    apartments: { physicalKey?: boolean; keyStatesLocked?: boolean; startTime: string | null }[];
  },
>(cleaners: T[]): T[] {
  const filtered = cleaners
    .map((cleaner) => ({
      ...cleaner,
      apartments: cleaner.apartments.filter((apartment) => apartment.physicalKey && !apartment.keyStatesLocked),
    }))
    .filter((cleaner) => cleaner.apartments.length > 0);
  filtered.sort((a, b) => {
    const byTime = (a.apartments[0]?.startTime?.trim() || "99:99").localeCompare(
      b.apartments[0]?.startTime?.trim() || "99:99",
    );
    if (byTime !== 0) return byTime;
    const byLastname = a.lastname.localeCompare(b.lastname, "it", { sensitivity: "base" });
    if (byLastname !== 0) return byLastname;
    const byName = a.name.localeCompare(b.name, "it", { sensitivity: "base" });
    if (byName !== 0) return byName;
    return a.cleanerId - b.cleanerId;
  });
  return filtered;
}

function compareApartments(a: KeyRegistryApartment, b: KeyRegistryApartment): number {
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  const aTime = a.startTime ?? "99:99";
  const bTime = b.startTime ?? "99:99";
  if (aTime !== bTime) return aTime.localeCompare(bTime);
  return a.logisticCode.localeCompare(b.logisticCode, "it", { numeric: true });
}

export function buildKeyRegistry(input: {
  cleaners: KeyRegistryCleanerInput[];
  tasks: KeyRegistryTaskInput[];
  classicCodes: Set<string>;
  deliveredTaskIds: Set<number>;
  preparedTaskIds?: Set<number>;
  returnedTaskIds?: Set<number>;
  lostTaskIds?: Set<number>;
  driverTaskIds?: Set<number>;
  bigTaskIds?: Set<number>;
  bagTaskIds?: Set<number>;
  exceptionClientIds?: Set<number>;
}): KeyRegistryCleaner[] {
  const cleanerById = new Map(input.cleaners.map((cleaner) => [cleaner.id, cleaner]));
  const selected = selectKeyRegistryTasks(input.tasks);
  const grouped = new Map<number, KeyRegistryApartment[]>();

  for (const task of selected) {
    const bundles = task.keyBundles ?? [];
    const hasPhysicalKey = matchesClassicCode(task.logisticCode, input.classicCodes);
    if (!hasPhysicalKey && registryKeyIcon(bundles) === "none") continue;
    const customerId = Number(task.customerId);
    const normalizedCustomerId = Number.isInteger(customerId) && customerId > 0 ? customerId : null;
    const keyStatesLocked =
      normalizedCustomerId != null && (input.exceptionClientIds?.has(normalizedCustomerId) ?? false);
    const apartments = grouped.get(task.cleanerId) ?? [];
    apartments.push({
      taskId: task.taskId,
      logisticCode: task.logisticCode,
      aptCode: task.aptCode,
      customerName: task.customerName ?? null,
      customerId: normalizedCustomerId,
      keyStatesLocked,
      interventionType: task.interventionType?.trim() || null,
      keyBundles: bundles,
      sequence: task.sequence,
      startTime: task.startTime,
      physicalKey: hasPhysicalKey && !keyStatesLocked,
      prepared: input.preparedTaskIds?.has(task.taskId) ?? false,
      delivered: input.deliveredTaskIds.has(task.taskId),
      returned: input.returnedTaskIds?.has(task.taskId) ?? false,
      lost: input.lostTaskIds?.has(task.taskId) ?? false,
      driverKey: input.driverTaskIds?.has(task.taskId) ?? false,
      bigKey: input.bigTaskIds?.has(task.taskId) ?? false,
      bagReady: input.bagTaskIds?.has(task.taskId) ?? false,
      internalNote: null,
      priorAlerts: [],
    });
    grouped.set(task.cleanerId, apartments);
  }

  const rows: KeyRegistryCleaner[] = [];
  for (const [cleanerId, apartments] of grouped) {
    const cleaner = cleanerById.get(cleanerId);
    apartments.sort(compareApartments);
    rows.push({
      cleanerId,
      name: cleaner?.name?.trim() ?? "",
      lastname: cleaner?.lastname?.trim() ?? "",
      matricola: cleaner?.matricola?.trim() || null,
      apartments,
    });
  }

  rows.sort(compareCleaners);
  return rows;
}
