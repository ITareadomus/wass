import { useSyncExternalStore } from "react";

let token = 0;
let pendingDate = "";
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function requestOpenNoteOperative(workDate: string) {
  if (!workDate) return;
  pendingDate = workDate;
  token += 1;
  emit();
}

export function noteOperativeOpenDate(): string {
  return pendingDate;
}

export function useNoteOperativeOpenToken(): number {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => token,
    () => 0,
  );
}
