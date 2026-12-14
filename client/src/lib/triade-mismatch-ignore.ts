import { useSyncExternalStore } from "react";

const ignoredDates = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function ignoreTriadeMismatch(workDate: string) {
  if (!workDate || ignoredDates.has(workDate)) return;
  ignoredDates.add(workDate);
  emit();
}

export function useTriadeMismatchIgnored(workDate: string | null | undefined): boolean {
  const key = workDate || "";
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => (key ? ignoredDates.has(key) : false),
    () => false,
  );
}
