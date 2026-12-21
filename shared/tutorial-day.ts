/** Giornata finta del tutorial: parsing, validazione e orari. Nessun accesso al database. */

export type TutorialPriority = "early-out" | "high" | "low";

export interface TutorialTriade {
  level_id?: number;
  name?: string;
  weight?: number;
  color?: string;
  color_bg?: string | null;
}

export interface TutorialCleaner {
  id: number;
  name: string;
  lastname: string;
  alias: string;
  role: string;
  premium: boolean;
  start_time: string;
  end_time: string;
  contract_type: string;
  address: string;
  lat: number | null;
  lng: number | null;
  locked: boolean;
  triade: TutorialTriade | null;
  triade_trial: boolean;
}

export interface TutorialApartment {
  task_id: number;
  logistic_code: string;
  alias: string;
  address: string;
  apt_code: string;
  lat: number;
  lng: number;
  type_apt: string;
  premium: boolean;
  straordinaria: boolean;
  priority: TutorialPriority;
  cleaning_time: number;
  checkout_date: string;
  checkout_time: string | null;
  checkin_date: string;
  checkin_time: string | null;
  pax_out: number;
  pax_in: number;
  customer_name: string;
  customer_reference: string;
  customer_note: string;
  operation_id: number;
  confirmed_operation: boolean;
  small_equipment: boolean;
  structure_id: number;
  locked: boolean;
  locked_reason: string;
  assigned_cleaner_id: number | null;
  sequence: number | null;
  collaborator_ids: number[];
  triade: TutorialTriade | null;
  customer_triade: TutorialTriade | null;
}

export interface TutorialDay {
  workDate: string;
  cleaners: TutorialCleaner[];
  apartments: TutorialApartment[];
}

export interface TutorialScheduledStop {
  apartment: TutorialApartment;
  sequence: number;
  travelMinutes: number;
  startMin: number;
  endMin: number;
  startTime: string;
  endTime: string;
}

export class TutorialDayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TutorialDayError";
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_RE = /^(\d{1,2}):(\d{2})$/;

export const TUTORIAL_DAY_TEMPLATE: TutorialDay = {
  workDate: "2026-12-21",
  cleaners: [
    {
      id: 9001,
      name: "Giulia",
      lastname: "Bianchi",
      alias: "GB",
      role: "Standard",
      premium: false,
      start_time: "10:00",
      end_time: "18:00",
      contract_type: "Full time",
      address: "Milano Centrale",
      lat: 45.4863,
      lng: 9.2045,
      locked: false,
      triade: null,
      triade_trial: false,
    },
  ],
  apartments: [
    {
      task_id: 91001,
      logistic_code: "18420",
      alias: "DUOMO",
      address: "Via Torino 12, Milano",
      apt_code: "A1",
      lat: 45.4637,
      lng: 9.1881,
      type_apt: "Bilocale",
      premium: false,
      straordinaria: false,
      priority: "early-out",
      cleaning_time: 90,
      checkout_date: "2026-12-21",
      checkout_time: "10:00",
      checkin_date: "2026-12-21",
      checkin_time: "16:00",
      pax_out: 2,
      pax_in: 3,
      customer_name: "Cliente Demo",
      customer_reference: "ROSSI",
      customer_note: "Lasciare kit cortesia in bagno.",
      operation_id: 1,
      confirmed_operation: true,
      small_equipment: false,
      structure_id: 501,
      locked: false,
      locked_reason: "",
      assigned_cleaner_id: null,
      sequence: null,
      collaborator_ids: [],
      triade: null,
      customer_triade: null,
    },
  ],
};

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TutorialDayError(`${label} deve essere un oggetto.`);
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TutorialDayError(`${label} deve essere un elenco.`);
  }
  return value;
}

function text(value: unknown, fallback = ""): string {
  if (value == null) return fallback;
  return String(value).trim();
}

function requiredText(value: unknown, label: string): string {
  const next = text(value);
  if (!next) throw new TutorialDayError(`${label} è obbligatorio.`);
  return next;
}

function optionalNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const next = Number(value);
  return Number.isFinite(next) ? next : null;
}

function requiredNumber(value: unknown, label: string): number {
  const next = optionalNumber(value);
  if (next == null) throw new TutorialDayError(`${label} deve essere un numero.`);
  return next;
}

function requiredInt(value: unknown, label: string): number {
  const next = requiredNumber(value, label);
  if (!Number.isInteger(next)) throw new TutorialDayError(`${label} deve essere un intero.`);
  return next;
}

function bool(value: unknown, fallback = false): boolean {
  if (value == null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const raw = String(value).trim().toLowerCase();
  if (["true", "1", "si", "sì", "yes"].includes(raw)) return true;
  if (["false", "0", "no"].includes(raw)) return false;
  return fallback;
}

function parseDate(value: unknown, label: string): string {
  const raw = requiredText(value, label);
  if (!DATE_RE.test(raw)) throw new TutorialDayError(`${label} deve essere YYYY-MM-DD.`);
  return raw;
}

export function parseClockMinutes(value: unknown): number | null {
  const raw = text(value);
  if (!raw) return null;
  const match = raw.match(CLOCK_RE);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 47 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function parseClock(value: unknown, label: string, required: boolean): string | null {
  const raw = text(value);
  if (!raw) {
    if (required) throw new TutorialDayError(`${label} è obbligatorio (HH:MM).`);
    return null;
  }
  if (parseClockMinutes(raw) == null) {
    throw new TutorialDayError(`${label} deve essere HH:MM.`);
  }
  const minutes = parseClockMinutes(raw)!;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function parsePriority(value: unknown, label: string): TutorialPriority {
  const raw = text(value).toLowerCase().replace(/_/g, "-");
  if (raw === "early-out" || raw === "eo" || raw === "earlyout") return "early-out";
  if (raw === "high" || raw === "high-priority" || raw === "hp") return "high";
  if (raw === "low" || raw === "low-priority" || raw === "lp") return "low";
  throw new TutorialDayError(`${label} deve essere early-out, high oppure low.`);
}

function parseCleaningMinutes(row: Record<string, unknown>, label: string): number {
  const minutes = optionalNumber(row.cleaning_time ?? row.cleaningTime);
  if (minutes != null) {
    if (minutes <= 0) throw new TutorialDayError(`${label}: cleaning_time deve essere maggiore di 0.`);
    return Math.round(minutes);
  }
  const duration = text(row.duration);
  if (duration) {
    const [hoursPart = "0", minutesPart = "0"] = duration.split(".");
    const hours = Number.parseInt(hoursPart, 10);
    const mins = Number.parseInt(minutesPart, 10);
    const total = (Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(mins) ? mins : 0);
    if (total > 0) return total;
  }
  throw new TutorialDayError(`${label}: serve cleaning_time in minuti, oppure duration tipo "1.30".`);
}

function parseTriade(value: unknown): TutorialTriade | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const weight = optionalNumber(row.weight);
  const name = text(row.name);
  if (weight == null && !name) return null;
  return {
    level_id: optionalNumber(row.level_id ?? row.levelId) ?? undefined,
    name: name || undefined,
    weight: weight ?? undefined,
    color: text(row.color) || undefined,
    color_bg: text(row.color_bg ?? row.colorBg) || null,
  };
}

function parseCleaner(value: unknown, index: number): TutorialCleaner {
  const row = asRecord(value, `cleaners[${index}]`);
  const id = requiredInt(row.id, `cleaners[${index}].id`);
  const name = requiredText(row.name, `cleaners[${index}].name`);
  const lastname = text(row.lastname);
  return {
    id,
    name,
    lastname,
    alias: text(row.alias) || `${name} ${lastname}`.trim(),
    role: text(row.role) || "Standard",
    premium: bool(row.premium, text(row.role).toLowerCase() === "premium"),
    start_time: parseClock(row.start_time ?? row.startTime ?? "10:00", `cleaners[${index}].start_time`, true)!,
    end_time: parseClock(row.end_time ?? row.endTime ?? "18:00", `cleaners[${index}].end_time`, true)!,
    contract_type: text(row.contract_type ?? row.contractType) || "Full time",
    address: text(row.address),
    lat: optionalNumber(row.lat),
    lng: optionalNumber(row.lng),
    locked: bool(row.locked),
    triade: parseTriade(row.triade),
    triade_trial: bool(row.triade_trial ?? row.triadeTrial),
  };
}

function parseApartment(value: unknown, index: number, workDate: string): TutorialApartment {
  const row = asRecord(value, `apartments[${index}]`);
  const taskId = requiredInt(row.task_id ?? row.taskId ?? row.id, `apartments[${index}].task_id`);
  const logistic = requiredText(
    row.logistic_code ?? row.logisticCode ?? row.name,
    `apartments[${index}].logistic_code`,
  );
  const lat = requiredNumber(row.lat, `apartments[${index}].lat`);
  const lng = requiredNumber(row.lng, `apartments[${index}].lng`);
  const assigned = optionalNumber(row.assigned_cleaner_id ?? row.assignedCleanerId ?? row.cleaner_id);
  const sequence = optionalNumber(row.sequence);
  const collaboratorIds = Array.isArray(row.collaborator_ids ?? row.collaboratorIds)
    ? ((row.collaborator_ids ?? row.collaboratorIds) as unknown[])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0)
    : [];
  return {
    task_id: taskId,
    logistic_code: logistic,
    alias: text(row.alias) || logistic,
    address: requiredText(row.address, `apartments[${index}].address`),
    apt_code: text(row.apt_code ?? row.aptCode),
    lat,
    lng,
    type_apt: text(row.type_apt ?? row.typeApt) || "Appartamento",
    premium: bool(row.premium),
    straordinaria: bool(row.straordinaria),
    priority: parsePriority(row.priority, `apartments[${index}].priority`),
    cleaning_time: parseCleaningMinutes(row, `apartments[${index}]`),
    checkout_date: text(row.checkout_date ?? row.checkoutDate) || workDate,
    checkout_time: parseClock(row.checkout_time ?? row.checkoutTime, `apartments[${index}].checkout_time`, false),
    checkin_date: text(row.checkin_date ?? row.checkinDate) || workDate,
    checkin_time: parseClock(row.checkin_time ?? row.checkinTime, `apartments[${index}].checkin_time`, false),
    pax_out: Math.max(0, Math.round(optionalNumber(row.pax_out ?? row.paxOut) ?? 0)),
    pax_in: Math.max(0, Math.round(optionalNumber(row.pax_in ?? row.paxIn) ?? 0)),
    customer_name: text(row.customer_name ?? row.customerName) || "Cliente",
    customer_reference: text(row.customer_reference ?? row.customerReference),
    customer_note: text(row.customer_note ?? row.customerNote),
    operation_id: Math.round(optionalNumber(row.operation_id ?? row.operationId) ?? 1),
    confirmed_operation: bool(row.confirmed_operation ?? row.confirmedOperation, true),
    small_equipment: bool(row.small_equipment ?? row.smallEquipment),
    structure_id: Math.round(optionalNumber(row.structure_id ?? row.structureId) ?? taskId),
    locked: bool(row.locked),
    locked_reason: text(row.locked_reason ?? row.lockedReason),
    assigned_cleaner_id: assigned == null ? null : Math.round(assigned),
    sequence: sequence == null ? null : Math.round(sequence),
    collaborator_ids: collaboratorIds,
    triade: parseTriade(row.triade),
    customer_triade: parseTriade(row.customer_triade ?? row.customerTriade),
  };
}

export function parseTutorialDay(input: unknown): TutorialDay {
  const root = typeof input === "string" ? JSON.parse(input) : input;
  const data = asRecord(root, "Il file");
  const workDate = parseDate(data.workDate ?? data.work_date ?? data.date, "workDate");
  const cleaners = asArray(data.cleaners, "cleaners").map(parseCleaner);
  const apartmentsRaw = data.apartments ?? data.tasks;
  const apartments = asArray(apartmentsRaw, "apartments").map((row, index) =>
    parseApartment(row, index, workDate),
  );

  if (cleaners.length === 0) throw new TutorialDayError("Serve almeno un cleaner convocato.");
  if (apartments.length === 0) throw new TutorialDayError("Serve almeno un appartamento.");

  const cleanerIds = new Set<number>();
  for (const cleaner of cleaners) {
    if (cleanerIds.has(cleaner.id)) {
      throw new TutorialDayError(`Cleaner duplicato: id ${cleaner.id}.`);
    }
    cleanerIds.add(cleaner.id);
  }

  const taskIds = new Set<number>();
  for (const apartment of apartments) {
    if (taskIds.has(apartment.task_id)) {
      throw new TutorialDayError(`Appartamento duplicato: task_id ${apartment.task_id}.`);
    }
    taskIds.add(apartment.task_id);
    if (apartment.assigned_cleaner_id != null && !cleanerIds.has(apartment.assigned_cleaner_id)) {
      throw new TutorialDayError(
        `L'appartamento ${apartment.logistic_code} è assegnato al cleaner ${apartment.assigned_cleaner_id}, che non è tra i convocati.`,
      );
    }
  }

  return { workDate, cleaners, apartments };
}

export function cloneTutorialDay(day: TutorialDay): TutorialDay {
  return {
    workDate: day.workDate,
    cleaners: day.cleaners.map((cleaner) => ({ ...cleaner, triade: cleaner.triade ? { ...cleaner.triade } : null })),
    apartments: day.apartments.map((apartment) => ({
      ...apartment,
      collaborator_ids: [...apartment.collaborator_ids],
      triade: apartment.triade ? { ...apartment.triade } : null,
      customer_triade: apartment.customer_triade ? { ...apartment.customer_triade } : null,
    })),
  };
}

export function stripTutorialAssignments(day: TutorialDay): TutorialDay {
  const next = cloneTutorialDay(day);
  for (const apartment of next.apartments) {
    apartment.assigned_cleaner_id = null;
    apartment.sequence = null;
    apartment.collaborator_ids = [];
  }
  return next;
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

export function tutorialTravelMinutes(
  from: { lat: number | null; lng: number | null } | null,
  to: { lat: number; lng: number },
): number {
  if (!from || from.lat == null || from.lng == null) return 8;
  const meters = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  const distReale = (meters / 1000) * 1.5;
  let moving = distReale * 5;
  if (distReale < 0.8) moving = distReale * 6;
  else if (distReale < 2.5) moving = distReale * 10;
  return Math.round(Math.max(2, 5 + moving));
}

export function formatMinutesClock(totalMinutes: number): string {
  const normalized = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function formatCleaningDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hours}.${String(mins).padStart(2, "0")}`;
}

export function apartmentsForCleaner(day: TutorialDay, cleanerId: number): TutorialApartment[] {
  return day.apartments
    .filter((apartment) => apartment.assigned_cleaner_id === cleanerId)
    .sort((a, b) => (a.sequence ?? 9999) - (b.sequence ?? 9999) || a.task_id - b.task_id);
}

export function unassignedApartments(day: TutorialDay, priority: TutorialPriority): TutorialApartment[] {
  return day.apartments.filter(
    (apartment) => apartment.assigned_cleaner_id == null && apartment.priority === priority,
  );
}

export function scheduleCleaner(day: TutorialDay, cleaner: TutorialCleaner): TutorialScheduledStop[] {
  const stops = apartmentsForCleaner(day, cleaner.id);
  const startMin = parseClockMinutes(cleaner.start_time) ?? 10 * 60;
  let cursor = startMin;
  let prev: { lat: number | null; lng: number | null } | null =
    cleaner.lat != null && cleaner.lng != null ? { lat: cleaner.lat, lng: cleaner.lng } : null;

  return stops.map((apartment, index) => {
    const travelMinutes = tutorialTravelMinutes(prev, apartment);
    const arrival = cursor + travelMinutes;
    const checkout = parseClockMinutes(apartment.checkout_time);
    const start = checkout == null ? arrival : Math.max(arrival, checkout);
    const end = start + apartment.cleaning_time;
    cursor = end;
    prev = apartment;
    return {
      apartment,
      sequence: index + 1,
      travelMinutes,
      startMin: start,
      endMin: end,
      startTime: formatMinutesClock(start),
      endTime: formatMinutesClock(end),
    };
  });
}

export function assignApartment(
  day: TutorialDay,
  taskId: number,
  cleanerId: number | null,
  sequence?: number,
): TutorialDay {
  const next = cloneTutorialDay(day);
  const apartment = next.apartments.find((item) => item.task_id === taskId);
  if (!apartment) return next;
  if (apartment.locked) return next;
  if (cleanerId != null) {
    const cleaner = next.cleaners.find((item) => item.id === cleanerId);
    if (cleaner?.locked) return next;
  }

  if (cleanerId == null) {
    apartment.assigned_cleaner_id = null;
    apartment.sequence = null;
    resequence(next);
    return next;
  }

  const current = apartmentsForCleaner(next, cleanerId).filter((item) => item.task_id !== taskId);
  const insertAt = sequence == null ? current.length : Math.max(0, Math.min(sequence, current.length));
  current.splice(insertAt, 0, apartment);
  apartment.assigned_cleaner_id = cleanerId;
  current.forEach((item, index) => {
    item.sequence = index + 1;
  });
  resequence(next);
  return next;
}

function resequence(day: TutorialDay) {
  for (const cleaner of day.cleaners) {
    apartmentsForCleaner(day, cleaner.id).forEach((apartment, index) => {
      apartment.sequence = index + 1;
    });
  }
}

export function tutorialDayToJson(day: TutorialDay): string {
  return `${JSON.stringify(day, null, 2)}\n`;
}
