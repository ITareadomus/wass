export type ConstraintMode = "off" | "soft" | "hard";

/** Dal più importante al meno importante, quando due vincoli non possono stare insieme. */
export const HK_CONSTRAINT_ORDER = [
  "checkout",
  "checkin",
  "triadeCeiling",
  "travel",
  "workloadBalance",
  "formatoreTriade",
  "highLevelFirst",
] as const;

/** Vincoli che l'assegnazione automatica usa davvero, nell'ordine modificabile. */
export const HK_RANKABLE_CONSTRAINTS = [
  "checkout",
  "checkin",
  "triadeCeiling",
  "travel",
  "workloadBalance",
] as const;

export type HkRankableConstraintId = (typeof HK_RANKABLE_CONSTRAINTS)[number];

export const HK_RANKABLE_CONSTRAINT_LABELS: Record<HkRankableConstraintId, { title: string; detail: string }> = {
  checkout: {
    title: "Partire dopo il checkout",
    detail: "La pulizia non inizia prima che l'ospite sia uscito.",
  },
  checkin: {
    title: "Finire prima del check-in",
    detail: "La pulizia deve chiudersi prima dell'arrivo dell'ospite.",
  },
  triadeCeiling: {
    title: "Livelli triade",
    detail: "Un cleaner prende solo appartamenti del suo livello o più bassi.",
  },
  travel: {
    title: "Distanza tra appartamenti",
    detail: "I giri restano entro il massimo di minuti tra una tappa e l'altra.",
  },
  workloadBalance: {
    title: "Carico di lavoro",
    detail: "I cleaner si avvicinano alle ore scelte prima di Assegna.",
  },
};

export function rankableConstraintOrder(value: unknown): HkRankableConstraintId[] {
  const known = new Set<string>(HK_RANKABLE_CONSTRAINTS);
  return constraintOrderOf(value).filter((id): id is HkRankableConstraintId => known.has(id));
}

export function withRankableConstraintOrder(
  current: unknown,
  rankable: readonly HkRankableConstraintId[],
): HkConstraintRankId[] {
  const nextRankable = rankableConstraintOrder(rankable);
  const rest = constraintOrderOf(current).filter((id) => !nextRankable.includes(id as HkRankableConstraintId));
  return constraintOrderOf([...nextRankable, ...rest]);
}

export function promoteConstraint(
  order: unknown,
  first: HkRankableConstraintId,
): HkConstraintRankId[] {
  const rankable = rankableConstraintOrder(order);
  return withRankableConstraintOrder(order, [first, ...rankable.filter((id) => id !== first)]);
}

export type HkConstraintRankId = (typeof HK_CONSTRAINT_ORDER)[number];

export function constraintOrderOf(value: unknown): HkConstraintRankId[] {
  const known = new Set<string>(HK_CONSTRAINT_ORDER);
  const seen = new Set<string>();
  const order: HkConstraintRankId[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = String(item);
      if (!known.has(id) || seen.has(id)) continue;
      seen.add(id);
      order.push(id as HkConstraintRankId);
    }
  }
  for (const id of HK_CONSTRAINT_ORDER) {
    if (!seen.has(id)) order.push(id);
  }
  return order;
}

export interface HkConstraintSettings {
  triadeCeiling: ConstraintMode;
  /** Il giro di assegnazioni parte dagli appartamenti di livello triade più alto. */
  highLevelFirst: ConstraintMode;
  triadeMatch: ConstraintMode;
  triadeMatchBonus: number;
  triadeOverqualPenalty: number;
  phase4LevelBonus: number;
  phase4OverqualPenalty: number;
  travel: ConstraintMode;
  travelWeight: number;
  travelHardMaxMin: number;
  loadCap: ConstraintMode;
  /** Percentuale dei minuti medi della giornata. 125 = 125%. */
  loadCapPercent: number;
  taskCount: ConstraintMode;
  longOt: ConstraintMode;
  shortOt: ConstraintMode;
  officeRole: ConstraintMode;
  apartmentType: ConstraintMode;
  formatorePriority: ConstraintMode;
  formatoreStandard: ConstraintMode;
  /** Livelli triade preferiti per il formatore. */
  formatoreTriade: ConstraintMode;
  formatoreLevel1: boolean;
  formatoreLevel2: boolean;
  formatoreLevel3: boolean;
  priorityWindow: ConstraintMode;
  checkout: ConstraintMode;
  checkin: ConstraintMode;
  /** Preferire un carico di minuti simile tra i cleaner. */
  workloadBalance: ConstraintMode;
  shiftEnd: ConstraintMode;
  shortenRoutes: boolean;
  rebalanceLoads: boolean;
  phase5Iterations: number;
  fairnessIterations: number;
  triadSwap: boolean;
  /** Dal più importante al meno importante. */
  constraintOrder: readonly HkConstraintRankId[];
}

export const HK_SOFT_PENALTY = {
  triadeCeilingPerLevel: 15000,
  office: 40000,
  apartment: 12000,
  formatore: 12000,
  longOt: 25000,
  shortOt: 12000,
  taskCountExtra: 8000,
  loadPerMinute: 20,
  checkin: 40000,
  shiftEnd: 40000,
} as const;

const MODES: ConstraintMode[] = ["off", "soft", "hard"];

export const HK_CONSTRAINT_PRESETS = {
  balanced: {
    triadeCeiling: "hard",
    highLevelFirst: "off",
    triadeMatch: "soft",
    triadeMatchBonus: 8000,
    triadeOverqualPenalty: 3000,
    phase4LevelBonus: 10000,
    phase4OverqualPenalty: 4000,
    travel: "soft",
    travelWeight: 2,
    travelHardMaxMin: 45,
    loadCap: "hard",
    loadCapPercent: 125,
    taskCount: "hard",
    longOt: "hard",
    shortOt: "hard",
    officeRole: "hard",
    apartmentType: "hard",
    formatorePriority: "hard",
    formatoreStandard: "hard",
    formatoreTriade: "off",
    formatoreLevel1: true,
    formatoreLevel2: true,
    formatoreLevel3: true,
    priorityWindow: "soft",
    checkout: "hard",
    checkin: "hard",
    workloadBalance: "soft",
    shiftEnd: "hard",
    shortenRoutes: true,
    rebalanceLoads: true,
    phase5Iterations: 80,
    fairnessIterations: 30,
    triadSwap: true,
    constraintOrder: [...HK_CONSTRAINT_ORDER],
  },
  triade: {
    triadeCeiling: "hard",
    highLevelFirst: "off",
    triadeMatch: "soft",
    triadeMatchBonus: 20000,
    triadeOverqualPenalty: 8000,
    phase4LevelBonus: 80000,
    phase4OverqualPenalty: 20000,
    travel: "off",
    travelWeight: 0.5,
    travelHardMaxMin: 45,
    loadCap: "hard",
    loadCapPercent: 125,
    taskCount: "hard",
    longOt: "hard",
    shortOt: "hard",
    officeRole: "hard",
    apartmentType: "hard",
    formatorePriority: "hard",
    formatoreStandard: "hard",
    formatoreTriade: "off",
    formatoreLevel1: true,
    formatoreLevel2: true,
    formatoreLevel3: true,
    priorityWindow: "soft",
    checkout: "hard",
    checkin: "hard",
    workloadBalance: "soft",
    shiftEnd: "hard",
    shortenRoutes: false,
    rebalanceLoads: false,
    phase5Iterations: 0,
    fairnessIterations: 0,
    triadSwap: true,
    constraintOrder: [...HK_CONSTRAINT_ORDER],
  },
  distance: {
    triadeCeiling: "off",
    highLevelFirst: "off",
    triadeMatch: "off",
    triadeMatchBonus: 0,
    triadeOverqualPenalty: 0,
    phase4LevelBonus: 0,
    phase4OverqualPenalty: 0,
    travel: "hard",
    travelWeight: 8,
    travelHardMaxMin: 45,
    loadCap: "hard",
    loadCapPercent: 125,
    taskCount: "hard",
    longOt: "hard",
    shortOt: "hard",
    officeRole: "hard",
    apartmentType: "hard",
    formatorePriority: "hard",
    formatoreStandard: "hard",
    formatoreTriade: "off",
    formatoreLevel1: true,
    formatoreLevel2: true,
    formatoreLevel3: true,
    priorityWindow: "soft",
    checkout: "hard",
    checkin: "hard",
    workloadBalance: "soft",
    shiftEnd: "hard",
    shortenRoutes: true,
    rebalanceLoads: true,
    phase5Iterations: 80,
    fairnessIterations: 30,
    triadSwap: false,
    constraintOrder: [...HK_CONSTRAINT_ORDER],
  },
} as const satisfies Record<string, HkConstraintSettings>;

export type HkConstraintPresetId = keyof typeof HK_CONSTRAINT_PRESETS;

export const HK_CONSTRAINT_FIELDS: Array<{
  id: keyof HkConstraintSettings;
  title: string;
  detail: string;
  group: string;
}> = [
  {
    id: "checkin",
    group: "Vincoli",
    title: "Finire prima del check-in",
    detail: "La pulizia deve chiudersi prima dell'arrivo dell'ospite.",
  },
  {
    id: "checkout",
    group: "Vincoli",
    title: "Partire dopo il checkout",
    detail: "La pulizia non inizia prima che l'ospite sia uscito.",
  },
  {
    id: "triadeCeiling",
    group: "Vincoli",
    title: "Livelli triade",
    detail: "Un cleaner prende solo appartamenti del suo livello o più bassi.",
  },
  {
    id: "highLevelFirst",
    group: "Vincoli",
    title: "Partire dal livello più alto",
    detail: "Il giro di assegnazioni inizia dagli appartamenti di livello triade più alto.",
  },
  {
    id: "travel",
    group: "Vincoli",
    title: "Distanza tra appartamenti",
    detail: "Il viaggio fra una tappa e l'altra resta entro il massimo di minuti.",
  },
  {
    id: "workloadBalance",
    group: "Vincoli",
    title: "Stesso carico di lavoro",
    detail: "I cleaner ricevono più o meno gli stessi minuti di lavoro.",
  },
  {
    id: "formatoreTriade",
    group: "Vincoli",
    title: "Task preferiti del formatore",
    detail: "I livelli triade segnati sono quelli preferiti per il formatore.",
  },
];

function withStandardWeights(
  settings: HkConstraintSettings,
  presetId: HkConstraintPresetId | null,
): HkConstraintSettings {
  if (!presetId) return settings;
  const preset = HK_CONSTRAINT_PRESETS[presetId];
  return {
    ...settings,
    triadeMatchBonus: preset.triadeMatchBonus,
    triadeOverqualPenalty: preset.triadeOverqualPenalty,
    phase4LevelBonus: preset.phase4LevelBonus,
    phase4OverqualPenalty: preset.phase4OverqualPenalty,
    travelWeight: preset.travelWeight,
    travelHardMaxMin: preset.travelHardMaxMin,
  };
}

function asMode(value: unknown, fallback: ConstraintMode): ConstraintMode {
  return MODES.includes(value as ConstraintMode) ? (value as ConstraintMode) : fallback;
}

function asNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function parseHkConstraintSettings(raw: unknown): HkConstraintSettings {
  const base = HK_CONSTRAINT_PRESETS.balanced;
  const source = raw && typeof raw === "object" ? (raw as Partial<HkConstraintSettings>) : {};
  return {
    triadeCeiling: asMode(source.triadeCeiling, base.triadeCeiling),
    highLevelFirst: asMode(source.highLevelFirst, base.highLevelFirst),
    triadeMatch: asMode(source.triadeMatch, base.triadeMatch),
    triadeMatchBonus: asNumber(source.triadeMatchBonus, base.triadeMatchBonus, 0, 200000),
    triadeOverqualPenalty: asNumber(source.triadeOverqualPenalty, base.triadeOverqualPenalty, 0, 200000),
    phase4LevelBonus: asNumber(source.phase4LevelBonus, base.phase4LevelBonus, 0, 200000),
    phase4OverqualPenalty: asNumber(source.phase4OverqualPenalty, base.phase4OverqualPenalty, 0, 200000),
    travel: asMode(source.travel, base.travel),
    travelWeight: asNumber(source.travelWeight, base.travelWeight, 0, 50),
    travelHardMaxMin: asNumber(source.travelHardMaxMin, base.travelHardMaxMin, 5, 180),
    loadCap: asMode(source.loadCap, base.loadCap),
    loadCapPercent: asNumber(source.loadCapPercent, base.loadCapPercent, 100, 200),
    priorityWindow: asMode(source.priorityWindow, base.priorityWindow),
    checkout: asMode(source.checkout, base.checkout),
    checkin: asMode(source.checkin, base.checkin),
    workloadBalance: asMode(source.workloadBalance, base.workloadBalance),
    shiftEnd: asMode(source.shiftEnd, base.shiftEnd),
    shortenRoutes: asBool(source.shortenRoutes, base.shortenRoutes),
    rebalanceLoads: asBool(source.rebalanceLoads, base.rebalanceLoads),
    phase5Iterations: asNumber(source.phase5Iterations, base.phase5Iterations, 0, 200),
    fairnessIterations: asNumber(source.fairnessIterations, base.fairnessIterations, 0, 100),
    triadSwap: asBool(source.triadSwap, base.triadSwap),
    taskCount: asMode(source.taskCount, base.taskCount),
    longOt: asMode(source.longOt, base.longOt),
    shortOt: asMode(source.shortOt, base.shortOt),
    officeRole: asMode(source.officeRole, base.officeRole),
    apartmentType: asMode(source.apartmentType, base.apartmentType),
    formatorePriority: asMode(source.formatorePriority, base.formatorePriority),
    formatoreStandard: asMode(source.formatoreStandard, base.formatoreStandard),
    formatoreTriade: asMode(source.formatoreTriade, base.formatoreTriade),
    formatoreLevel1: asBool(source.formatoreLevel1, base.formatoreLevel1),
    formatoreLevel2: asBool(source.formatoreLevel2, base.formatoreLevel2),
    formatoreLevel3: asBool(source.formatoreLevel3, base.formatoreLevel3),
    constraintOrder: constraintOrderOf(source.constraintOrder),
  };
}

export function formatoreTriadeLevel(value: unknown): 1 | 2 | 3 {
  const weight = Number(value);
  if (!Number.isInteger(weight) || weight < 1) return 1;
  if (weight > 3) return 3;
  return weight as 1 | 2 | 3;
}

export function formatoreTriadeSelected(settings: HkConstraintSettings, level: 1 | 2 | 3): boolean {
  if (level === 1) return settings.formatoreLevel1;
  if (level === 2) return settings.formatoreLevel2;
  return settings.formatoreLevel3;
}

/** Vero quando il livello del task non è tra quelli scelti e il vincolo è acceso. */
export function formatoreTriadeViolated(settings: HkConstraintSettings, taskWeight: unknown): boolean {
  if (settings.formatoreTriade === "off" || taskWeight == null || taskWeight === "") return false;
  return !formatoreTriadeSelected(settings, formatoreTriadeLevel(taskWeight));
}

export function hkSettingsForHypothesis(id: string | null | undefined): HkConstraintSettings {
  if (id === "triade" || id === "distance" || id === "balanced") {
    return { ...HK_CONSTRAINT_PRESETS[id] };
  }
  return { ...HK_CONSTRAINT_PRESETS.balanced };
}

export function sameHkConstraintSettings(a: HkConstraintSettings, b: HkConstraintSettings): boolean {
  return (Object.keys(HK_CONSTRAINT_PRESETS.balanced) as Array<keyof HkConstraintSettings>).every((key) => {
    const left = a[key];
    const right = b[key];
    if (Array.isArray(left) || Array.isArray(right)) {
      return (
        Array.isArray(left) &&
        Array.isArray(right) &&
        left.length === right.length &&
        left.every((item, index) => item === right[index])
      );
    }
    return left === right;
  });
}

export const HK_BUILTIN_PROFILES: Array<{ id: HkConstraintPresetId; name: string; detail: string }> = [
  { id: "balanced", name: "Bilanciato", detail: "Check-in, checkout e livello prima. Distanza e carico restano preferibili." },
];

const RETIRED_BUILTIN_IDS = new Set(["triade", "distance"]);

export interface HkNamedProfile {
  id: string;
  name: string;
  builtin: HkConstraintPresetId | null;
  settings: HkConstraintSettings;
}

export interface HkProfileLibrary {
  activeId: string;
  profiles: HkNamedProfile[];
}

const MAX_PROFILES = 12;
const MAX_PROFILE_NAME = 40;

function cleanProfileId(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

function cleanProfileName(value: unknown, fallback: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  return (text || fallback).slice(0, MAX_PROFILE_NAME);
}

function builtinProfile(id: HkConstraintPresetId, name = ""): HkNamedProfile {
  const meta = HK_BUILTIN_PROFILES.find((profile) => profile.id === id);
  return {
    id,
    name: cleanProfileName(name, meta?.name ?? "Profilo"),
    builtin: id,
    settings: { ...HK_CONSTRAINT_PRESETS[id] },
  };
}

export function defaultHkProfileLibrary(active?: HkConstraintSettings): HkProfileLibrary {
  const profiles = HK_BUILTIN_PROFILES.map((preset) => builtinProfile(preset.id));
  if (!active) return { activeId: "balanced", profiles };
  const match = profiles.find((profile) => sameHkConstraintSettings(profile.settings, active));
  if (match) return { activeId: match.id, profiles };
  const custom: HkNamedProfile = {
    id: "personalizzato",
    name: "Personalizzato",
    builtin: null,
    settings: { ...active },
  };
  return { activeId: custom.id, profiles: [...profiles, custom] };
}

export function parseHkProfileLibrary(raw: unknown, activeSettings?: unknown): HkProfileLibrary {
  const active = parseHkConstraintSettings(activeSettings);
  const source = raw && typeof raw === "object" ? (raw as { activeId?: unknown; profiles?: unknown }) : null;
  if (!source || !Array.isArray(source.profiles)) return defaultHkProfileLibrary(active);

  const seen = new Set<string>();
  const profiles: HkNamedProfile[] = [];
  for (const item of source.profiles) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<HkNamedProfile>;
    const rawBuiltin = row.builtin === "balanced" || row.builtin === "triade" || row.builtin === "distance" ? row.builtin : null;
    const rawId = cleanProfileId(row.id) || rawBuiltin || "";
    if (RETIRED_BUILTIN_IDS.has(rawId) || (rawBuiltin != null && RETIRED_BUILTIN_IDS.has(rawBuiltin))) continue;
    const builtin = rawBuiltin === "balanced" ? rawBuiltin : null;
    const id = rawId;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const fallbackName = HK_BUILTIN_PROFILES.find((preset) => preset.id === builtin)?.name ?? "Profilo";
    profiles.push({
      id,
      name: cleanProfileName(row.name, fallbackName),
      builtin,
      settings: withStandardWeights(parseHkConstraintSettings(row.settings), builtin),
    });
    if (profiles.length >= MAX_PROFILES) break;
  }

  for (const preset of [...HK_BUILTIN_PROFILES].reverse()) {
    if (!profiles.some((profile) => profile.id === preset.id || profile.builtin === preset.id)) {
      profiles.unshift(builtinProfile(preset.id));
    }
  }

  if (profiles.length === 0) return defaultHkProfileLibrary(active);
  const requested = cleanProfileId(source.activeId);
  const activeId = profiles.some((profile) => profile.id === requested) ? requested : profiles[0].id;
  return { activeId, profiles };
}

export function nextCustomProfileId(existing: HkNamedProfile[]): string {
  const ids = new Set(existing.map((profile) => profile.id));
  let n = existing.length + 1;
  let id = `custom-${n}`;
  while (ids.has(id)) {
    n += 1;
    id = `custom-${n}`;
  }
  return id;
}

export function constraintDecision(
  mode: ConstraintMode,
  violated: boolean,
  softPenalty: number,
): { blocked: boolean; penalty: number } {
  if (!violated || mode === "off") return { blocked: false, penalty: 0 };
  if (mode === "soft") return { blocked: false, penalty: softPenalty };
  return { blocked: true, penalty: 0 };
}
