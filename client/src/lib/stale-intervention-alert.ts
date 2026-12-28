import { useCallback, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";

/** Da quanti giorni senza interventi parte l'avviso. */
export const STALE_INTERVENTION_DAYS = 15;

const STORAGE_KEY = "wass.staleIntervention.opened";
const MAX_DAYS_KEPT = 30;

function utcDay(ymd: string): number | null {
  const match = String(ymd ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

export function isStaleIntervention(lastIntervention: string | null | undefined, workDate: string): boolean {
  const last = utcDay(lastIntervention ?? "");
  const work = utcDay(workDate);
  if (last == null || work == null) return false;
  return Math.round((work - last) / 86_400_000) >= STALE_INTERVENTION_DAYS;
}

/** Una sola lettura per giornata, condivisa da tutte le card. */
export function useDayLastInterventions(workDate: string, enabled: boolean): Record<string, string> | undefined {
  const { data } = useQuery<Record<string, string>>({
    queryKey: ["/api/day-last-interventions", workDate],
    enabled: enabled && Boolean(workDate),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const response = await fetch(`/api/day-last-interventions?date=${encodeURIComponent(workDate)}`);
      if (!response.ok) throw new Error("ultimi interventi");
      return (await response.json()).lastInterventions ?? {};
    },
  });
  return data;
}

type OpenedByDay = Record<string, string[]>;

let opened: OpenedByDay | null = null;
const listeners = new Set<() => void>();

function readOpened(): OpenedByDay {
  if (opened) return opened;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    opened = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    opened = {};
  }
  return opened as OpenedByDay;
}

function hasOpened(workDate: string, taskId: string): boolean {
  const day = readOpened()[workDate];
  return Array.isArray(day) && day.includes(taskId);
}

/** Il task è stato aperto: smette di lampeggiare e resta il contorno fisso. */
export function markStaleInterventionOpened(workDate: string, taskId: string) {
  if (!workDate || !taskId || hasOpened(workDate, taskId)) return;
  const current = readOpened();
  const day = Array.isArray(current[workDate]) ? current[workDate] : [];
  const next: OpenedByDay = { ...current, [workDate]: [...day, taskId] };
  for (const old of Object.keys(next).sort().slice(0, -MAX_DAYS_KEPT)) {
    if (old !== workDate) delete next[old];
  }
  opened = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* vale comunque per la pagina aperta */
  }
  listeners.forEach((listener) => listener());
}

export function useStaleInterventionOpened(workDate: string, taskId: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  return useSyncExternalStore(subscribe, () => hasOpened(workDate, taskId), () => false);
}
