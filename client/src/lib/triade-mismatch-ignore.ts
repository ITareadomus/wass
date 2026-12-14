import { useSyncExternalStore } from "react";

const ignored = new Set<string>();
const listeners = new Set<() => void>();

function ignoreKey(workDate: string, cleanerId: number, taskId: number): string {
  return `${workDate}:${cleanerId}:${taskId}`;
}

function emit() {
  listeners.forEach((listener) => listener());
}

export function ignoreTriadeMismatch(workDate: string, cleanerId: number, taskId: number) {
  if (!workDate || !Number.isFinite(cleanerId) || !Number.isFinite(taskId)) return;
  const key = ignoreKey(workDate, cleanerId, taskId);
  if (ignored.has(key)) return;
  ignored.add(key);
  emit();
}

export function useTriadeMismatchIgnored(
  workDate: string | null | undefined,
  cleanerId: number | null | undefined,
  taskId: number | null | undefined,
): boolean {
  const key =
    workDate && cleanerId != null && taskId != null && Number.isFinite(cleanerId) && Number.isFinite(taskId)
      ? ignoreKey(workDate, cleanerId, taskId)
      : "";
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => (key ? ignored.has(key) : false),
    () => false,
  );
}
