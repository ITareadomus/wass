import {
  promoteConstraint,
  rankableConstraintOrder,
  withRankableConstraintOrder,
  type HkConstraintSettings,
} from "./hk-constraint-settings";

export const HK_HYPOTHESIS_IDS = ["triade", "distance", "balanced"] as const;

export const HK_ROUTE_HYPOTHESIS_IDS = ["gerarchia", "orari", "triade", "distanza", "carico"] as const;

export type HkRouteHypothesisId = (typeof HK_ROUTE_HYPOTHESIS_IDS)[number];

export interface HkRouteHypothesisVariant {
  id: HkRouteHypothesisId;
  title: string;
  description: string;
  settings: HkConstraintSettings;
}

export type HkHypothesisId = (typeof HK_HYPOTHESIS_IDS)[number];

export interface HkHypothesisProfile {
  id: HkHypothesisId;
  title: string;
  description: string;
  travelWeight: number;
  triadLevelBonus: number;
  triadOverqualPenalty: number;
  phase4LevelBonus: number;
  phase4OverqualPenalty: number;
  triadSwap: boolean;
  phase5MaxIterations: number;
  phase5MaxFairnessIterations: number;
}

export const HK_HYPOTHESIS_PROFILES: HkHypothesisProfile[] = [
  {
    id: "triade",
    title: "Triade",
    description:
      "Assegna tutti gli appartamenti che possono entrare. A parità, i cleaner alti prendono gli appartamenti del loro livello. Il viaggio conta poco.",
    travelWeight: 0.5,
    triadLevelBonus: 20000,
    triadOverqualPenalty: 8000,
    phase4LevelBonus: 80000,
    phase4OverqualPenalty: 20000,
    triadSwap: true,
    phase5MaxIterations: 0,
    phase5MaxFairnessIterations: 0,
  },
  {
    id: "distance",
    title: "Distanza",
    description:
      "Assegna tutti gli appartamenti che possono entrare. A parità, tiene le giornate compatte. Un cleaner non riceve mai un appartamento di livello più alto del suo.",
    travelWeight: 8,
    triadLevelBonus: 0,
    triadOverqualPenalty: 0,
    phase4LevelBonus: 0,
    phase4OverqualPenalty: 0,
    triadSwap: false,
    phase5MaxIterations: 80,
    phase5MaxFairnessIterations: 30,
  },
  {
    id: "balanced",
    title: "Bilanciato",
    description:
      "Assegna tutti gli appartamenti che possono entrare. Prima il livello, poi la distanza, senza allungare troppo i giri.",
    travelWeight: 2,
    triadLevelBonus: 8000,
    triadOverqualPenalty: 3000,
    phase4LevelBonus: 10000,
    phase4OverqualPenalty: 4000,
    triadSwap: true,
    phase5MaxIterations: 80,
    phase5MaxFairnessIterations: 30,
  },
];

export interface HkHypothesisAssignment {
  taskId: number;
  cleanerId: number;
  sequence: number;
  startTime: string | null;
  endTime: string | null;
  travelMin: number;
  priority: string | null;
}

export interface HkHypothesisSummary {
  id: string;
  title: string;
  description: string;
  assignedTaskCount: number;
  droppedTaskCount: number;
  totalTravelMin: number;
}

export interface HkHypothesisPickerItem {
  summary: HkHypothesisSummary;
  runId: string;
  assignments: HkHypothesisAssignment[];
}

export function hkHypothesisProfileById(id: HkHypothesisId): HkHypothesisProfile {
  return HK_HYPOTHESIS_PROFILES.find((profile) => profile.id === id) ?? HK_HYPOTHESIS_PROFILES[2];
}

function withOrder(settings: HkConstraintSettings, order: HkConstraintSettings["constraintOrder"]): HkConstraintSettings {
  return { ...settings, constraintOrder: order };
}

function orderKey(settings: HkConstraintSettings): string {
  return settings.constraintOrder.join("|");
}

/** Più giri: prima la gerarchia scelta, poi varianti che mettono un vincolo davanti. */
export function hkRouteHypothesisVariants(settings: HkConstraintSettings): HkRouteHypothesisVariant[] {
  const variants: HkRouteHypothesisVariant[] = [
    {
      id: "gerarchia",
      title: "La tua gerarchia",
      description:
        "Cerca di rispettare tutti i vincoli. Se due non possono stare insieme, vince quello che hai messo più in alto.",
      settings,
    },
    {
      id: "orari",
      title: "Orari",
      description:
        "Cerca di rispettare tutti i vincoli. Se serve scegliere, tiene prima checkout e check-in.",
      settings: withOrder(
        settings,
        withRankableConstraintOrder(settings.constraintOrder, [
          "checkout",
          "checkin",
          ...rankableConstraintOrder(settings.constraintOrder).filter((id) => id !== "checkout" && id !== "checkin"),
        ]),
      ),
    },
    {
      id: "triade",
      title: "Triade",
      description:
        "Cerca di rispettare tutti i vincoli. Se serve scegliere, tiene prima i livelli triade.",
      settings: withOrder(settings, promoteConstraint(settings.constraintOrder, "triadeCeiling")),
    },
    {
      id: "distanza",
      title: "Distanza",
      description:
        "Cerca di rispettare tutti i vincoli. Se serve scegliere, tiene i giri più corti.",
      settings: withOrder(settings, promoteConstraint(settings.constraintOrder, "travel")),
    },
    {
      id: "carico",
      title: "Carico",
      description:
        "Cerca di rispettare tutti i vincoli. Se serve scegliere, avvicina di più i cleaner alle ore scelte.",
      settings: withOrder(settings, promoteConstraint(settings.constraintOrder, "workloadBalance")),
    },
  ];

  const seen = new Set<string>();
  return variants.filter((variant) => {
    const key = orderKey(variant.settings);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
