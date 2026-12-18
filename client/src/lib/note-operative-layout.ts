import { useSyncExternalStore } from "react";

export const NOTE_OPERATIVE_DOCK_MIN_WIDTH = 1280;
export const NOTE_OPERATIVE_DOCK_MIN_PX = 320;
export const NOTE_OPERATIVE_DOCK_MAX_PX = 760;
export const NOTE_OPERATIVE_DOCK_DEFAULT_PX = 480;

const LAYOUT_KEY = "note_operative_layout";
const WIDTH_KEY = "note_operative_docked_width";

type NoteOperativeLayout = "floating" | "docked";

let open = false;
let layout: NoteOperativeLayout = readLayout();
let host: HTMLElement | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function readLayout(): NoteOperativeLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "docked" ? "docked" : "floating";
  } catch {
    return "floating";
  }
}

export function readNoteOperativeDockWidth(): number {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(value)) {
      return Math.min(NOTE_OPERATIVE_DOCK_MAX_PX, Math.max(NOTE_OPERATIVE_DOCK_MIN_PX, value));
    }
  } catch {
    /* larghezza di default */
  }
  return NOTE_OPERATIVE_DOCK_DEFAULT_PX;
}

export function writeNoteOperativeDockWidth(width: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(width));
  } catch {
    /* larghezza non persistita */
  }
}

export function setNoteOperativeOpen(next: boolean) {
  if (open === next) return;
  open = next;
  emit();
}

export function setNoteOperativeLayout(next: NoteOperativeLayout) {
  layout = next;
  try {
    localStorage.setItem(LAYOUT_KEY, next);
  } catch {
    /* preferenza non persistita */
  }
  emit();
}

export function registerNoteOperativeDockHost(node: HTMLElement | null) {
  if (host === node) return;
  host = node;
  emit();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useNoteOperativeOpen(): boolean {
  return useSyncExternalStore(subscribe, () => open, () => false);
}

export function useNoteOperativeLayout(): NoteOperativeLayout {
  return useSyncExternalStore(subscribe, () => layout, () => "floating");
}

export function useNoteOperativeDockHost(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => host, () => null);
}

export function useNoteOperativeWideEnough(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(`(min-width: ${NOTE_OPERATIVE_DOCK_MIN_WIDTH}px)`);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(`(min-width: ${NOTE_OPERATIVE_DOCK_MIN_WIDTH}px)`).matches,
    () => true,
  );
}

export function useNoteOperativeDockVisible(): boolean {
  const notesOpen = useNoteOperativeOpen();
  const notesLayout = useNoteOperativeLayout();
  const wide = useNoteOperativeWideEnough();
  return notesOpen && notesLayout === "docked" && wide;
}
