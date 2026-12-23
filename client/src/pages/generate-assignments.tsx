import { DndContext, MeasuringStrategy } from "@dnd-kit/core";
import { TaskType as Task } from "@shared/schema";
import { assignmentScopeFromWindow } from "@shared/assignment-scope";
import { AlgTestAlgorithmSettingsButton } from "@/components/settings/alg-test-algorithm-settings-dialog";
import {
  isWorkDateHistoricallyLocked,
  isWorkDateInPast,
} from "@shared/work-date-access";
import { HkHypothesisSwitcher } from "@/components/dialogs/hk-hypothesis-switcher";
import { AssignWorkloadDialog } from "@/components/dialogs/assign-workload-dialog";
import type { WorkloadBalanceChoice } from "@shared/workload-balance-choice";
import type { HkHypothesisPickerItem } from "@shared/hk-assignment-hypotheses";
import PriorityColumn from "@/components/drag-drop/priority-column";
import TimelineView from "@/components/timeline/timeline-view";
import MapSection from "@/components/map/map-section";
import { useState, useEffect, useRef, useCallback, createContext, useContext, useMemo, type PointerEvent as ReactPointerEvent } from "react";

const DEBUG = false;
const dlog = (...args: any[]) => DEBUG && console.log(...args);
import { HousekeepingLogisticsSwitch } from "@/components/housekeeping-logistics-switch";
import { NoteOperativeDockSlot, PassaggioConsegneButton } from "@/components/passaggio-consegne-dialog";
import { useNoteOperativeDockVisible } from "@/lib/note-operative-layout";
import {
  ensureProgramPollClock,
  flushProgramPollTick,
  subscribeProgramPoll,
} from "@/lib/program-poll-clock";
import { CalendarIcon, IdCard, Users, RefreshCw, Settings, Search, Map as MapIcon, BarChart3, ChevronUp, ChevronDown, Pin, PinOff } from "lucide-react";
import TaskCardDragOverlay from "@/components/drag-drop/task-card-drag-overlay";
import TimelineFloatingPanel from "@/components/timeline/timeline-floating-panel";
import {
  registerTimelineMapPanelOpener,
  unregisterTimelineMapPanelOpener,
} from "@/lib/timeline-map-panel";
import AssignmentTaskStatisticsPanel, {
  computeAssignmentTaskStatisticsFromTasks,
} from "@/components/stats/assignment-task-statistics";
import {
  getDefaultTimelineFloatingPanel,
  useTimelineFloatingPanel,
} from "@/hooks/use-timeline-floating-panel";
import { Input } from "@/components/ui/input";
import { Link, useLocation } from 'wouter';
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AssignmentLoadingDialog } from "@/components/dialogs/assignment-loading-dialog";
import { cn } from "@/lib/utils";
import { PageViewportCentered } from "@/components/page-viewport-centered";
import { useToast } from "@/hooks/use-toast";
import { isContinuazioneStraordinariaTask, isTaskLocked } from "@/lib/taskValidation";
import {
  DndRemoveZone,
  useAssignmentDnd,
  type DndDropOperation,
  type DndInsertTarget,
} from "@/lib/dnd";
import {
  isHousekeepingTaskCleaned,
  mergeHousekeepingExecutionStatusIntoTasks,
  pickHousekeepingExecutionStatusFields,
} from "@shared/housekeeping-task-execution-status";
import { useHousekeepingExecutionStatusPoll } from "@/hooks/use-housekeeping-execution-status-poll";
import { useAlgorithmAssignEnabled } from "@/lib/algorithm-assign-enabled";

type AdamFingerprint = {
  count: number;
  max_updated_at_unix: number | null;
  signature_xor: number | null;
  signature_sum: string | number | null;
  collab_count: number;
  collab_signature_xor: number | null;
  collab_signature_sum: string | number | null;
};

type AdamRefreshMode = "apt" | "assignments";
type LockedConflictTask = {
  task_id: number;
  logistic_code: number | null;
  locked_reason: string | null;
  currentCleanerId: number | null;
  adamCleanerId: number | null;
};
type AdamRefreshOpts = {
  source?: "auto" | "manual";
  mode?: AdamRefreshMode;
  confirmUnlockLocked?: boolean;
  skipContainersRefresh?: boolean;
};

function fingerprintsDiffer(a: AdamFingerprint, b: AdamFingerprint): boolean {
  return (
    a.count !== b.count ||
    a.max_updated_at_unix !== b.max_updated_at_unix ||
    a.signature_xor !== b.signature_xor ||
    String(a.signature_sum ?? "") !== String(b.signature_sum ?? "") ||
    a.collab_count !== b.collab_count ||
    a.collab_signature_xor !== b.collab_signature_xor ||
    String(a.collab_signature_sum ?? "") !== String(b.collab_signature_sum ?? "")
  );
}

const OFFICE_SCOPE_ENABLED = false;
const HOUSEKEEPING_MAP_LAYOUT_KEY = "housekeeping_map_layout";
const HOUSEKEEPING_DOCKED_MAP_MIN_WIDTH = 1280;
const HOUSEKEEPING_DOCKED_MAP_WIDTH_KEY = "housekeeping_docked_map_width";
const DOCKED_MAP_MIN_PX = 280;
const DOCKED_MAP_MAX_PX = 840;

function readDockedMapWidth(): number {
  try {
    const value = Number(localStorage.getItem(HOUSEKEEPING_DOCKED_MAP_WIDTH_KEY));
    if (Number.isFinite(value)) {
      return Math.min(DOCKED_MAP_MAX_PX, Math.max(DOCKED_MAP_MIN_PX, value));
    }
  } catch {
    /* larghezza di default */
  }
  return 420;
}
const mapLayoutToggleClass =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-md transition-colors hover:bg-accent";

type HousekeepingMapLayout = "floating" | "docked";

function readHousekeepingMapLayout(): HousekeepingMapLayout {
  try {
    return localStorage.getItem(HOUSEKEEPING_MAP_LAYOUT_KEY) === "docked" ? "docked" : "floating";
  } catch {
    return "floating";
  }
}

function useMinWidth(minWidth: number): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(`(min-width: ${minWidth}px)`).matches : true
  );

  useEffect(() => {
    const media = window.matchMedia(`(min-width: ${minWidth}px)`);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [minWidth]);

  return matches;
}

const getDefaultTimelineMapPanel = () => getDefaultTimelineFloatingPanel("right");
const getDefaultTimelineStatsPanel = () =>
  getDefaultTimelineFloatingPanel("right", { width: 320, height: 320 });
type PreAssignedMode = "normal" | "readonly";
const PREASSIGNED_REASON_NORMAL = "preassigned_enable_wass";
const PREASSIGNED_REASON_READONLY = "preassigned_enable_wass_readonly";

interface RawTask {
  task_id: number;
  structure_id: number;
  logistic_code: number;
  client_id: number;
  premium: boolean;
  straordinaria?: boolean;
  address: string;
  apt_code?: string | null;
  lat: string;
  lng: string;
  cleaning_time: number;
  checkin: string;
  checkout: string;
  checkin_time: string | null;
  checkout_time: string | null;
  pax_in: number;
  pax_out: number;
  small_equipment: boolean;
  operation_id: number;
  zone: number;
  reasons?: string[];
  alias?: string;
  confirmed_operation?: boolean;
  customer_reference?: string | number;
  locked?: boolean;
  locked_reason?: string;
  duplicate_group_id?: string;
  duplicate_group_size_active?: number;
  is_duplicate_active?: boolean;
  preAssignedMode?: PreAssignedMode;
}

const normalizeTaskReasons = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const reason of value) {
    const normalized = String(reason ?? "").trim();
    if (!normalized) continue;
    unique.add(normalized);
  }
  return Array.from(unique);
};

const resolvePreAssignedModeFromTask = (task: any): PreAssignedMode | null => {
  const explicit = String(task?.preAssignedMode ?? "").trim().toLowerCase();
  if (explicit === "readonly") return "readonly";
  if (explicit === "normal") return "normal";
  const reasons = normalizeTaskReasons(task?.reasons);
  if (reasons.includes(PREASSIGNED_REASON_READONLY)) return "readonly";
  if (reasons.includes(PREASSIGNED_REASON_NORMAL)) return "normal";
  return null;
};

const isEquivalentStraordinariaTask = (task: any): boolean =>
  Boolean(task?.straordinaria) || isContinuazioneStraordinariaTask(task);

// === HELPERS per gestire id univoco e logisticCode non univoco ===
function getLogisticCode(t: RawTask | Task | null | undefined): string | null {
  if (!t) return null;
  return String(
    (t as any).logisticCode ??
    (t as any).logisticsCode ??
    (t as any).logistic_code ??
    (t as any).name ?? // name è usato come logistic_code in questo progetto
    null
  );
}

function planTimelineGroupMoves(
  currentIds: string[],
  groupIdsInOrder: string[],
  insertAt: number,
): Array<{ taskId: string; toIndex: number }> {
  const groupSet = new Set(groupIdsInOrder);
  const present = groupIdsInOrder.filter((id) => currentIds.includes(id));
  const before = currentIds.slice(0, insertAt).filter((id) => groupSet.has(id)).length;
  const rest = currentIds.filter((id) => !groupSet.has(id));
  const at = Math.max(0, Math.min(rest.length, insertAt - before));
  const targetIndex = new Map(present.map((id, index) => [id, at + index]));
  const cursor = [...currentIds];
  const steps: Array<{ taskId: string; toIndex: number }> = [];

  for (const taskId of present) {
    const target = targetIndex.get(taskId);
    if (target == null || cursor[target] === taskId) continue;
    const from = cursor.indexOf(taskId);
    if (from < 0) continue;
    const [item] = cursor.splice(from, 1);
    const toIndex = Math.max(0, Math.min(target, cursor.length));
    cursor.splice(toIndex, 0, item);
    steps.push({ taskId, toIndex });
  }

  return steps;
}

function getTaskId(t: RawTask | Task | null | undefined): string {
  if (!t) return "";
  return String(
    (t as any).id ??
    (t as any).taskId ??
    (t as any).task_id ??
    ""
  );
}

// DEDUPE per id (non per logisticCode!)
function dedupeById(list: Task[]): Task[] {
  const seen = new Set<string>();
  const out: Task[] = [];
  for (const t of list) {
    const tid = getTaskId(t);
    if (tid && !seen.has(tid)) {
      seen.add(tid);
      out.push(t);
    }
  }
  return out;
}

// Indice per id (1:1)
function indexById(list: Task[]): Map<string, Task> {
  const m = new Map<string, Task>();
  for (const t of list) {
    const tid = getTaskId(t);
    if (tid) m.set(tid, t);
  }
  return m;
}

// Tipo per risposta API timeline (evita inferenza never[] su assignments/cleaners_assignments)
interface TimelineCleanerEntry {
  cleaner: { id: number; name?: string };
  tasks?: Array<{
    task_id: number;
    id?: number;
    logistic_code?: number;
    sequence?: number;
    priority?: string;
    preAssignedMode?: PreAssignedMode;
    reasons?: string[];
  }>;
}
interface TimelineAssignmentEntry {
  task_id: number;
  cleanerId?: number;
  cleaner_id?: number;
  id?: number;
  logistic_code?: number;
  priority?: string;
  preAssignedMode?: PreAssignedMode;
  reasons?: string[];
}
interface TimelineAssignmentsData {
  assignments: TimelineAssignmentEntry[];
  metadata: { date?: string };
  cleaners_assignments: TimelineCleanerEntry[];
}



// MultiSelect Context per gestire selezione multipla task
interface MultiSelectContextType {
  isMultiSelectMode: boolean;
  selectedTasks: Array<{taskId: string; order: number; container?: string}>;
  toggleMode: () => void;
  toggleTask: (taskId: string, container?: string) => void;
  clearSelection: () => void;
  isTaskSelected: (taskId: string) => boolean;
  getTaskOrder: (taskId: string) => number | undefined;
}

const MultiSelectContext = createContext<MultiSelectContextType | null>(null);

export const useMultiSelect = () => {
  const context = useContext(MultiSelectContext);
  if (!context) {
    throw new Error('useMultiSelect must be used within MultiSelectProvider');
  }
  return context;
};

// Helper per ottenere lo username corrente dal localStorage
const getCurrentUsername = (): string => {
  const user = localStorage.getItem("user");
  if (user) {
    try {
      const userData = JSON.parse(user);
      return userData.username || "unknown";
    } catch (e) {
      console.error("Failed to parse user data from localStorage", e);
      return "unknown";
    }
  }
  return "unknown";
};

export default function GenerateAssignments() {
  const algorithmAssignEnabled = useAlgorithmAssignEnabled();
  // Ripristina l'ultima data selezionata da localStorage, altrimenti usa oggi
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const savedDate = localStorage.getItem('selected_work_date');
    if (savedDate) {
      try {
        // Parse formato YYYY-MM-DD
        const [year, month, day] = savedDate.split('-').map(Number);
        const parsedDate = new Date(year, month - 1, day); // month è 0-indexed in JS
        return parsedDate;
      } catch (e) {
        console.error('Errore parsing data salvata:', e);
        return new Date();
      }
    }
    return new Date();
  });

  // Traccia il primo caricamento per evitare reload automatici
  const [isInitialMount, setIsInitialMount] = useState(true);

  // Stato per tracciare se la timeline è in modalità di sola visualizzazione
  const [isTimelineReadOnly, setIsTimelineReadOnly] = useState<boolean>(false);
  const [isOperationalDayStarted, setIsOperationalDayStarted] = useState(false);
  const [isSavingOperationalDay, setIsSavingOperationalDay] = useState(false);
  const isOperationalDayStartedRef = useRef(false);
  const operationalDayToggleInFlightRef = useRef(false);
  const polledOperationalDayDateRef = useRef<string | null>(null);
  isOperationalDayStartedRef.current = isOperationalDayStarted;
  const isWassManualLocked = isTimelineReadOnly || isOperationalDayStarted;

  // Ref per tracciare se è in corso un'operazione di drag-and-drop (useRef per sincronizzazione immediata)
  const isDraggingRef = useRef<boolean>(false);
  const dragTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Preview della posizione di sequenza mentre trascini
  const [dragSequencePreview, setDragSequencePreview] = useState<{ sequenceIndex: number } | null>(null);
  
  // Traccia l'indice valido durante il drag per evitare bug con destination.index
  const [lastValidDragIndex, setLastValidDragIndex] = useState<number | null>(null);
  const lastValidDragIndexRef = useRef<number | null>(null);
  
  // Traccia il cleaner su cui si sta trascinando per posizionare il placeholder
  const [draggingOverCleanerId, setDraggingOverCleanerId] = useState<number | null>(null);
  const [activeDragCleanerId, setActiveDragCleanerId] = useState<number | null>(null);
  /** Nasconde i containers anche se restano task non locked. */
  const [containersManuallyCollapsed, setContainersManuallyCollapsed] = useState(false);
  /** Riapre i containers a mano anche se vuoti o con soli task locked. */
  const [containersForcedOpen, setContainersForcedOpen] = useState(false);

  // Selezione multipla condivisa: accenderla su un container la attiva su tutti.
  const [multiSelectModes, setMultiSelectModes] = useState<{
    early_out: boolean;
    high_priority: boolean;
    low_priority: boolean;
  }>({
    early_out: false,
    high_priority: false,
    low_priority: false
  });
  const [selectedTasks, setSelectedTasks] = useState<Array<{taskId: string; order: number; container: string}>>([]);
  const [isLockingSelected, setIsLockingSelected] = useState(false);
  const [timelineMultiSelectActive, setTimelineMultiSelectActive] = useState(false);
  const [timelineSelectedTasks, setTimelineSelectedTasks] = useState<
    Array<{ taskId: string; order: number; cleanerId: number }>
  >([]);

  // Determina se ALMENO un container ha multi-select attivo
  const isAnyMultiSelectActive = multiSelectModes.early_out || multiSelectModes.high_priority || multiSelectModes.low_priority;

  // Helper functions per multi-select context cross-container
  const toggleMode = useCallback(() => {
    // Toggle globale (attiva/disattiva tutti i container)
    const newState = !isAnyMultiSelectActive;
    if (newState) {
      setTimelineMultiSelectActive(false);
      setTimelineSelectedTasks([]);
    }
    setMultiSelectModes({
      early_out: newState,
      high_priority: newState,
      low_priority: newState
    });
    if (!newState) {
      setSelectedTasks([]);
    }
  }, [isAnyMultiSelectActive]);

  const toggleTask = useCallback((taskId: string, container?: string) => {
    setSelectedTasks(prev => {
      const existing = prev.find(t => t.taskId === taskId);
      if (existing) {
        return prev.filter(t => t.taskId !== taskId);
      } else {
        const maxOrder = prev.length > 0 ? Math.max(...prev.map(t => t.order)) : 0;
        return [...prev, { taskId, order: maxOrder + 1, container: container ?? 'high_priority' }];
      }
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedTasks([]);
    setTimelineSelectedTasks([]);
  }, []);

  const toggleTimelineMultiSelect = useCallback(() => {
    setTimelineMultiSelectActive((prev) => {
      const next = !prev;
      if (next) {
        setMultiSelectModes({
          early_out: false,
          high_priority: false,
          low_priority: false,
        });
        setSelectedTasks([]);
      } else {
        setTimelineSelectedTasks([]);
      }
      return next;
    });
  }, []);

  const toggleTimelineTask = useCallback((taskId: string, cleanerId: number) => {
    if (!Number.isFinite(cleanerId)) return;
    setTimelineSelectedTasks((prev) => {
      const existing = prev.find((task) => task.taskId === taskId);
      if (existing) return prev.filter((task) => task.taskId !== taskId);
      const maxOrder = prev.length > 0 ? Math.max(...prev.map((task) => task.order)) : 0;
      return [...prev, { taskId, order: maxOrder + 1, cleanerId }];
    });
  }, []);

  const isTimelineTaskSelected = useCallback((taskId: string) => {
    return timelineSelectedTasks.some((task) => task.taskId === taskId);
  }, [timelineSelectedTasks]);

  const getTimelineTaskOrder = useCallback((taskId: string) => {
    return timelineSelectedTasks.find((task) => task.taskId === taskId)?.order;
  }, [timelineSelectedTasks]);

  useEffect(() => {
    setTimelineMultiSelectActive(false);
    setTimelineSelectedTasks([]);
  }, [selectedDate]);

  const isTaskSelected = useCallback((taskId: string) => {
    return selectedTasks.some(t => t.taskId === taskId);
  }, [selectedTasks]);

  const getTaskOrder = useCallback((taskId: string) => {
    const task = selectedTasks.find(t => t.taskId === taskId);
    return task?.order;
  }, [selectedTasks]);

  // Lo stato è lo stesso per ogni colonna: la selezione prende task da tutti i container.
  const getContainerMultiSelectState = useCallback((container: 'early_out' | 'high_priority' | 'low_priority') => {
    return {
      isActive: isAnyMultiSelectActive,
      toggleMode,
      selectedTasks,
      toggleTask: (taskId: string) => toggleTask(taskId, container),
      clearSelection,
      isTaskSelected,
      getTaskOrder,
    };
  }, [isAnyMultiSelectActive, toggleMode, selectedTasks, toggleTask, clearSelection, isTaskSelected, getTaskOrder]);

  // Memoizza il context value cross-container
  const multiSelectContextValue: MultiSelectContextType = useMemo(() => ({
    isMultiSelectMode: isAnyMultiSelectActive,
    selectedTasks,
    toggleMode,
    toggleTask,
    clearSelection,
    isTaskSelected,
    getTaskOrder,
  }), [isAnyMultiSelectActive, selectedTasks, toggleMode, toggleTask, clearSelection, isTaskSelected, getTaskOrder]);

  // Salva la data in localStorage ogni volta che cambia (formato locale senza timezone)
  useEffect(() => {
    const year = selectedDate.getFullYear();
    const month = String(selectedDate.getMonth() + 1).padStart(2, '0');
    const day = String(selectedDate.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    localStorage.setItem('selected_work_date', dateStr);
    window.dispatchEvent(new Event("selected-work-date-change"));
  }, [selectedDate]);
  const [earlyOutTasks, setEarlyOutTasks] = useState<Task[]>([]);
  const [highPriorityTasks, setHighPriorityTasks] = useState<Task[]>([]);
  const [lowPriorityTasks, setLowPriorityTasks] = useState<Task[]>([]);

  useEffect(() => {
    const onCancelledLocks = (event: Event) => {
      const detail = (event as CustomEvent<{
        date?: string;
        lockedTaskIds?: number[];
        releasedTaskIds?: number[];
        lockedReasons?: Record<string, string>;
      }>).detail;
      const year = selectedDate.getFullYear();
      const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
      const day = String(selectedDate.getDate()).padStart(2, "0");
      if (!detail || detail.date !== `${year}-${month}-${day}`) return;
      const locked = new Set((detail.lockedTaskIds ?? []).map((id) => Number(id)));
      const released = new Set((detail.releasedTaskIds ?? []).map((id) => Number(id)));
      const reasons = detail.lockedReasons ?? {};
      const apply = (tasks: Task[]) => tasks.map((task) => {
        const id = Number((task as { task_id?: number; id?: string | number }).task_id ?? (task as { id?: string | number }).id);
        if (locked.has(id)) {
          return { ...task, locked: true, locked_reason: reasons[String(id)] || reasons[id as unknown as string] || "Task Annullati" };
        }
        const reason = (task as { locked_reason?: string | null }).locked_reason;
        if (released.has(id) && (reason === "Task Annullati" || reason === "Task doppi")) {
          return { ...task, locked: false, locked_reason: null };
        }
        return task;
      });
      setEarlyOutTasks(apply);
      setHighPriorityTasks(apply);
      setLowPriorityTasks(apply);
      setAllTasksWithAssignments(apply);
    };
    window.addEventListener("wass-cancelled-task-locks", onCancelledLocks);
    return () => window.removeEventListener("wass-cancelled-task-locks", onCancelledLocks);
  }, [selectedDate]);

  // Task assegnati per ogni cleaner (non più usati, le task restano nelle liste originali)
  const [lopezTasks, setLopezTasks] = useState<Task[]>([]);
  const [garciaTasks, setGarciaTasks] = useState<Task[]>([]);
  const [rossiTasks, setRossiTasks] = useState<Task[]>([]);

  // Stato per tracciare tutte le task con le loro assegnazioni
  const [allTasksWithAssignments, setAllTasksWithAssignments] = useState<Task[]>([]);
  const [hkHypotheses, setHkHypotheses] = useState<HkHypothesisPickerItem[]>([]);
  const [previewHypothesisId, setPreviewHypothesisId] = useState<string | null>(null);
  const [applyingHypothesisId, setApplyingHypothesisId] = useState<string | null>(null);

  // Stato per la ricerca di task
  const [searchTask, setSearchTask] = useState("");
  const [mapLayout, setMapLayoutState] = useState<HousekeepingMapLayout>(readHousekeepingMapLayout);
  const [dockedMapWidth, setDockedMapWidth] = useState(readDockedMapWidth);
  const isWideEnoughForDockedMap = useMinWidth(HOUSEKEEPING_DOCKED_MAP_MIN_WIDTH);
  const useDockedMap = mapLayout === "docked" && isWideEnoughForDockedMap;
  const notesDockVisible = useNoteOperativeDockVisible();
  const timelineMapPanel = useTimelineFloatingPanel("right", getDefaultTimelineMapPanel);
  const timelineStatsPanel = useTimelineFloatingPanel("right", getDefaultTimelineStatsPanel);

  const setMapLayout = useCallback((next: HousekeepingMapLayout) => {
    setMapLayoutState(next);
    try {
      localStorage.setItem(HOUSEKEEPING_MAP_LAYOUT_KEY, next);
    } catch {
      /* preferenza non persistita */
    }
    timelineMapPanel.setIsOpen(true);
    if (next === "floating") timelineStatsPanel.setIsOpen(false);
  }, [timelineMapPanel.setIsOpen, timelineStatsPanel.setIsOpen]);

  const toggleStatistics = useCallback(() => {
    timelineStatsPanel.setIsOpen(!timelineStatsPanel.isOpen);
  }, [timelineStatsPanel.isOpen, timelineStatsPanel.setIsOpen]);

  const toggleMap = useCallback(() => {
    timelineMapPanel.setIsOpen(!timelineMapPanel.isOpen);
  }, [timelineMapPanel.isOpen, timelineMapPanel.setIsOpen]);

  const dockedMapVisible = useDockedMap && timelineMapPanel.isOpen;
  const dockedMapWasVisible = useRef(false);
  useEffect(() => {
    if (dockedMapVisible) timelineStatsPanel.setIsOpen(true);
    else if (dockedMapWasVisible.current) timelineStatsPanel.setIsOpen(false);
    dockedMapWasVisible.current = dockedMapVisible;
  }, [dockedMapVisible, timelineStatsPanel.setIsOpen]);

  const resizeDockedMap = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = dockedMapWidth;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        DOCKED_MAP_MAX_PX,
        Math.max(DOCKED_MAP_MIN_PX, startWidth - (moveEvent.clientX - startX))
      );
      setDockedMapWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDockedMapWidth((width) => {
        try {
          localStorage.setItem(HOUSEKEEPING_DOCKED_MAP_WIDTH_KEY, String(width));
        } catch {
          /* larghezza non persistita */
        }
        return width;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [dockedMapWidth]);

  useEffect(() => {
    registerTimelineMapPanelOpener(() => timelineMapPanel.setIsOpen(true));
    return unregisterTimelineMapPanelOpener;
  }, [timelineMapPanel.setIsOpen]);

  // Stato per highlight task da mappa (doppio click su pallino grigio)
  const [containerHighlightTaskId, setContainerHighlightTaskId] = useState<string | null>(null);
  const containerHighlightRef = useRef<string | null>(null);

  // Polling per containerHighlightTaskId dalla mappa
  useEffect(() => {
    const checkContainerHighlight = setInterval(() => {
      const newHighlight = (window as any).containerHighlightTaskId ?? null;
      if (newHighlight !== containerHighlightRef.current) {
        containerHighlightRef.current = newHighlight;
        setContainerHighlightTaskId(newHighlight);
      }
    }, 200);

    return () => clearInterval(checkContainerHighlight);
  }, []);

  // Stato per tracciare modifiche non salvate
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Stato per tracciare se un drag&drop è in corso
  const [isLoadingDragDrop, setIsLoadingDragDrop] = useState(false);
  const [isDraggingTimelineTask, setIsDraggingTimelineTask] = useState(false);

  // Stati di caricamento
  const [isExtracting, setIsExtracting] = useState(true);
  const [extractionStep, setExtractionStep] = useState<string>("Inizializzazione...");
  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isTransferringToAdam, setIsTransferringToAdam] = useState(false);
  const [lastSavedTimestamp, setLastSavedTimestamp] = useState<string | null>(null); // Renamed from lastSavedAssignment
  const { toast } = useToast();
  const [location] = useLocation();
  const scopeValue = useMemo(() => {
    const detected = assignmentScopeFromWindow();
    if (!OFFICE_SCOPE_ENABLED && detected === "office") return "housekeeping";
    return detected;
  }, [location]);
  const isOfficeScope = scopeValue === "office";
  const isAlgTest = scopeValue === "alg-test";
  const withScope = useCallback((url: string) => {
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}scope=${scopeValue}`;
  }, [scopeValue]);
  const [preassignedAnimatedTaskIds, setPreassignedAnimatedTaskIds] = useState<Set<string>>(new Set());
  const preassignedReplayByDateRef = useRef<Set<string>>(new Set());

  const replayPreassignedTasks = useCallback((dateStr: string, tasks: Task[]) => {
    if (preassignedReplayByDateRef.current.has(dateStr)) return;
    const preassignedOnTimeline = tasks.filter((task) => {
      const assignedCleaner = Number((task as any).assignedCleaner ?? (task as any).cleanerId);
      if (!Number.isFinite(assignedCleaner)) return false;
      return resolvePreAssignedModeFromTask(task) !== null;
    });
    if (preassignedOnTimeline.length === 0) return;

    preassignedReplayByDateRef.current.add(dateStr);
    const animatedIds = new Set<string>(
      preassignedOnTimeline.map((task) =>
        String((task as any).id ?? (task as any).task_id ?? (task as any).name ?? "")
      )
    );
    setPreassignedAnimatedTaskIds(animatedIds);
    window.setTimeout(() => setPreassignedAnimatedTaskIds(new Set()), 4000);

    const readonlyCount = preassignedOnTimeline.filter(
      (task) => resolvePreAssignedModeFromTask(task) === "readonly"
    ).length;
    const normalCount = preassignedOnTimeline.length - readonlyCount;
    const maxSingleToasts = 5;
    for (let i = 0; i < Math.min(preassignedOnTimeline.length, maxSingleToasts); i++) {
      const task = preassignedOnTimeline[i];
      const mode = resolvePreAssignedModeFromTask(task) === "readonly" ? "readonly" : "normal";
      const cleanerId = Number((task as any).assignedCleaner ?? (task as any).cleanerId);
      window.setTimeout(() => {
        toast({
          title: "Task pre-assegnata in timeline",
          description: `Task ${(task as any).name} auto-collocata sul cleaner ${cleanerId}${mode === "readonly" ? " (readonly)" : ""}`,
          variant: "success",
          duration: 2500,
        });
      }, i * 180);
    }
    if (preassignedOnTimeline.length > maxSingleToasts) {
      window.setTimeout(() => {
        toast({
          title: "Task pre-assegnate caricate",
          description: `${preassignedOnTimeline.length} task ripristinate (${normalCount} normali, ${readonlyCount} readonly)`,
          variant: "success",
          duration: 3500,
        });
      }, maxSingleToasts * 180);
    }
  }, [toast]);

  useEffect(() => {
    if (scopeValue === "alg-test") return;
    localStorage.setItem("assignments_scope", scopeValue);
  }, [scopeValue]);

  // Nuova variabile di stato per gestire il caricamento generale
  const [isLoading, setIsLoading] = useState(false);
  
  // Stati per pulsanti Assegna e Refresh Containers
  const [isAssigning, setIsAssigning] = useState(false);
  const [workloadDialogOpen, setWorkloadDialogOpen] = useState(false);
  const [pendingWorkload, setPendingWorkload] = useState<WorkloadBalanceChoice | null>(null);
  const [triadeBlockMessage, setTriadeBlockMessage] = useState<string | null>(null);
  const [isRefreshingContainers, setIsRefreshingContainers] = useState(false);
  const isRefreshingContainersRef = useRef(false);
  const tasksLoadSeqRef = useRef(0);
  const [showAdamRefreshDialog, setShowAdamRefreshDialog] = useState(false);
  const [isRegeneratingAlgTest, setIsRegeneratingAlgTest] = useState(false);
  const [showAlgTestRegenerateDialog, setShowAlgTestRegenerateDialog] = useState(false);
  const [showUnlockConfirmDialog, setShowUnlockConfirmDialog] = useState(false);
  const [pendingLockedTasks, setPendingLockedTasks] = useState<LockedConflictTask[]>([]);
  const [adamRefreshMode, setAdamRefreshMode] = useState<AdamRefreshMode>("apt");
  const [pendingRefreshMode, setPendingRefreshMode] = useState<AdamRefreshMode>("assignments");
  // Polling fingerprint ADAM. Giornata spenta: auto-sync solo containers.
  // Giornata accesa: auto-sync delle assegnazioni.
  const adamBaselineRef = useRef<AdamFingerprint | null>(null);
  const [hasAdamUpdates, setHasAdamUpdates] = useState(false);
  const hasAdamUpdatesRef = useRef(false);
  const autoAdamSyncBlockedRef = useRef(false);
  const pendingForcedAdamSyncRef = useRef(false);
  const runAdamContainersRefreshRef = useRef<(opts?: AdamRefreshOpts) => Promise<void>>(
    async () => {}
  );
  const adamRefreshTailRef = useRef<Promise<void>>(Promise.resolve());
  const assignmentsFollowUpRef = useRef(false);

  autoAdamSyncBlockedRef.current =
    isAssigning ||
    isExtracting ||
    isLoadingTasks ||
    isLoading ||
    isLoadingDragDrop ||
    isTimelineReadOnly ||
    isTransferringToAdam ||
    isConfirming ||
    isDraggingTimelineTask;

  const fetchAdamFingerprint = useCallback(async (workDate: string): Promise<AdamFingerprint | null> => {
    try {
      const r = await fetch(withScope(`/api/adam/housekeeping/fingerprint?date=${encodeURIComponent(workDate)}`), {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" }
      });
      if (!r.ok) return null;
      const data = await r.json();
      if (!data?.success) return null;
      return {
        count: Number(data.count ?? 0),
        max_updated_at_unix: data.max_updated_at_unix !== null && data.max_updated_at_unix !== undefined ? Number(data.max_updated_at_unix) : null,
        signature_xor: data.signature_xor !== null && data.signature_xor !== undefined ? Number(data.signature_xor) : null,
        signature_sum: data.signature_sum ?? null,
        collab_count: Number(data.collab_count ?? 0),
        collab_signature_xor: data.collab_signature_xor !== null && data.collab_signature_xor !== undefined ? Number(data.collab_signature_xor) : null,
        collab_signature_sum: data.collab_signature_sum ?? null,
      };
    } catch {
      return null;
    }
  }, [withScope]);

  const fetchOperationalDay = useCallback(async (workDate: string): Promise<boolean | null> => {
    try {
      const r = await fetch(withScope(`/api/operational-day?date=${encodeURIComponent(workDate)}`), {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
      });
      if (!r.ok) return null;
      const data = await r.json();
      if (!data?.success) return null;
      return Boolean(data.started);
    } catch {
      return null;
    }
  }, [withScope]);

  const tryAutoAdamSync = useCallback(() => {
    const forced = pendingForcedAdamSyncRef.current;
    const dayOn = isOperationalDayStartedRef.current;
    if (!forced && !hasAdamUpdatesRef.current) return;
    if (isRefreshingContainersRef.current || isDraggingRef.current) return;
    if (autoAdamSyncBlockedRef.current) return;
    pendingForcedAdamSyncRef.current = false;
    // Pianificazione: solo containers, così i task già in timeline restano.
    // Giornata accesa: specchio completo delle assegnazioni ADAM.
    const mode = dayOn || forced ? "assignments" : "apt";
    void runAdamContainersRefreshRef.current({ source: "auto", mode });
  }, []);

  const handleOperationalDayToggle = useCallback(
    async (started: boolean) => {
      if (isTimelineReadOnly || isSavingOperationalDay) return;
      const dateStr = format(selectedDate, "yyyy-MM-dd");
      const previous = isOperationalDayStarted;
      operationalDayToggleInFlightRef.current = true;
      isOperationalDayStartedRef.current = started;
      setIsOperationalDayStarted(started);
      setIsSavingOperationalDay(true);
      try {
        const response = await fetch(withScope("/api/operational-day"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: dateStr, scope: scopeValue, started }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data?.success) {
          throw new Error(data?.error || "Impossibile aggiornare la giornata operativa");
        }
        const confirmed = Boolean(data.started);
        isOperationalDayStartedRef.current = confirmed;
        setIsOperationalDayStarted(confirmed);
        if (confirmed) {
          pendingForcedAdamSyncRef.current = true;
          if (typeof (window as any).reloadAllTasks === "function") {
            await (window as any).reloadAllTasks();
          }
          if (typeof (window as any).reloadTimelineRoster === "function") {
            await (window as any).reloadTimelineRoster();
          }
          await runAdamContainersRefreshRef.current({
            source: "manual",
            mode: "assignments",
          });
          pendingForcedAdamSyncRef.current = false;
        } else {
          pendingForcedAdamSyncRef.current = false;
        }
        if (typeof (window as any).reloadTimelineRoster === "function") {
          await (window as any).reloadTimelineRoster();
        }
        window.dispatchEvent(new CustomEvent("refresh-selected-cleaners"));
      } catch (error: any) {
        isOperationalDayStartedRef.current = previous;
        setIsOperationalDayStarted(previous);
        toast({
          variant: "destructive",
          title: "Errore",
          description: error?.message || "Impossibile aggiornare la giornata operativa",
        });
      } finally {
        operationalDayToggleInFlightRef.current = false;
        setIsSavingOperationalDay(false);
      }
    },
    [
      isTimelineReadOnly,
      isSavingOperationalDay,
      selectedDate,
      isOperationalDayStarted,
      withScope,
      scopeValue,
      toast,
      tryAutoAdamSync,
    ]
  );

  // Polling fingerprint ADAM. Lo stesso tick avvia subito anche il polling logistica.
  useEffect(() => {
    adamBaselineRef.current = null;
    hasAdamUpdatesRef.current = false;
    setHasAdamUpdates(false);
    pendingForcedAdamSyncRef.current = false;

    let stopped = false;
    let inFlight = false;
    const workDate = format(selectedDate, "yyyy-MM-dd");
    if (polledOperationalDayDateRef.current !== workDate) {
      polledOperationalDayDateRef.current = workDate;
      isOperationalDayStartedRef.current = false;
      setIsOperationalDayStarted(false);
    }

    const poll = () => {
      if (stopped || inFlight) return;
      if (document.visibilityState !== "visible") return;

      inFlight = true;
      void (async () => {
        try {
          const [fp, started] = await Promise.all([
            fetchAdamFingerprint(workDate),
            operationalDayToggleInFlightRef.current
              ? Promise.resolve<boolean | null>(null)
              : fetchOperationalDay(workDate),
          ]);
          if (stopped) return;

          if (started !== null && started !== isOperationalDayStartedRef.current) {
            isOperationalDayStartedRef.current = started;
            setIsOperationalDayStarted(started);
          }

          if (!fp) return;

          // Prima lettura: baseline senza sync
          if (!adamBaselineRef.current) {
            adamBaselineRef.current = fp;
            hasAdamUpdatesRef.current = false;
            setHasAdamUpdates(false);
            return;
          }

          if (fingerprintsDiffer(fp, adamBaselineRef.current)) {
            hasAdamUpdatesRef.current = true;
            setHasAdamUpdates(true);
          }
          if (hasAdamUpdatesRef.current) {
            tryAutoAdamSync();
          }
        } finally {
          inFlight = false;
        }
      })();
    };

    ensureProgramPollClock();
    const unsubscribe = subscribeProgramPoll(poll);
    flushProgramPollTick();

    return () => {
      stopped = true;
      unsubscribe();
    };
  }, [selectedDate, fetchAdamFingerprint, fetchOperationalDay, tryAutoAdamSync]);

  useEffect(() => {
    tryAutoAdamSync();
  }, [
    hasAdamUpdates,
    isOperationalDayStarted,
    isAssigning,
    isExtracting,
    isLoadingTasks,
    isLoading,
    isLoadingDragDrop,
    isRefreshingContainers,
    isTimelineReadOnly,
    isTransferringToAdam,
    isConfirming,
    isDraggingTimelineTask,
    tryAutoAdamSync,
  ]);

  const hasTimelineAssignments = allTasksWithAssignments.some((task) => {
    const assigned = Number((task as any).assignedCleaner ?? (task as any).cleanerId);
    return Number.isFinite(assigned);
  });

  useHousekeepingExecutionStatusPoll({
    workDate: format(selectedDate, "yyyy-MM-dd"),
    enabled: !isExtracting && !isOfficeScope && !isAlgTest && hasTimelineAssignments,
    isPaused: () =>
      isDraggingRef.current || isLoadingDragDrop || isRefreshingContainers,
    buildUrl: (workDate) =>
      withScope(`/api/timeline/execution-status?date=${encodeURIComponent(workDate)}`),
    onStatuses: (statuses) => {
      setAllTasksWithAssignments((prev) => {
        const { tasks, changed } = mergeHousekeepingExecutionStatusIntoTasks(
          prev,
          statuses
        );
        return changed ? tasks : prev;
      });
    },
  });

  // Callback per notificare modifiche dopo movimenti task
  const handleTaskMoved = useCallback(() => {
    setHasUnsavedChanges(true);
  }, []);

  // Funzione per caricare assegnazioni salvate da Object Storage
  const loadSavedAssignments = async (date: Date) => {
    try {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${day}`;

      const response = await fetch('/api/load-saved-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: dateStr, scope: scopeValue })
      });

      if (!response.ok) {
        throw new Error('Errore durante il caricamento delle assegnazioni');
      }

      const result = await response.json();

      if (result.found) {
        console.log("✅ Assegnazioni salvate caricate:", result.filename);
        // Salva la data e ora formattate in localStorage per mostrarlo nella timeline
        const displayDateTime = result.formattedDateTime || result.filename;
        localStorage.setItem('last_saved_assignment', displayDateTime);
        setLastSavedTimestamp(displayDateTime);

        // CRITICAL: Quando carichiamo assegnazioni salvate, NON ci sono modifiche
        setHasUnsavedChanges(false);

        // CRITICAL: Verifica e aggiorna la data nella timeline dopo il caricamento
        const timelineResponse = await fetch(withScope(`/api/timeline?date=${dateStr}`), {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' }
        });

        if (timelineResponse.ok) {
          const timelineData = await timelineResponse.json();
          if (timelineData.metadata?.date !== dateStr) {
            console.log(`🔄 Aggiornamento data in timeline da ${timelineData.metadata?.date} a ${dateStr}`);
            // La data verrà aggiornata dal backend al prossimo salvataggio
          }
        }

        // CRITICAL: Forza il refresh della timeline per mostrare i cleaners con task
        if ((window as any).loadTimelineCleaners) {
          console.log("🔄 Ricaricamento timeline cleaners dopo caricamento assegnazioni salvate...");
          await (window as any).loadTimelineCleaners();
        }

        return true;
      } else {
        console.log("ℹ️ Nessuna assegnazione salvata per questa data");
        localStorage.removeItem('last_saved_assignment');
        setLastSavedTimestamp(null);
        return false;
      }
    } catch (error) {
      console.error("Errore nel caricamento delle assegnazioni salvate:", error);
      setLastSavedTimestamp(null);
      return false;
    }
  };

  // Orchestratore centralizzato per refresh assegnazioni
  const refreshAssignments = async (
    trigger: "initial" | "date-change" | "manual" | "manual-refresh",
    date: Date = selectedDate
  ) => {
    console.log(`🔄 refreshAssignments chiamato con trigger: "${trigger}"`);

    // Mostra il loader globale solo quando serve davvero
    const shouldShowGlobalLoader =
      trigger === "initial" ||
      trigger === "date-change" ||
      trigger === "manual-refresh";

    if (shouldShowGlobalLoader) {
      setIsLoading(true);
    }

    try {
      if (trigger === "manual" || trigger === "manual-refresh") {
        // Refresh manuale dopo drag-and-drop: solo reload file, NO auto-load, NO extractData
        // silent=true per "manual" (DnD) per evitare schermata di caricamento
        const isSilent = trigger === "manual";
        dlog('📂 Refresh manuale - solo reload file JSON (preserva timeline.json)', { silent: isSilent });
        await loadTasks(true, isSilent);
        return;
      }

      // Per initial e date-change, esegui auto-load completo
      await checkAndAutoLoadSavedAssignments(date);
    } catch (error) {
      console.error("Errore durante refreshAssignments:", error);
    } finally {
      if (shouldShowGlobalLoader) {
        setIsLoading(false);
      }
    }
  };

  // Listener per evento refresh-assignments (es. dopo dissoluzione collaborazione)
  useEffect(() => {
    const handleRefreshAssignments = () => {
      console.log("🔄 Ricevuto evento refresh-assignments, ricarico dati...");
      refreshAssignments("manual");
    };
    
    window.addEventListener('refresh-assignments', handleRefreshAssignments);
    return () => window.removeEventListener('refresh-assignments', handleRefreshAssignments);
  }, []);

  // Funzione per controllare e caricare automaticamente assegnazioni salvate
  const checkAndAutoLoadSavedAssignments = async (date: Date) => {
    try {
      setIsExtracting(true);
      setExtractionStep("Caricamento dati...");

      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${day}`;

      // CRITICAL: Calcola se la data è passata, presente o futura
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const targetDate = new Date(date);
      targetDate.setHours(0, 0, 0, 0);
      const isPastDate = isWorkDateInPast(date);
      const isCurrentDate = targetDate.getTime() === today.getTime();
      // La prova lavora su una copia PostgreSQL: anche un giorno passato si può caricare e usare.
      const pastLocked = scopeValue !== "alg-test" && isWorkDateHistoricallyLocked(date);

      // CRITICAL: Verifica SE esistono assegnazioni salvate per questa data
      const checkResponse = await fetch('/api/check-saved-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: dateStr, scope: scopeValue })
      });

      const checkResult = await checkResponse.json();

      if (checkResult.found) {
        // Per TUTTE le date con salvataggio esistente: carica automaticamente
        // CRITICAL: Salva il timestamp PRIMA di caricare per evitare loop infiniti
        const savedKey = `last_saved_${dateStr}`;
        localStorage.setItem(savedKey, checkResult.lastSavedTimestamp || dateStr);

        const dateType = isPastDate ? "data passata" : (isCurrentDate ? "data corrente" : "data futura");
        console.log(`📥 Auto-caricamento assegnazioni salvate per ${dateStr} (${dateType})`);
        setExtractionStep("Caricamento assegnazioni salvate...");

        // Carica automaticamente i dati salvati
        const loadResponse = await fetch('/api/load-saved-assignments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: dateStr, scope: scopeValue })
        });

        const loadResult = await loadResponse.json();

        if (loadResult.success && loadResult.found) {
          console.log(`✅ Assegnazioni salvate caricate automaticamente per ${dateStr}`);
          setLastSavedTimestamp(checkResult.formattedDateTime || null);

          // CRITICAL: Verifica che la timeline sia valida prima di caricare
          const timelineCheckResponse = await fetch(withScope(`/api/timeline?date=${dateStr}`), {
            cache: 'no-store',
            headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' }
          });

          if (!timelineCheckResponse.ok) {
            console.error("❌ Errore nel caricamento della timeline da /api/timeline");
            toast({
              title: "Errore",
              description: "Impossibile caricare la timeline, riprova tra qualche secondo",
              variant: "destructive",
              duration: 5000
            });
            setIsExtracting(false);
            return;
          }

          // Ricarica i task per mostrare i dati aggiornati
          console.log("⏳ Caricamento task in corso (includerà recalcolo tempi)...");
          await loadTasks(true);
          
          // CRITICAL: Attendi che il server finisca il recalcolo dei tempi
          // Questo è necessario perché il POST /api/load-saved-assignments nel backend
          // chiama il POST /api/timeline che ricalcola i travel_time
          console.log("⏳ Attendendo completamento recalcolo tempi dal server...");
          await new Promise(resolve => setTimeout(resolve, 500));

          // SOLO date passate sono READ-ONLY, tutte le altre (corrente e future) sono EDITABILI
          const toastMessage = isPastDate
            ? "📥 Assegnazioni caricate (sola lettura)"
            : "📥 Assegnazioni caricate (modificabili)";

          const toastDescription = isPastDate
            ? `Ultime assegnazioni salvate il ${checkResult.formattedDateTime || dateStr}`
            : `Ultime assegnazioni salvate il ${checkResult.formattedDateTime || dateStr}`;

          toast({
            variant: "success",
            title: toastMessage,
            description: toastDescription,
            duration: 3000
          });

          // Imposta timeline in modalità read-only SOLO per date passate
          setIsTimelineReadOnly(pastLocked);
          if (pastLocked) {
            console.log("🔒 Timeline impostata in modalità READ-ONLY (data passata)");
          } else {
            console.log("✏️ Timeline impostata in modalità EDITABILE (data corrente/futura con salvataggio)");
          }

          // Ricarica la timeline UI e aspetta che il rendering sia completato
          if ((window as any).loadTimelineCleaners) {
            console.log("🔄 Ricaricamento timeline cleaners dopo auto-load...");
            setExtractionStep("⏳ Generazione visualizzazione travel time...");
            await new Promise<void>(resolve => {
              (window as any).loadTimelineCleaners(() => {
                console.log("✅ Timeline cleaners caricati e renderizzati");
                resolve();
              });
            });
          }

          // CRITICAL: Dopo aver caricato assegnazioni salvate, NON ci sono modifiche
          setHasUnsavedChanges(false);

          setExtractionStep("✅ Timeline pronta!");
          await new Promise(resolve => setTimeout(resolve, 100));
          setIsExtracting(false);
        } else {
          // Caricamento fallito = nessun salvataggio disponibile
          if (pastLocked) {
            console.log("📭 Data passata senza salvataggi disponibili - mostro container in sola lettura");
            setIsTimelineReadOnly(true);
          } else {
            console.log("📭 Data corrente/futura senza salvataggi disponibili - modalità EDITABILE");
            setIsTimelineReadOnly(false);
          }
          await extractData(date);
        }
      } else {
        // NON esistono assegnazioni salvate in Object Storage
        console.log("ℹ️ Nessuna assegnazione salvata in Object Storage per", dateStr);

        // I contenitori già presenti in PostgreSQL vanno mostrati.
        // L'estrazione da ADAM li sostituirebbe con i task del database esterno.
        try {
          const containersResponse = await fetch(withScope(`/api/containers?date=${dateStr}`), {
            cache: "no-store",
            headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
          });
          if (containersResponse.ok) {
            const containersData = await containersResponse.json();
            const totalTasks = Number(containersData?.summary?.total_tasks ?? 0);
            if (totalTasks > 0) {
              if (scopeValue === "alg-test") {
                console.log(`📦 ${totalTasks} task già nei contenitori per ${dateStr}, allineo i pre-assegnati`);
                await extractData(date);
                return;
              }
              console.log(`📦 ${totalTasks} task già nei contenitori per ${dateStr}`);
              await loadTasks(true);
              setIsTimelineReadOnly(pastLocked);
              setHasUnsavedChanges(false);
              setExtractionStep("Task caricati!");
              setIsExtracting(false);
              return;
            }
          }
        } catch (err) {
          console.log("Contenitori non disponibili, procedo con il flusso normale", err);
        }

        // Verifica se esiste timeline locale (da DB)
        try {
          const timelineResponse = await fetch(withScope(`/api/timeline?date=${dateStr}`), {
            cache: 'no-store',
            headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' }
          });

          if (timelineResponse.ok) {
            const timelineData = await timelineResponse.json();
            const hasLocalAssignments = timelineData.cleaners_assignments?.length > 0;

            if (hasLocalAssignments && timelineData.metadata?.date === dateStr) {
              console.log("✅ Timeline esistente con assegnazioni - mantieni senza resettare");

              // Carica solo i task senza estrarre
              await loadTasks(true);
              setExtractionStep("Dati caricati!");
              await new Promise(resolve => setTimeout(resolve, 100));
              setIsExtracting(false);
              return;
            }
          }
        } catch (err) {
          console.log("Timeline non trovata o vuota, procedo con estrazione");
        }

        // SOLO date STRETTAMENTE passate sono read-only
        if (pastLocked) {
          console.log("🔒 Data passata senza assegnazioni salvate - NESSUNA ESTRAZIONE");
          setIsTimelineReadOnly(true);

          // NON estrarre dati per date passate - mostra solo messaggio
          toast({
            title: "Nessun dato disponibile",
            description: `Non ci sono assegnazioni salvate per il ${format(date, "dd/MM/yyyy", { locale: it })}`,
            variant: "default",
            duration: 5000,
          });

          // Imposta stati vuoti
          setEarlyOutTasks([]);
          setHighPriorityTasks([]);
          setLowPriorityTasks([]);
          setAllTasksWithAssignments([]);
          setExtractionStep("Nessun dato per questa data");
          setIsExtracting(false);
        } else {
          console.log("✏️ Data presente/futura - modalità EDITABILE, estrazione dati...");
          setIsTimelineReadOnly(false);
          await extractData(date);
        }
      }
    } catch (error) {
      console.error("Errore nella verifica assegnazioni salvate:", error);

      // Fallback SOLO per date NON passate
      if (scopeValue === "alg-test" || !isWorkDateHistoricallyLocked(date)) {
        console.log("Fallback: estrazione per data presente/futura (o passata in development)");
        await extractData(date);
      } else {
        console.log("Fallback: data passata, nessuna estrazione");
        setIsTimelineReadOnly(true);
        setIsExtracting(false);
      }
    }
  };


  // Funzione per estrarre i dati dal database (quando NON esistono assegnazioni salvate)
  const extractData = async (date?: Date) => {
    try {
      setIsExtracting(true);
      setExtractionStep("Estrazione dati dal database...");

      const dateToProcess = date || selectedDate;
      const year = dateToProcess.getFullYear();
      const month = String(dateToProcess.getMonth() + 1).padStart(2, '0');
      const day = String(dateToProcess.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${day}`;

      console.log("Estrazione dati per data:", dateStr);

      // Ottieni username corrente
      const currentUsername = getCurrentUsername();

      const response = await fetch('/api/extract-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: dateStr, created_by: currentUsername, scope: scopeValue })
      });

      if (!response.ok) {
        throw new Error('Errore durante l\'estrazione dei dati');
      }

      const result = await response.json();
      console.log("Estrazione completata:", result);

      setExtractionStep("Caricamento task...");
      await loadTasks();

      setExtractionStep("Task caricati!");

      // CRITICAL: Dopo estrazione nuovi dati, NON ci sono modifiche da salvare
      setHasUnsavedChanges(false);

      setIsExtracting(false);
    } catch (error) {
      console.error("Errore nell'estrazione:", error);
      setExtractionStep("Errore durante l'estrazione. Caricamento task esistenti...");
      await loadTasks();
      setIsExtracting(false);
    }
  };

  // Traccia se è un reload o un cambio data effettivo
  const prevDateRef = useRef<string | null>(null);

  useEffect(() => {
    const currentDateStr = format(selectedDate, 'yyyy-MM-dd');
    const consumeConvocationsRefreshRequest = () => {
      try {
        const raw = sessionStorage.getItem("refreshAssignmentsAfterConvocations");
        if (!raw) return false;

        const request = JSON.parse(raw);
        if (request?.date !== currentDateStr || request?.scope !== scopeValue) return false;

        sessionStorage.removeItem("refreshAssignmentsAfterConvocations");
        return true;
      } catch {
        sessionStorage.removeItem("refreshAssignmentsAfterConvocations");
        return false;
      }
    };

    const isDateChange = prevDateRef.current !== null && prevDateRef.current !== currentDateStr;

    if (isDateChange) {
      prevDateRef.current = currentDateStr;
      refreshAssignments("date-change", selectedDate);
      return;
    }

    // Al primo mount, carica i dati
    if (isInitialMount) {
      const shouldForceRefreshAfterConvocations = consumeConvocationsRefreshRequest();
      console.log(
        shouldForceRefreshAfterConvocations
          ? `📅 Initial mount dopo convocazioni - refresh forzato`
          : `📅 Initial mount - trigger: "initial"`
      );
      refreshAssignments(
        shouldForceRefreshAfterConvocations ? "manual-refresh" : "initial",
        selectedDate
      );
      setIsInitialMount(false);
      prevDateRef.current = currentDateStr;
    }
  }, [selectedDate, isInitialMount]);

  const loadedScopeRef = useRef(scopeValue);
  useEffect(() => {
    if (loadedScopeRef.current === scopeValue) return;
    loadedScopeRef.current = scopeValue;
    setEarlyOutTasks([]);
    setHighPriorityTasks([]);
    setLowPriorityTasks([]);
    setAllTasksWithAssignments([]);
    refreshAssignments("initial", selectedDate);
  }, [scopeValue]);

  // Funzione per convertire cleaning_time (minuti) in formato ore.minuti
  const formatDuration = (minutes: number): string => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${hours}.${mins.toString().padStart(2, '0')}`;
  };

  // Funzione per convertire un task raw in Task
  const convertRawTask = (rawTask: RawTask, priority: string): Task => {
    const convertedTask: Task & {
      duplicate_group_id?: string;
      duplicate_group_size_active?: number;
      is_duplicate_active?: boolean;
      preAssignedMode?: PreAssignedMode;
    } = {
      id: rawTask.task_id.toString(),
      name: rawTask.logistic_code?.toString() || 'N/A',
      alias: rawTask.alias,
      type: (rawTask as any).customer_name || `Client ${rawTask.client_id}`,
      duration: formatDuration(rawTask.cleaning_time || 0),
      priority: priority as any,
      assignedTo: null,
      status: "pending",
      scheduledTime: null,
      address: rawTask.address,
      apt_code: rawTask.apt_code != null ? String(rawTask.apt_code).trim() || undefined : undefined,
      lat: rawTask.lat,
      lng: rawTask.lng,
      premium: rawTask.premium,
      straordinaria:
        rawTask.straordinaria ??
        (rawTask as any).is_straordinaria ??
        isContinuazioneStraordinariaTask(rawTask),
      confirmed_operation: rawTask.confirmed_operation,
      checkout_date: (rawTask as any).checkout_date,
      checkout_time: rawTask.checkout_time,
      checkin_date: (rawTask as any).checkin_date,
      checkin_time: rawTask.checkin_time,
      pax_in: rawTask.pax_in,
      pax_out: rawTask.pax_out,
      operation_id: rawTask.operation_id,
      customer_name: (rawTask as any).customer_name,
      customer_reference: rawTask.customer_reference != null ? String(rawTask.customer_reference) : undefined,
      type_apt: (rawTask as any).type_apt,
      task_id: rawTask.task_id,
      locked: (rawTask as any).locked,
      locked_reason: (rawTask as any).locked_reason,
      reasons: Array.isArray(rawTask.reasons) ? rawTask.reasons : undefined,
      preAssignedMode: rawTask.preAssignedMode ?? resolvePreAssignedModeFromTask(rawTask) ?? undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    convertedTask.duplicate_group_id = rawTask.duplicate_group_id;
    convertedTask.duplicate_group_size_active = rawTask.duplicate_group_size_active ?? 0;
    convertedTask.is_duplicate_active = Boolean(rawTask.is_duplicate_active);
    return convertedTask as Task;
  };

  // Carica i task dai file JSON (SENZA rieseguire extract-data)
  // silent=true per evitare loader durante DnD background refresh
  const loadTasks = async (skipExtraction: boolean = false, silent: boolean = false) => {
    const loadSeq = ++tasksLoadSeqRef.current;
    try {
      const { invalidateTaskTriade } = await import("@/lib/task-triade");
      invalidateTaskTriade();
      if (!silent) {
        setIsLoadingTasks(true);
        setExtractionStep("Caricamento task nei contenitori...");
      }

      const dateStr = format(selectedDate, "yyyy-MM-dd");

      console.log("🔄 Caricamento task da PostgreSQL...");

      const [containersResponse, timelineResponse] = await Promise.all([
        fetch(withScope(`/api/containers?date=${dateStr}`), {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' }
        }),
        fetch(withScope(`/api/timeline?date=${dateStr}`), {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' }
        })
      ]);

      if (!containersResponse.ok) {
        throw new Error('Errore nel caricamento dei containers');
      }

      const containersData = await containersResponse.json();

      // Carica da /api/timeline (DB source) con gestione errori robusta
      let timelineAssignmentsData: TimelineAssignmentsData = {
        assignments: [],
        metadata: { date: dateStr },
        cleaners_assignments: []
      };

      if (timelineResponse.ok) {
        try {
          const contentType = timelineResponse.headers.get('content-type');
          if (contentType && contentType.includes('application/json')) {
            const timelineText = await timelineResponse.text();

            // Verifica che il contenuto sia JSON valido
            if (!timelineText.trim().startsWith('{') && !timelineText.trim().startsWith('[')) {
              console.warn('Timeline corrotta, non è JSON:', timelineText.substring(0, 100));
              timelineAssignmentsData = { assignments: [], metadata: { date: dateStr }, cleaners_assignments: [] };
            } else {
              timelineAssignmentsData = JSON.parse(timelineText) as TimelineAssignmentsData;
              dlog("Timeline assignments data:", timelineAssignmentsData);
              dlog("Cleaners assignments count:", timelineAssignmentsData.cleaners_assignments?.length || 0);
              dlog("Total tasks in timeline:", timelineAssignmentsData.cleaners_assignments?.reduce((sum: number, c: any) => sum + (c.tasks?.length || 0), 0) || 0);
            }
          } else {
            console.warn('Timeline file is not JSON, using empty timeline');
          }
        } catch (e) {
          console.error('Errore parsing timeline:', e);
          // In caso di errore, usa timeline vuota
          timelineAssignmentsData = { assignments: [], metadata: { date: dateStr }, cleaners_assignments: [] };
        }
      } else {
        console.warn(`Timeline not found (${timelineResponse.status}), using empty timeline`);
      }

      console.log("Containers data:", containersData);

      // Estrai task dai container
      const initialEarlyOut: Task[] = (containersData.containers?.early_out?.tasks || []).map((task: RawTask) =>
        convertRawTask(task, "early_out")
      );

      const initialHigh: Task[] = (containersData.containers?.high_priority?.tasks || []).map((task: RawTask) =>
        convertRawTask(task, "high_priority")
      );

      const initialLow: Task[] = (containersData.containers?.low_priority?.tasks || []).map((task: RawTask) =>
        convertRawTask(task, "low_priority")
      );

      dlog("Task convertiti - Early:", initialEarlyOut.length, "High:", initialHigh.length, "Low:", initialLow.length);

      // Costruisci la mappa task_id -> assegnazioni dalla timeline
      // NOTA: usare Set per sapere quali task_id sono assegnati (per filtrare containers)
      // e Map con chiave composita task_id-cleaner_id per tracciare tutte le assegnazioni
      const assignedTaskIds = new Set<string>();
      const timelineAssignmentsMap = new Map<string, any>(); // chiave: taskId-cleanerId
      const timelineTasks: Task[] = [];

      if (timelineAssignmentsData.cleaners_assignments) {
        dlog('📋 Caricamento da cleaners_assignments:', timelineAssignmentsData.cleaners_assignments.length);
        for (const cleanerEntry of timelineAssignmentsData.cleaners_assignments) {
          if (!cleanerEntry.cleaner || !cleanerEntry.cleaner.id) {
            console.warn('⚠️ Trovata entry senza cleaner, salto:', cleanerEntry);
            continue;
          }

          dlog(`   Cleaner ${cleanerEntry.cleaner.id} (${cleanerEntry.cleaner.name}) ha ${cleanerEntry.tasks?.length || 0} task`);
          for (const task of cleanerEntry.tasks || []) {
            const taskId = String(task.task_id);
            const cleanerId = cleanerEntry.cleaner.id;
            const taskLC = String(task.logistic_code);
            dlog(`      → Task ${taskLC} (ID: ${taskId}) assegnata a cleaner ${cleanerId}`);

            const taskWithAssignment = {
              ...task,
              id: task.task_id || task.id,
              name: String(task.logistic_code),
              assignedCleaner: cleanerId,
              cleanerId: cleanerId,
              sequence: task.sequence,
              priority: task.priority || 'low_priority',
              preAssignedMode: (task as any).preAssignedMode ?? resolvePreAssignedModeFromTask(task) ?? undefined,
            };

            // Chiave composita per supportare collaborazione (stesso task su più cleaners)
            const compositeKey = `${taskId}-${cleanerId}`;
            assignedTaskIds.add(taskId); // Per filtrare containers
            timelineAssignmentsMap.set(compositeKey, taskWithAssignment);
            timelineTasks.push(taskWithAssignment as unknown as Task);
          }
        }
      } else if (timelineAssignmentsData.assignments) {
        // Vecchia struttura piatta (fallback)
        dlog('📋 Caricamento da assignments (vecchia struttura):', timelineAssignmentsData.assignments.length);
        for (const a of timelineAssignmentsData.assignments) {
          const taskId = String(a.task_id);
          const cleanerId = a.cleanerId || a.cleaner_id;
          const taskWithAssignment = {
            ...a,
            id: a.task_id || a.id,
            name: String(a.logistic_code),
            assignedCleaner: cleanerId,
            priority: a.priority || 'low_priority',
            preAssignedMode: (a as any).preAssignedMode ?? resolvePreAssignedModeFromTask(a) ?? undefined,
          };
          const compositeKey = `${taskId}-${cleanerId}`;
          assignedTaskIds.add(taskId);
          timelineAssignmentsMap.set(compositeKey, taskWithAssignment);
          timelineTasks.push(taskWithAssignment as unknown as Task);
        }
      }

      dlog("✅ Task assegnate nella timeline (task_id):", Array.from(assignedTaskIds));
      dlog("✅ Timeline tasks array length:", timelineTasks.length);


      // Filtra le task già presenti nella timeline dai container usando l'id univoco
      const filteredEarlyOut = initialEarlyOut.filter(task => {
        const tid = String(task.id);
        const isAssigned = assignedTaskIds.has(tid);
        if (isAssigned) {
          dlog(`Task ${task.name} (ID: ${tid}) filtrata da Early Out (è nella timeline)`);
        }
        return !isAssigned;
      });

      const filteredHigh = initialHigh.filter(task => {
        const tid = String(task.id);
        const isAssigned = assignedTaskIds.has(tid);
        if (isAssigned) {
          dlog(`Task ${task.name} (ID: ${tid}) filtrata da High Priority (è nella timeline)`);
        }
        return !isAssigned;
      });

      const filteredLow = initialLow.filter(task => {
        const tid = String(task.id);
        const isAssigned = assignedTaskIds.has(tid);
        if (isAssigned) {
          dlog(`Task ${task.name} (ID: ${tid}) filtrata da Low Priority (è nella timeline)`);
        }
        return !isAssigned;
      });

      dlog("Task dopo filtro - Early:", filteredEarlyOut.length, "High:", filteredHigh.length, "Low:", filteredLow.length);

      if (loadSeq !== tasksLoadSeqRef.current) return;

      // AGGIORNA GLI STATI IN MODO SINCRONIZZATO
      setEarlyOutTasks(filteredEarlyOut);
      setHighPriorityTasks(filteredHigh);
      setLowPriorityTasks(filteredLow);

      dlog(`📊 SINCRONIZZAZIONE CONTAINERS:`);
      dlog(`   - Early Out: ${filteredEarlyOut.length} task (filtrate ${initialEarlyOut.length - filteredEarlyOut.length})`);
      dlog(`   - High Priority: ${filteredHigh.length} task (filtrate ${initialHigh.length - filteredHigh.length})`);
      dlog(`   - Low Priority: ${filteredLow.length} task (filtrate ${initialLow.length - filteredLow.length})`);
      dlog(`   - Timeline ha ${assignedTaskIds.size} task assegnate (${timelineAssignmentsMap.size} assegnazioni totali inclusi collaboratori)`);

      // Crea l'array unificato usando dedupe per chiave composita id-cleanerId
      // per supportare la collaborazione (stesso task su più cleaners)
      const tasksWithAssignments: Task[] = [];

      // CRITICAL: usa Set per tracciare chiavi composite già inserite
      const addedKeys = new Set<string>();

      // Aggiungi task NON assegnate dai containers (dedupe per id, non hanno cleanerId)
      for (const task of [...filteredEarlyOut, ...filteredHigh, ...filteredLow]) {
        const tid = String(task.id);
        if (!addedKeys.has(tid)) {
          tasksWithAssignments.push(task);
          addedKeys.add(tid);
        }
      }

      // Aggiungi SOLO task che sono effettivamente in timeline.json con i loro dati completi
      dlog(`🔄 Elaborazione ${timelineAssignmentsMap.size} assegnazioni dalla timeline...`);
      for (const [compositeKey, timelineAssignment] of timelineAssignmentsMap.entries()) {
        // La chiave composita è taskId-cleanerId, estraiamo il taskId
        const taskId = String(timelineAssignment.task_id || timelineAssignment.id);
        
        // Trova la task originale dai containers usando l'id univoco
        const originalTask = [...initialEarlyOut, ...initialHigh, ...initialLow].find(
          t => String(t.id) === taskId
        );

        dlog(`   → Task ${timelineAssignment.logistic_code} (ID: ${taskId}, key: ${compositeKey}):`, {
          hasOriginalTask: !!originalTask,
          cleanerId: timelineAssignment.cleanerId,
          priority: timelineAssignment.priority
        });

        if (timelineAssignment.cleanerId) {
          // Se la task esiste nei containers, usa quei dati come base
          // Altrimenti usa i dati dalla timeline (task già assegnata in sessioni precedenti)
          const baseTask = originalTask || {
            id: String(timelineAssignment.task_id),
            name: String(timelineAssignment.logistic_code),
            type: timelineAssignment.customer_name || 'Unknown',
            duration: formatDuration(timelineAssignment.cleaning_time || 0),
            priority: (timelineAssignment.priority || 'unknown') as any,
            assignedTo: null,
            status: "pending" as const,
            scheduledTime: null,
            address: timelineAssignment.address,
            apt_code:
              timelineAssignment.apt_code != null
                ? String(timelineAssignment.apt_code).trim() || undefined
                : undefined,
            lat: timelineAssignment.lat,
            lng: timelineAssignment.lng,
            premium: timelineAssignment.premium,
            straordinaria: isEquivalentStraordinariaTask(timelineAssignment),
            confirmed_operation: timelineAssignment.confirmed_operation,
            customer_reference: timelineAssignment.customer_reference,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };

          const taskLogCode = getLogisticCode(baseTask);
          dlog(`➕ Aggiungendo task ${taskLogCode} dalla timeline a cleaner ${timelineAssignment.cleanerId} con sequence ${timelineAssignment.sequence}`);

          // IMPORTANTE: Assicurati che assignedCleaner sia propagato correttamente
          // IMPORTANTE: duration dalla timeline ha priorità (per collaborazioni con tempo diviso)
          // Usa formatDuration per calcolare duration dal cleaning_time aggiornato
          const taskWithAssignment = {
            ...baseTask,
            duration: (typeof timelineAssignment.cleaning_time === "number")
              ? formatDuration(timelineAssignment.cleaning_time) 
              : baseTask.duration,
            cleaning_time: (typeof timelineAssignment.cleaning_time === "number")
              ? timelineAssignment.cleaning_time
              : (baseTask as any).cleaning_time,
            base_cleaning_time: timelineAssignment.base_cleaning_time,
            collaborator_ids: timelineAssignment.collaborator_ids,
            collaborator_count: timelineAssignment.collaborator_count,
            is_primary: timelineAssignment.is_primary,
            priority: timelineAssignment.priority || baseTask.priority,
            assignedCleaner: timelineAssignment.cleanerId,
            sequence: timelineAssignment.sequence,
            start_time: timelineAssignment.start_time,
            end_time: timelineAssignment.end_time,
            startTime: timelineAssignment.start_time || (baseTask as any).startTime,
            endTime: timelineAssignment.end_time || (baseTask as any).endTime,
            travelTime: timelineAssignment.travel_time || 0,
            manual_start_time: (timelineAssignment as any).manual_start_time ?? null,
            address: timelineAssignment.address || baseTask.address,
            apt_code:
              (timelineAssignment.apt_code != null && String(timelineAssignment.apt_code).trim()) ||
              (baseTask as any).apt_code ||
              undefined,
            lat: timelineAssignment.lat || baseTask.lat,
            lng: timelineAssignment.lng || baseTask.lng,
            premium: timelineAssignment.premium !== undefined ? timelineAssignment.premium : baseTask.premium,
            straordinaria:
              timelineAssignment.straordinaria !== undefined
                ? isEquivalentStraordinariaTask(timelineAssignment)
                : isEquivalentStraordinariaTask(baseTask),
            confirmed_operation: timelineAssignment.confirmed_operation !== undefined ? timelineAssignment.confirmed_operation : (baseTask as any).confirmed_operation,
            customer_name: timelineAssignment.customer_name,
            customer_reference: timelineAssignment.customer_reference,
            type_apt: timelineAssignment.type_apt,
            checkin_date: timelineAssignment.checkin_date,
            checkout_date: timelineAssignment.checkout_date,
            checkin_time: timelineAssignment.checkin_time,
            checkout_time: timelineAssignment.checkout_time,
            pax_in: timelineAssignment.pax_in,
            pax_out: timelineAssignment.pax_out,
            operation_id: timelineAssignment.operation_id,
            alias: timelineAssignment.alias,
            reasons: Array.isArray((timelineAssignment as any).reasons)
              ? (timelineAssignment as any).reasons
              : Array.isArray((baseTask as any).reasons)
                ? (baseTask as any).reasons
                : undefined,
            preAssignedMode:
              (timelineAssignment as any).preAssignedMode ??
              resolvePreAssignedModeFromTask(timelineAssignment) ??
              resolvePreAssignedModeFromTask(baseTask) ??
              undefined,
            ...pickHousekeepingExecutionStatusFields(timelineAssignment),
          } as any;

          // Usa chiave composita per evitare dedup tra collaboratori
          if (!addedKeys.has(compositeKey)) {
            tasksWithAssignments.push(taskWithAssignment);
            addedKeys.add(compositeKey);
          }
        }
      }

      // NON usare dedupeById perché rimuoverebbe i collaboratori
      // La dedupe è già gestita con addedKeys
      const dedupedTasks = tasksWithAssignments;

      dlog(`📊 SINCRONIZZAZIONE TIMELINE:`);
      dlog(`   - Task totali (prima dedupe): ${tasksWithAssignments.length}`);
      dlog(`   - Task totali (dopo dedupe): ${dedupedTasks.length}`);
      dlog(`   - Task assegnate: ${dedupedTasks.filter(t => (t as any).assignedCleaner).length}`);
      dlog(`   - Task nei containers: ${dedupedTasks.filter(t => !(t as any).assignedCleaner).length}`);

      setAllTasksWithAssignments((prev) => {
        const prevByTaskId = new Map<string, Task>();
        for (const task of prev) {
          const id = String((task as any)?.task_id ?? (task as any)?.id ?? "").trim();
          if (id && !prevByTaskId.has(id)) prevByTaskId.set(id, task);
        }
        return dedupedTasks.map((task) => {
          const id = String((task as any)?.task_id ?? (task as any)?.id ?? "").trim();
          const prevTask = id ? prevByTaskId.get(id) : undefined;
          if (!prevTask) return task;
          const incoming = pickHousekeepingExecutionStatusFields(task);
          if (incoming.startwork || incoming.cleaned || incoming.startwork_at) {
            return task;
          }
          const previous = pickHousekeepingExecutionStatusFields(prevTask);
          if (previous.housekeeping_execution_status === "not_started") return task;
          return { ...task, ...previous };
        });
      });
      if (!silent) {
        replayPreassignedTasks(dateStr, dedupedTasks);
      }

      if (!silent) {
        setIsLoadingTasks(false);
        setExtractionStep("Task caricati con successo!");
      }

      dlog(`✅ SINCRONIZZAZIONE COMPLETATA - Containers e Timeline allineati con i file JSON`);
    } catch (error) {
      console.error("Errore nel caricamento dei task:", error);
      if (!silent) {
        setIsLoadingTasks(false);
        setExtractionStep("Errore nel caricamento dei task");
      }
    }
  };

  // Funzione esposta per ricaricare i task e le assegnazioni
  const reloadAllTasks = async () => {
    await refreshAssignments("manual");
  };

  const selectedContainerTasks = useMemo(() => {
    const byId = new Map<string, Task>();
    for (const task of [...earlyOutTasks, ...highPriorityTasks, ...lowPriorityTasks]) {
      byId.set(String(task.id), task);
    }
    return selectedTasks
      .map((selected) => byId.get(selected.taskId))
      .filter((task): task is Task => Boolean(task));
  }, [selectedTasks, earlyOutTasks, highPriorityTasks, lowPriorityTasks]);

  const lockableSelectedTasks = useMemo(
    () =>
      selectedContainerTasks.filter((task) => {
        if (resolvePreAssignedModeFromTask(task) === "readonly") return false;
        if (Boolean((task as any).is_finished ?? (task as any).isFinished)) return false;
        return true;
      }),
    [selectedContainerTasks]
  );

  const lockSelectedAction: "lock" | "unlock" =
    lockableSelectedTasks.length > 0 && lockableSelectedTasks.every((task) => isTaskLocked(task))
      ? "unlock"
      : "lock";

  const lockSelectedContainerTasks = async () => {
    if (isWassManualLocked || isLockingSelected) return;

    const targets =
      lockSelectedAction === "unlock"
        ? lockableSelectedTasks
        : lockableSelectedTasks.filter((task) => !isTaskLocked(task));

    if (targets.length === 0) {
      toast({
        title: "Nessuna task da bloccare",
        description: "Le task selezionate non si possono bloccare.",
        variant: "warning",
      });
      return;
    }

    try {
      setIsLockingSelected(true);
      const response = await fetch("/api/bulk-lock-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task_ids: targets.map((task) => Number((task as any).task_id || task.id)),
          locked: lockSelectedAction === "lock",
          locked_reason: "",
          date: format(selectedDate, "yyyy-MM-dd"),
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({} as { error?: string; message?: string }));
        throw new Error(errData.error || errData.message || "Impossibile aggiornare il blocco");
      }

      const skipped = selectedContainerTasks.length - targets.length;
      toast({
        variant: "success",
        title: lockSelectedAction === "unlock" ? "Task sbloccate" : "Task bloccate",
        description:
          lockSelectedAction === "unlock"
            ? `${targets.length} task di nuovo disponibili`
            : `${targets.length} task non possono essere assegnate o trascinate${
                skipped > 0 ? `. ${skipped} escluse perché già bloccate o non modificabili` : ""
              }`,
      });
      clearSelection();
      await reloadAllTasks();
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error?.message || "Impossibile modificare il blocco",
        variant: "destructive",
      });
    } finally {
      setIsLockingSelected(false);
    }
  };

  const applyLatestHousekeepingExecutionStatus = async (workDate: string) => {
    try {
      const r = await fetch(
        withScope(`/api/timeline/execution-status?date=${encodeURIComponent(workDate)}`),
        {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
        }
      );
      if (!r.ok) return;
      const data = await r.json();
      if (!data?.success || !data.statuses || typeof data.statuses !== "object") return;
      setAllTasksWithAssignments((prev) => {
        const { tasks, changed } = mergeHousekeepingExecutionStatusIntoTasks(
          prev,
          data.statuses
        );
        return changed ? tasks : prev;
      });
    } catch {
      /* the 8s poll will retry */
    }
  };

  const runAdamContainersRefresh = (opts?: AdamRefreshOpts): Promise<void> => {
    const mode: AdamRefreshMode = opts?.mode ?? "assignments";
    if (isRefreshingContainersRef.current) {
      if (mode === "assignments") assignmentsFollowUpRef.current = true;
      return adamRefreshTailRef.current;
    }
    const run = runAdamContainersRefreshNow(opts);
    adamRefreshTailRef.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  const runAdamContainersRefreshNow = async (opts?: AdamRefreshOpts) => {
    const mode: AdamRefreshMode = opts?.mode ?? "assignments";
    const source = opts?.source ?? "manual";
    const year = selectedDate.getFullYear();
    const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
    const day = String(selectedDate.getDate()).padStart(2, "0");
    const dateStr = `${year}-${month}-${day}`;

    // Overlay solo per sync manuale a giornata OFF: con switch ON non si può
    // modificare comunque, e l'auto-sync non deve coprire la timeline.
    const showBlockingOverlay =
      source !== "auto" && !isOperationalDayStartedRef.current;
    isRefreshingContainersRef.current = true;
    if (showBlockingOverlay) {
      setIsRefreshingContainers(true);
    }
    let keepFrozenForUnlockDialog = false;
    let mirroredAssignments = false;
    try {
      const response = await fetch("/api/containers/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: dateStr,
          scope: scopeValue,
          mode,
          confirmUnlockLocked: Boolean(opts?.confirmUnlockLocked),
          skipContainersRefresh: Boolean(opts?.skipContainersRefresh),
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result?.error || "Errore durante il refresh");
      }

      mirroredAssignments = mode === "assignments";

      if (result.needsUnlockConfirm) {
        keepFrozenForUnlockDialog = true;
        setPendingRefreshMode(mode);
        setPendingLockedTasks(
          Array.isArray(result.lockedTasks) ? result.lockedTasks : []
        );
        setShowUnlockConfirmDialog(true);
        return;
      }

      const fp = await fetchAdamFingerprint(dateStr);
      if (fp) {
        adamBaselineRef.current = fp;
      }
      hasAdamUpdatesRef.current = false;
      setHasAdamUpdates(false);

      if (source !== "auto") {
        const sync = result.assignmentSync;
        const description =
          mode === "assignments"
            ? `Dati apt aggiornati. Assegnazioni: ${sync?.assigned ?? 0} aggiunte, ${sync?.moved ?? 0} spostate, ${sync?.unassigned ?? 0} tolte${
                sync?.removedUnhandled
                  ? `, ${sync.removedUnhandled} rimosse (tipologia non gestita da WASS)`
                  : ""
              }${
                sync?.skippedReadonly
                  ? `, ${sync.skippedReadonly} ignorate (tipologia non gestita, cleaner non convocato)`
                  : ""
              }. Orari ricalcolati su ${sync?.recalculatedCleaners ?? 0} cleaner.`
            : "I dati dei task (appartamento) sono stati aggiornati da ADAM";

        toast({
          variant: "success",
          title:
            mode === "assignments"
              ? "Sincronizzazione ADAM completata"
              : "Containers aggiornati",
          description,
        });
      }

      await reloadAllTasks();
      if (typeof (window as any).reloadTimelineRoster === "function") {
        await (window as any).reloadTimelineRoster();
      } else {
        await Promise.all([
          typeof (window as any).loadSelectedCleaners === "function"
            ? (window as any).loadSelectedCleaners()
            : Promise.resolve(),
          typeof (window as any).loadTimelineCleaners === "function"
            ? (window as any).loadTimelineCleaners()
            : Promise.resolve(),
        ]);
      }
      window.dispatchEvent(new CustomEvent("refresh-selected-cleaners"));
      await applyLatestHousekeepingExecutionStatus(dateStr);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: source === "auto" ? "Errore sync ADAM automatica" : "Errore",
        description: error?.message || "Errore durante il refresh dei containers",
      });
    } finally {
      isRefreshingContainersRef.current = false;
      if (!keepFrozenForUnlockDialog) {
        setIsRefreshingContainers(false);
      }
      if (assignmentsFollowUpRef.current && !mirroredAssignments) {
        assignmentsFollowUpRef.current = false;
        await runAdamContainersRefresh({
          source,
          mode: "assignments",
          skipContainersRefresh: true,
        });
      } else {
        assignmentsFollowUpRef.current = false;
      }
    }
  };
  runAdamContainersRefreshRef.current = runAdamContainersRefresh;

  // Esponi le funzioni per poterle chiamare da altri componenti
  (window as any).reloadAllTasks = reloadAllTasks;
  (window as any).setHasUnsavedChanges = setHasUnsavedChanges;


  const saveTaskAssignments = async (tasks: Task[]) => {
    try {
      const response = await fetch('/api/save-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tasks),
      });
      if (!response.ok) {
        console.error('Errore nel salvataggio delle assegnazioni');
      } else {
        console.log('Assegnazioni salvate con successo');
      }
    } catch (error) {
      console.error('Errore nella chiamata API di salvataggio:', error);
    }
  };

  const saveTaskAssignment = async (taskId: string, cleanerId: number, logisticCode?: string, dropIndex?: number) => {
    try {
      const dateStr = format(selectedDate, "yyyy-MM-dd");

      // Trova il task completo usando l'id univoco
      const task = allTasksWithAssignments.find(t => String(t.id) === String(taskId));

      if (!task) {
        console.error(`Task ${taskId} non trovata in allTasksWithAssignments`);
        return;
      }

      // Determina la priorità originale della task usando l'id
      let priority = 'low_priority'; // default
      let modificationType = 'dnd_from_low_priority';

      if (earlyOutTasks.find(t => String(t.id) === String(taskId))) {
        priority = 'early_out';
        modificationType = 'dnd_from_early_out';
      } else if (highPriorityTasks.find(t => String(t.id) === String(taskId))) {
        priority = 'high_priority';
        modificationType = 'dnd_from_high_priority';
      }

      const currentUser = JSON.parse(localStorage.getItem('user') || '{}');

      // ENFORCEMENT: Check se la task è locked prima di assegnare
      if ((task as any).locked) {
        console.log(`🔒 Task ${taskId} è bloccata, assegnazione annullata`);
        throw new Error((task as any).locked_reason || 'Task bloccata: impossibile assegnare');
      }

      const response = await fetch("/api/save-timeline-assignment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: task.id,
          logisticCode: task.name,
          cleanerId: cleanerId,
          insertAt: dropIndex,
          taskData: task,
          priority: priority,
          date: dateStr,
          scope: scopeValue,
          modified_by: currentUser.username || 'unknown',
          modification_type: modificationType
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        // Gestione errore 423 (Task bloccata o Cleaner bloccato)
        if (response.status === 423) {
          if (errData.error === 'PREASSIGNED_READONLY') {
            throw new Error('Task pre-assegnata readonly: operazione non consentita');
          }
          if (errData.error === 'TASK_CLEANED') {
            throw new Error(errData.message || 'Task già pulita: impossibile spostare');
          }
          if (errData.error === 'CLEANER_LOCKED') {
            throw new Error('Cleaner bloccato: impossibile assegnare');
          }
          throw new Error(errData.locked_reason || 'Task bloccata: impossibile assegnare');
        }
        throw new Error(errData.message || `Errore nel salvataggio dell'assegnazione: ${errData.error || response.statusText}`);
      }
      console.log(`Assegnazione salvata: taskId=${taskId}, logisticCode=${logisticCode}`);
    } catch (error: any) {
      console.error('Errore nella chiamata API di salvataggio timeline:', error);
      // CRITICAL: Propaga l'errore al chiamante (DnD) per evitare toast di successo falsi
      throw error;
    }
  };

  const reorderTimelineAssignment = async (taskId: string, logisticCode: string | undefined, cleanerId: number, fromIndex: number, toIndex: number) => {
    try {
      const dateStr = format(selectedDate, "yyyy-MM-dd");
      const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
      const response = await fetch('/api/reorder-timeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: dateStr,
          scope: scopeValue,
          cleanerId,
          taskId,
          logisticCode,
          fromIndex,
          toIndex,
          modified_by: currentUser.username || 'unknown',
          modification_type: 'dnd_reorder_same_cleaner'
        }),
      });
      if (!response.ok) {
        const errorData = await response.json();
        console.error('Errore nel reorder della timeline:', errorData);

        if (response.status === 423 && errorData.error === "TASK_CLEANED") {
          throw new Error(errorData.message || "Task già pulita: impossibile spostare");
        }

        if (response.status === 400) {
          toast({
            title: "Errore di sincronizzazione",
            description: errorData.message || "La timeline non è sincronizzata. Ricarica la pagina.",
            variant: "destructive"
          });
          // Ricarica i dati per sincronizzare lo stato
          await refreshAssignments("manual");
        }
      } else {
        console.log('Timeline riordinata con successo');
      }
    } catch (error) {
      console.error('Errore nella chiamata API di reorder timeline:', error);
      toast({
        title: "Errore di rete",
        description: "Impossibile riordinare la task. Verifica la connessione.",
        variant: "destructive"
      });
    }
  };

  const removeTimelineAssignment = async (taskId: string, logisticCode?: string) => {
    try {
      const dateStr = format(selectedDate, "yyyy-MM-dd");
      const response = await fetch('/api/remove-timeline-assignment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, logisticCode, date: dateStr, scope: scopeValue }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 423 && errorData.error === "PREASSIGNED_READONLY") {
          toast({
            title: "Task pre-assegnata readonly",
            description: "Puoi solo riordinarla nella stessa riga cleaner.",
            variant: "warning",
          });
          return;
        }
        if (response.status === 423 && errorData.error === "TASK_CLEANED") {
          throw new Error(errorData.message || "Task già pulita: impossibile spostare");
        }
        console.error('Errore nella rimozione dell\'assegnazione dalla timeline', errorData);
        toast({
          title: "Errore",
          description: "Impossibile spostare la task dalla timeline",
          variant: "destructive",
        });
      } else {
        console.log('Assegnazione rimossa dalla timeline con successo');
        toast({
          title: "Task spostata",
          description: `Task ${logisticCode || taskId} rimossa dalla timeline e riportata nel container`,
        });
      }
    } catch (error) {
      console.error('Errore nella chiamata API di rimozione timeline:', error);
    }
  };

  const pendingRouteSpacerHideRafRef = useRef<number | null>(null);

  const resetDndUiState = useCallback(() => {
    if (pendingRouteSpacerHideRafRef.current != null) {
      cancelAnimationFrame(pendingRouteSpacerHideRafRef.current);
      pendingRouteSpacerHideRafRef.current = null;
    }
    setIsDraggingTimelineTask(false);
    setDragSequencePreview(null);
    setLastValidDragIndex(null);
    lastValidDragIndexRef.current = null;
    setDraggingOverCleanerId(null);
    setActiveDragCleanerId(null);
  }, []);

  const placeSelectedTimelineTasks = async (
    sources: Array<{ taskId: string; staffId: number }>,
    destStaffId: number,
    insertAt: number,
  ) => {
    const ordered = [...sources];
    const groupIds = ordered.map((source) => String(source.taskId));
    const idsOnCleaner = (staffId: number) =>
      allTasksWithAssignments
        .filter((task) => Number((task as any).assignedCleaner) === staffId)
        .sort(
          (a, b) =>
            Number((a as any).sequence ?? 0) - Number((b as any).sequence ?? 0),
        )
        .map((task) => String(task.id));
    const findTask = (taskId: string, staffId?: number) =>
      allTasksWithAssignments.find((task) => {
        if (String(task.id) !== String(taskId)) return false;
        if (staffId == null) return true;
        return Number((task as any).assignedCleaner) === staffId;
      }) ??
      allTasksWithAssignments.find((task) => String(task.id) === String(taskId));

    for (const source of ordered) {
      if (source.staffId === destStaffId) continue;
      const task = findTask(source.taskId, source.staffId);
      if (resolvePreAssignedModeFromTask(task) === "readonly") {
        throw new Error("Task pre-assegnata readonly: non puoi cambiare cleaner");
      }
      if (isTaskLocked(task)) {
        throw new Error(
          (task as any)?.locked_reason || "Task bloccata: impossibile spostare",
        );
      }
    }

    let destIds = idsOnCleaner(destStaffId);
    const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
    for (const source of ordered) {
      if (source.staffId === destStaffId) continue;
      const task = findTask(source.taskId, source.staffId);
      const response = await fetch("/api/move-task-between-cleaners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: source.taskId,
          logisticCode: task?.name,
          sourceCleanerId: source.staffId,
          destCleanerId: destStaffId,
          destIndex: destIds.length,
          date: format(selectedDate, "yyyy-MM-dd"),
          scope: scopeValue,
          mode: "move_assignment",
          modified_by: currentUser.username || "unknown",
        }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({} as { error?: string; message?: string; locked_reason?: string }));
        if (response.status === 423) {
          if (errorData.error === "PREASSIGNED_READONLY") {
            throw new Error("Task pre-assegnata readonly: non puoi cambiare cleaner");
          }
          if (errorData.error === "TASK_CLEANED") {
            throw new Error(errorData.message || "Task già pulita: impossibile spostare");
          }
          if (errorData.error === "CLEANER_LOCKED") {
            throw new Error("Cleaner bloccato: impossibile assegnare");
          }
          throw new Error(errorData.locked_reason || "Task bloccata: impossibile assegnare");
        }
        throw new Error(
          errorData.message ||
            errorData.locked_reason ||
            "Errore nello spostamento del gruppo",
        );
      }
      destIds = [...destIds, String(source.taskId)];
    }

    const steps = planTimelineGroupMoves(destIds, groupIds, insertAt);
    for (const step of steps) {
      const task = findTask(step.taskId, destStaffId);
      await reorderTimelineAssignment(
        step.taskId,
        task?.name,
        destStaffId,
        0,
        step.toIndex,
      );
    }
  };

  const handleDndOperation = useCallback(
    async (operation: DndDropOperation) => {
      if (operation.type === "noop") return;
      if (isDraggingRef.current || isLoadingDragDrop || isRefreshingContainers) return;

      if (isWassManualLocked) {
        toast({
          title: "Operazione non permessa",
          description: isOperationalDayStarted
            ? "Giornata operativa iniziata: da WASS puoi solo visualizzare."
            : "La timeline è in sola visualizzazione per questa data.",
          variant: "warning",
        });
        return;
      }

      const movedTaskIds = "taskIds" in operation ? operation.taskIds : [];
      const cleanedTask = movedTaskIds
        .map((taskId) =>
          allTasksWithAssignments.find((t) => String(t.id) === String(taskId)),
        )
        .find((task) => isHousekeepingTaskCleaned(task));
      if (cleanedTask) {
        toast({
          title: "Operazione non permessa",
          description: "Task già pulita: impossibile spostare",
          variant: "warning",
        });
        return;
      }

      setIsLoadingDragDrop(true);
      isDraggingRef.current = true;
      if (dragTimeoutRef.current) clearTimeout(dragTimeoutRef.current);
      dragTimeoutRef.current = setTimeout(() => {
        isDraggingRef.current = false;
        setIsLoadingDragDrop(false);
      }, 10000);

      try {
        switch (operation.type) {
          case "assign": {
            const cleanerId = operation.to.staffId;
            let insertIndex = operation.index;
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              if (!task) continue;
              if ((task as any).locked) {
                throw new Error(
                  (task as any).locked_reason ||
                    "Task bloccata: impossibile assegnare",
                );
              }
              await saveTaskAssignment(
                taskId,
                cleanerId,
                task.name,
                insertIndex,
              );
              insertIndex += 1;
            }
            setHasUnsavedChanges(true);
            handleTaskMoved?.();
            await refreshAssignments("manual");
            break;
          }

          case "reorder": {
            if (operation.taskSources && operation.taskSources.length > 1) {
              await placeSelectedTimelineTasks(
                operation.taskSources,
                operation.in.staffId,
                operation.toIndex,
              );
              setHasUnsavedChanges(true);
              handleTaskMoved?.();
              await refreshAssignments("manual");
              break;
            }
            const cleanerId = operation.in.staffId;
            let destIndex = operation.toIndex;
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              await reorderTimelineAssignment(
                taskId,
                task?.name,
                cleanerId,
                operation.fromIndex,
                destIndex,
              );
              destIndex += 1;
            }
            setHasUnsavedChanges(true);
            handleTaskMoved?.();
            await refreshAssignments("manual");
            break;
          }

          case "reassign": {
            if (operation.taskSources && operation.taskSources.length > 1) {
              await placeSelectedTimelineTasks(
                operation.taskSources,
                operation.to.staffId,
                operation.index,
              );
              setHasUnsavedChanges(true);
              handleTaskMoved?.();
              await refreshAssignments("manual");
              break;
            }
            let destIndex = operation.index;
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              const logisticCode = task?.name;
              const taskPreAssignedMode = resolvePreAssignedModeFromTask(task);
              if (taskPreAssignedMode === "readonly") {
                throw new Error(
                  "Task pre-assegnata readonly: non puoi cambiare cleaner",
                );
              }

              const response = await fetch("/api/move-task-between-cleaners", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  taskId,
                  logisticCode,
                  sourceCleanerId: operation.from.staffId,
                  destCleanerId: operation.to.staffId,
                  destIndex,
                  date: format(selectedDate, "yyyy-MM-dd"),
                  scope: scopeValue,
                  mode: "move_assignment",
                  modified_by:
                    JSON.parse(localStorage.getItem("user") || "{}").username ||
                    "unknown",
                }),
              });

              if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                if (response.status === 423) {
                  if (errorData.error === "PREASSIGNED_READONLY") {
                    throw new Error(
                      "Task pre-assegnata readonly: non puoi cambiare cleaner",
                    );
                  }
                  if (errorData.error === "TASK_CLEANED") {
                    throw new Error(
                      errorData.message || "Task già pulita: impossibile spostare",
                    );
                  }
                  if (errorData.error === "CLEANER_LOCKED") {
                    throw new Error("Cleaner bloccato: impossibile assegnare");
                  }
                  throw new Error(
                    errorData.locked_reason ||
                      "Task bloccata: impossibile assegnare",
                  );
                }
                throw new Error(
                  errorData.message ||
                    errorData.locked_reason ||
                    "Errore nello spostamento tra cleaners",
                );
              }
              destIndex += 1;
            }
            setHasUnsavedChanges(true);
            handleTaskMoved?.();
            await refreshAssignments("manual");
            break;
          }

          case "remove": {
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              await removeTimelineAssignment(taskId, task?.name);
            }
            setHasUnsavedChanges(true);
            handleTaskMoved?.();
            await refreshAssignments("manual");
            break;
          }
        }
      } catch (error) {
        console.error("Errore nell'operazione drag-and-drop:", error);
        toast({
          title: "Errore",
          description:
            error instanceof Error
              ? error.message
              : "Errore nello spostamento della task",
          variant: "destructive",
        });
      } finally {
        isDraggingRef.current = false;
        if (dragTimeoutRef.current) clearTimeout(dragTimeoutRef.current);
        setIsLoadingDragDrop(false);
        resetDndUiState();
        // Il movimento (anche multi-selezione) è concluso: azzera la selezione
        // così il prossimo drag riparte da zero e non "trascina" i task
        // selezionati in precedenza. I drop non validi (noop) escono prima del
        // try, quindi qui la selezione viene azzerata solo dopo un'operazione reale.
        clearSelection();
      }
    },
    [
      allTasksWithAssignments,
      selectedDate,
      scopeValue,
      isWassManualLocked,
      isOperationalDayStarted,
      isLoadingDragDrop,
      isRefreshingContainers,
      reorderTimelineAssignment,
      refreshAssignments,
      handleTaskMoved,
      resetDndUiState,
      removeTimelineAssignment,
      saveTaskAssignment,
      clearSelection,
      placeSelectedTimelineTasks,
      toast,
    ],
  );

  const assignmentDnd = useAssignmentDnd({
    scope: "housekeeping",
    onOperation: handleDndOperation,
    onDragStart: (item) => {
      const isTimelineOrSummary =
        item.from.type === "timeline" || item.from.type === "summary";
      setIsDraggingTimelineTask(isTimelineOrSummary);

      // Ritarda il reflow (hide travel): DragOverlay deve misurare il rect
      // iniziale PRIMA che i task scalino a sinistra, altrimenti il cursore si stacca.
      if (pendingRouteSpacerHideRafRef.current != null) {
        cancelAnimationFrame(pendingRouteSpacerHideRafRef.current);
      }
      if (isTimelineOrSummary && item.from.type === "timeline") {
        const staffId = item.from.staffId;
        pendingRouteSpacerHideRafRef.current = requestAnimationFrame(() => {
          pendingRouteSpacerHideRafRef.current = null;
          setActiveDragCleanerId(staffId);
        });
      } else if (
        item.from.type === "timeline" ||
        item.from.type === "summary"
      ) {
        setActiveDragCleanerId(item.from.staffId);
      } else {
        setActiveDragCleanerId(null);
      }
    },
    onDragOver: (target: DndInsertTarget | null) => {
      if (target?.container.type !== "timeline" && target?.container.type !== "summary") {
        setDragSequencePreview(null);
        setLastValidDragIndex(null);
        lastValidDragIndexRef.current = null;
        setDraggingOverCleanerId(null);
        return;
      }

      const cleanerId = target.container.staffId;
      setLastValidDragIndex(target.index);
      lastValidDragIndexRef.current = target.index;
      setDraggingOverCleanerId(cleanerId);
      setDragSequencePreview({
        sequenceIndex: target.index + 1,
      });
    },
    onDragCancel: resetDndUiState,
    onDragEnd: resetDndUiState,
  });

  const updateTaskJson = async (taskId: string, logisticCode: string | undefined, fromContainer: string | null, toContainer: string | null) => {
    if (!logisticCode || !fromContainer || !toContainer) {
      console.warn('Missing required parameters for updateTaskJson');
      return;
    }
    try {
      const response = await fetch('/api/update-task-json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, logisticCode, fromContainer, toContainer }),
      });
      if (!response.ok) {
        console.error('Errore nell\'aggiornamento dei JSON');
      } else {
        console.log('JSON aggiornati con successo');
      }
    } catch (error) {
      console.error('Errore nella chiamata API di aggiornamento JSON:', error);
    }
  };

  // Combina task dalla timeline con task dai containers (senza filtri su logistic_code)
  const allTasks = [...earlyOutTasks, ...highPriorityTasks, ...lowPriorityTasks, ...lopezTasks, ...garciaTasks, ...rossiTasks];
  // The following line was replaced by the comment above.
  // const allTasks = [...timelineTasksWithoutDuplicates, ...containerTasks];

  // Determina se la modalità storica è attiva (data passata)
  const isHistoricalMode = !isAlgTest && isWorkDateHistoricallyLocked(selectedDate);

  const selectedHkHypothesis = useMemo(
    () =>
      hkHypotheses.find((hypothesis) => hypothesis.summary.id === previewHypothesisId) ??
      hkHypotheses[0] ??
      null,
    [hkHypotheses, previewHypothesisId]
  );
  const isHkHypothesisPreview = !isOfficeScope && selectedHkHypothesis != null;
  const displayedTimelineTasks = useMemo(() => {
    if (!selectedHkHypothesis || isOfficeScope) return allTasksWithAssignments;
    const byId = new Map(selectedHkHypothesis.assignments.map((row) => [String(row.taskId), row]));
    return allTasksWithAssignments.map((task) => {
      const id = String((task as any).id ?? (task as any).task_id ?? "");
      const row = byId.get(id);
      if (!row) return task;
      return {
        ...task,
        assignedCleaner: row.cleanerId,
        cleanerId: row.cleanerId,
        sequence: row.sequence,
        start_time: row.startTime,
        end_time: row.endTime,
        startTime: row.startTime,
        endTime: row.endTime,
        travelTime: row.travelMin,
        travel_time: row.travelMin,
        priority: row.priority || (task as any).priority,
      } as Task;
    });
  }, [allTasksWithAssignments, selectedHkHypothesis, isOfficeScope]);
  const dayApartmentCodes = useMemo(() => {
    const codes: string[] = [];
    const seen = new Set<string>();
    const add = (task: Task) => {
      const code = getLogisticCode(task)?.trim();
      if (!code || code === "N/A" || seen.has(code)) return;
      seen.add(code);
      codes.push(code);
    };
    for (const task of earlyOutTasks) add(task);
    for (const task of highPriorityTasks) add(task);
    for (const task of lowPriorityTasks) add(task);
    for (const task of displayedTimelineTasks) add(task);
    return codes;
  }, [earlyOutTasks, highPriorityTasks, lowPriorityTasks, displayedTimelineTasks]);
  const previewTaskId = (task: Task) => String((task as any).id ?? (task as any).task_id ?? "");
  const previewAssignedIds = useMemo(() => {
    if (!isHkHypothesisPreview || !selectedHkHypothesis) return new Set<string>();
    return new Set(selectedHkHypothesis.assignments.map((row) => String(row.taskId)));
  }, [isHkHypothesisPreview, selectedHkHypothesis]);

  useEffect(() => {
    setHkHypotheses([]);
    setPreviewHypothesisId(null);
    setApplyingHypothesisId(null);
  }, [selectedDate]);

  const applyHkHypothesis = async (hypothesis: HkHypothesisPickerItem) => {
    const year = selectedDate.getFullYear();
    const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
    const day = String(selectedDate.getDate()).padStart(2, "0");
    const dateStr = `${year}-${month}-${day}`;
    setApplyingHypothesisId(hypothesis.summary.id);
    try {
      const response = await fetch("/api/optimizer/apply-hypothesis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: dateStr, runId: hypothesis.runId, scope: scopeValue }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success) {
        throw new Error(data?.message || data?.error || "Errore durante l'applicazione");
      }
      toast({
        variant: "success",
        title: "Assegnazione completata",
        description: `${hypothesis.summary.title}: ${hypothesis.summary.assignedTaskCount} task assegnate, ${hypothesis.summary.droppedTaskCount} non assegnate`,
      });
      setHkHypotheses([]);
      setPreviewHypothesisId(null);
      await reloadAllTasks();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Errore",
        description: error instanceof Error ? error.message : "Errore durante l'applicazione",
      });
    } finally {
      setApplyingHypothesisId(null);
    }
  };

  const assignmentStatistics = useMemo(
    () =>
      computeAssignmentTaskStatisticsFromTasks(
        displayedTimelineTasks,
        isOfficeScope ? "office" : "housekeeping"
      ),
    [displayedTimelineTasks, isOfficeScope]
  );
  const hasUnlockedContainerTasks = useMemo(
    () =>
      earlyOutTasks.some((task) => !isTaskLocked(task)) ||
      highPriorityTasks.some((task) => !isTaskLocked(task)) ||
      lowPriorityTasks.some((task) => !isTaskLocked(task)),
    [earlyOutTasks, highPriorityTasks, lowPriorityTasks]
  );

  useEffect(() => {
    setContainersManuallyCollapsed(false);
    setContainersForcedOpen(false);
  }, [selectedDate]);

  const containerTaskCount =
    earlyOutTasks.length + highPriorityTasks.length + lowPriorityTasks.length;
  const [trackedContainerVisibility, setTrackedContainerVisibility] = useState({
    unlocked: hasUnlockedContainerTasks,
    count: containerTaskCount,
  });
  if (
    trackedContainerVisibility.unlocked !== hasUnlockedContainerTasks ||
    trackedContainerVisibility.count !== containerTaskCount ||
    (containerTaskCount === 0 && (containersForcedOpen || containersManuallyCollapsed))
  ) {
    setTrackedContainerVisibility({
      unlocked: hasUnlockedContainerTasks,
      count: containerTaskCount,
    });
    if (
      trackedContainerVisibility.unlocked &&
      !hasUnlockedContainerTasks &&
      trackedContainerVisibility.count === containerTaskCount &&
      containerTaskCount > 0 &&
      !containersManuallyCollapsed
    ) {
      setContainersForcedOpen(true);
    }
    if (containerTaskCount === 0) {
      if (containersForcedOpen) setContainersForcedOpen(false);
      if (containersManuallyCollapsed) setContainersManuallyCollapsed(false);
    }
  }

  const showContainers =
    containersForcedOpen || (hasUnlockedContainerTasks && !containersManuallyCollapsed);

  // Definisci la funzione handleDateSelect qui, se non è già definita
  const handleDateSelect = (date: Date | undefined) => {
    if (date) {
      setSelectedDate(date);
    }
  };

  const startHousekeepingAssign = async (choice: WorkloadBalanceChoice, ignoreTriade = false) => {
    setWorkloadDialogOpen(false);
    setPendingWorkload(choice);
    try {
      setIsAssigning(true);
      const year = selectedDate.getFullYear();
      const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
      const day = String(selectedDate.getDate()).padStart(2, "0");
      const dateStr = `${year}-${month}-${day}`;
      const response = await fetch("/api/optimizer/hypotheses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: dateStr, scope: scopeValue, workload: choice, ignoreTriade }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 && result?.error === "TRIADE_INSUFFICIENT") {
        setTriadeBlockMessage(result?.message || "Non ci sono abbastanza cleaner per rispettare la triade.");
        return;
      }
      if (!response.ok || !result?.success) {
        throw new Error(result?.message || result?.error || "Errore durante l'assegnazione");
      }
      const hypotheses = Array.isArray(result.hypotheses) ? result.hypotheses : [];
      if (hypotheses.length === 0) {
        throw new Error("Nessuna assegnazione disponibile");
      }
      setHkHypotheses(hypotheses);
      setPreviewHypothesisId(hypotheses[0]?.summary?.id ?? null);
      toast({
        title: hypotheses.length > 1 ? "Ipotesi pronte" : "Assegnazione pronta",
        description: hypotheses.length > 1
          ? "Confrontale in timeline e conferma quella che preferisci."
          : "Controllala in timeline e confermala se va bene.",
      });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Errore",
        description: error instanceof Error ? error.message : "Errore durante l'assegnazione automatica",
      });
    } finally {
      setIsAssigning(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground">
      <div className="mx-auto flex w-full min-h-0 max-w-[1920px] flex-1 flex-col overflow-x-hidden px-4 pb-6 pt-14">
        {!(isExtracting || isLoadingTasks || isLoading) && (
          <div className="mx-auto mb-3 flex w-full max-w-[1920px] flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-4">
              <h1 className="flex items-center gap-2 text-[25px] leading-[44px] font-bold text-foreground">
                {isAlgTest
                  ? "Prova algoritmo del"
                  : isOfficeScope
                    ? "Assegnazioni Ufficio del"
                    : "Assegnazioni Housekeeping del"}
              </h1>
              <div className="flex items-center gap-2">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      data-viewer-allow=""
                      className={cn(
                        "justify-start border-2 border-custom-blue text-left text-[13px] font-normal [background-clip:unset] [-webkit-background-clip:unset]",
                        !selectedDate && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {selectedDate ? format(selectedDate, "dd/MM/yyyy", { locale: it }) : <span>Seleziona data</span>}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start" data-viewer-allow="">
                    <Calendar
                      mode="single"
                      selected={selectedDate}
                      onSelect={handleDateSelect}
                      initialFocus
                      locale={it}
                    />
                  </PopoverContent>
                </Popover>
                {isAlgTest ? null : <PassaggioConsegneButton workDate={selectedDate} dayApartmentCodes={dayApartmentCodes} />}
              </div>
            </div>
            {isAlgTest ? null : (
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/anagrafica-dipendenti"
                  data-testid="button-cleaner-anagrafica"
                  data-viewer-allow=""
                  className="inline-flex h-9 items-center gap-2 rounded-md border-2 border-custom-blue bg-background px-3 text-sm font-medium text-custom-blue transition-colors hover:bg-custom-blue hover:text-white"
                >
                  <IdCard className="h-4 w-4 shrink-0" aria-hidden />
                  Anagrafica dipendenti
                </Link>
                <HousekeepingLogisticsSwitch
                  active={isOfficeScope ? "office" : "housekeeping"}
                  workDate={format(selectedDate, "yyyy-MM-dd")}
                />
              </div>
            )}
          </div>
        )}
        {isAlgTest && !(isExtracting || isLoadingTasks || isLoading) ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <p>
              Questa è una prova. I task arrivano dalla giornata originale, i preassegnati non gestiti restano sul cleaner, e Assegna scrive solo qui. La giornata vera resta com&apos;è. Rigenera ricarica la giornata originale quante volte serve.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-amber-400 bg-background"
                disabled={isRegeneratingAlgTest || isAssigning}
                onClick={() => setShowAlgTestRegenerateDialog(true)}
              >
                <RefreshCw className={`mr-2 h-4 w-4 ${isRegeneratingAlgTest ? "animate-spin" : ""}`} />
                Rigenera
              </Button>
              <AlgTestAlgorithmSettingsButton />
            </div>
          </div>
        ) : null}

        {isExtracting || isLoadingTasks || isLoading ? (
          <PageViewportCentered layout="fill" className="py-4">
            <div className="max-w-lg space-y-4 text-center">
              <div className="flex justify-center">
                <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-primary" />
              </div>
              <h2 className="text-xl font-bold text-foreground">
                {isExtracting
                  ? "Estrazione Dati in Corso"
                  : isLoadingTasks
                    ? "Caricamento Task"
                    : "Caricamento Dati"}
              </h2>
              <p className="text-muted-foreground">{extractionStep}</p>
              <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                {isExtracting && (
                  <>
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
                    <span>Step 1/2: Estrazione dal database</span>
                  </>
                )}
                {isLoadingTasks && (
                  <>
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
                    <span>Step 2/2: Caricamento nei contenitori</span>
                  </>
                )}
                {isLoading && !isExtracting && !isLoadingTasks && (
                  <>
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
                    <span>Caricamento generale...</span>
                  </>
                )}
              </div>
            </div>
          </PageViewportCentered>
        ) : (
        <MultiSelectContext.Provider value={multiSelectContextValue}>
          <DndContext
            sensors={assignmentDnd.sensors}
            collisionDetection={assignmentDnd.collisionDetection}
            modifiers={assignmentDnd.modifiers}
            measuring={{ droppable: { strategy: MeasuringStrategy.WhileDragging } }}
            {...assignmentDnd.handlers}
          >
            <div className="mb-0 flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-custom-blue" />
                <Input
                  placeholder="Cerca task..."
                  value={searchTask}
                  onChange={(e) => setSearchTask(e.target.value)}
                  className="border-2 border-custom-blue pl-10"
                  data-testid="input-search-task"
                  data-viewer-allow=""
                />
              </div>
              <div className="flex items-center flex-shrink-0 bg-custom-blue rounded-md overflow-hidden border-2 border-custom-blue">
              {isAlgTest ? null : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAdamRefreshMode(isOperationalDayStarted ? "assignments" : "apt");
                  setShowAdamRefreshDialog(true);
                }}
                disabled={isRefreshingContainers || isTimelineReadOnly}
                className="flex items-center gap-2 rounded-none text-black dark:text-white hover:bg-custom-blue/80 px-3"
                title={
                  isOperationalDayStarted
                    ? "Sync totale da ADAM (automatica sui cambiamenti; clicca per forzare)"
                    : "Sync totale da ADAM (giornata non iniziata: solo manuale)"
                }
              >
                {isRefreshingContainers ? (
                  <span className="relative inline-flex">
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  </span>
                ) : (
                  <span className="relative inline-flex">
                    <RefreshCw className="w-4 h-4" />
                    {hasAdamUpdates && (
                      <span
                        className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-red-500"
                        title="Aggiornamenti disponibili da ADAM"
                      />
                    )}
                  </span>
                )}
                Sync from ADAM
              </Button>
              )}
              {isAlgTest ? null : <div className="w-px h-6 bg-black/20 dark:bg-white/20" />}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (!isOfficeScope) {
                    setWorkloadDialogOpen(true);
                    return;
                  }
                  void (async () => {
                    try {
                      setIsAssigning(true);
                      const year = selectedDate.getFullYear();
                      const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
                      const day = String(selectedDate.getDate()).padStart(2, "0");
                      const dateStr = `${year}-${month}-${day}`;
                      const response = await fetch("/api/optimizer/run-all", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          date: dateStr,
                          scope: scopeValue,
                          skipPhase4: false,
                          applyToProduction: true,
                        }),
                      });
                      if (!response.ok) throw new Error("Errore durante l'assegnazione");
                      const result = await response.json();
                      const summary = result.summary || {};
                      toast({
                        variant: "success",
                        title: "Assegnazione completata",
                        description: `${summary.tasksAssigned || 0} task assegnate, ${summary.tasksUnassigned || 0} non assegnate`,
                      });
                      await reloadAllTasks();
                    } catch (error) {
                      toast({
                        variant: "destructive",
                        title: "Errore",
                        description: error instanceof Error ? error.message : "Errore durante l'assegnazione automatica",
                      });
                    } finally {
                      setIsAssigning(false);
                    }
                  })();
                }}
                disabled={isAssigning || isWassManualLocked || isRefreshingContainers || isHkHypothesisPreview || (!isAlgTest && !algorithmAssignEnabled)}
                className="flex items-center gap-2 rounded-none text-black dark:text-white hover:bg-custom-blue/80 px-3"
              >
                {isAssigning ? (
                  <><RefreshCw className="w-4 h-4 animate-spin" /> Assegnando...</>
                ) : (
                  <><CalendarIcon className="w-4 h-4" /> Assegna</>
                )}
              </Button>
              {isOfficeScope ? null : (
                <>
                  <div className="h-6 w-px bg-black/20 dark:bg-white/20" />
                  <AlgTestAlgorithmSettingsButton trigger="arrow" />
                </>
              )}
              </div>
            </div>

            {(() => {
              const getHighlightedTaskIds = (tasks: Task[]): Set<string> => {
                const result = new Set<string>();
                
                // Highlight da doppio click su mappa (pallino grigio)
                if (containerHighlightTaskId) {
                  const matchingTask = tasks.find(t => 
                    String((t as any).id || (t as any).task_id || '') === containerHighlightTaskId
                  );
                  if (matchingTask) {
                    result.add(containerHighlightTaskId);
                  }
                }
                
                // Highlight da ricerca
                if (searchTask.trim()) {
                  const lowerSearch = searchTask.toLowerCase();
                  tasks
                    .filter(task => {
                      const taskId = String((task as any).id || (task as any).task_id || '');
                      const logisticCode = String((task as any).logisticCode || (task as any).logistic_code || (task as any).name || '');
                      const address = String((task as any).address || '');
                      const customerName = String((task as any).customer_name || '');
                      const alias = String((task as any).alias || '');
                      const customerReference = String((task as any).customer_reference || '');
                      
                      return (
                        taskId.toLowerCase().includes(lowerSearch) ||
                        logisticCode.toLowerCase().includes(lowerSearch) ||
                        address.toLowerCase().includes(lowerSearch) ||
                        customerName.toLowerCase().includes(lowerSearch) ||
                        alias.toLowerCase().includes(lowerSearch) ||
                        customerReference.toLowerCase().includes(lowerSearch)
                      );
                    })
                    .forEach(t => result.add(String((t as any).id || (t as any).task_id || '')));
                }
                
                return result;
              };

              const highlightedEarlyOut = getHighlightedTaskIds(earlyOutTasks);
              const highlightedHighPriority = getHighlightedTaskIds(highPriorityTasks);
              const highlightedLowPriority = getHighlightedTaskIds(lowPriorityTasks);

              return (
                showContainers ? (
                <div className="mb-4 w-full">
                  <div className="mt-[17px] flex justify-end">
                    <button
                      type="button"
                      data-viewer-allow=""
                      onClick={() => {
                        setContainersManuallyCollapsed(true);
                        setContainersForcedOpen(false);
                      }}
                      className="relative z-10 -mb-[2px] inline-flex max-w-full items-center gap-1.5 rounded-t-lg border-2 border-b-0 border-custom-blue bg-custom-blue-light px-2.5 py-1 text-[12px] font-medium leading-tight text-custom-blue after:pointer-events-none after:absolute after:-bottom-[2px] after:left-0 after:right-0 after:h-[2px] after:bg-custom-blue-light"
                      aria-label="Nascondi containers"
                    >
                      <ChevronUp className="h-4 w-4 shrink-0" />
                      <span>Nascondi containers</span>
                    </button>
                  </div>
                <div className="relative w-full">
                  {isRefreshingContainers && (
                    <div className="absolute inset-0 z-40 flex items-center justify-center rounded-lg bg-black/20 backdrop-blur-sm dark:bg-black/40">
                      <div className="flex flex-col items-center gap-3">
                        <RefreshCw className="h-8 w-8 animate-spin text-custom-blue" />
                        <p className="text-sm font-medium text-foreground">
                          Aggiornamento da ADAM in corso…
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Non spostare task finché non termina
                        </p>
                      </div>
                    </div>
                  )}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 w-full">
                  <PriorityColumn
                    title="EARLY OUT"
                    priority="early-out"
                    tasks={earlyOutTasks.filter((task) => !previewAssignedIds.has(previewTaskId(task)))}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    droppableId="early-out"
                    icon="clock"
                    isDragDisabled={isWassManualLocked || isLoadingDragDrop || isRefreshingContainers || isHkHypothesisPreview}
                    containerMultiSelectState={getContainerMultiSelectState('early_out')}
                    onLockSelected={() => void lockSelectedContainerTasks()}
                    lockSelectedAction={lockSelectedAction}
                    isLockingSelected={isLockingSelected}
                    highlightedTaskIds={highlightedEarlyOut}
                    isContentLoading={isRefreshingContainers}
                  />
                  <PriorityColumn
                    title="HIGH PRIORITY"
                    priority="high"
                    tasks={highPriorityTasks.filter((task) => !previewAssignedIds.has(previewTaskId(task)))}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    droppableId="high"
                    icon="alert-circle"
                    isDragDisabled={isWassManualLocked || isLoadingDragDrop || isRefreshingContainers || isHkHypothesisPreview}
                    containerMultiSelectState={getContainerMultiSelectState('high_priority')}
                    onLockSelected={() => void lockSelectedContainerTasks()}
                    lockSelectedAction={lockSelectedAction}
                    isLockingSelected={isLockingSelected}
                    highlightedTaskIds={highlightedHighPriority}
                    isContentLoading={isRefreshingContainers}
                    loadingMessage={isRefreshingContainers ? "Sincronizzazione dati da ADAM" : undefined}
                  />
                  <PriorityColumn
                    title="LOW PRIORITY"
                    priority="low"
                    tasks={lowPriorityTasks.filter((task) => !previewAssignedIds.has(previewTaskId(task)))}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    droppableId="low"
                    icon="arrow-down"
                    isDragDisabled={isWassManualLocked || isLoadingDragDrop || isRefreshingContainers || isHkHypothesisPreview}
                    containerMultiSelectState={getContainerMultiSelectState('low_priority')}
                    onLockSelected={() => void lockSelectedContainerTasks()}
                    lockSelectedAction={lockSelectedAction}
                    isLockingSelected={isLockingSelected}
                    highlightedTaskIds={highlightedLowPriority}
                    isContentLoading={isRefreshingContainers}
                    className="rounded-tr-none"
                  />
                </div>
                </div>
                </div>
                ) : null
              );
            })()}

          <div className={cn("mt-0 flex items-start gap-3", ((useDockedMap && timelineMapPanel.isOpen) || notesDockVisible) && "print:block")}>
            <div className="relative z-20 min-w-0 flex-1">
              {!showContainers && (
                <div className="mt-[17px] flex justify-end">
                  <button
                    type="button"
                    data-viewer-allow=""
                    onClick={() => {
                      setContainersManuallyCollapsed(false);
                      setContainersForcedOpen(true);
                    }}
                    className="relative z-10 -mb-[2px] inline-flex max-w-full items-center gap-1.5 rounded-t-lg border-2 border-b-0 border-custom-blue bg-custom-blue-light px-2.5 py-1 text-[12px] font-medium leading-tight text-custom-blue after:pointer-events-none after:absolute after:-bottom-[2px] after:left-0 after:right-0 after:h-[2px] after:bg-custom-blue-light"
                    aria-label="Apri i containers"
                    title="Apri i containers"
                  >
                    <ChevronDown className="h-4 w-4 shrink-0" />
                    <span>Apri i containers</span>
                  </button>
                </div>
              )}
              {isHkHypothesisPreview && selectedHkHypothesis && (
                <HkHypothesisSwitcher
                  hypotheses={hkHypotheses}
                  selectedId={selectedHkHypothesis.summary.id}
                  applyingId={applyingHypothesisId}
                  onSelect={setPreviewHypothesisId}
                  onApply={(hypothesis) => void applyHkHypothesis(hypothesis)}
                  onCancel={() => {
                    setHkHypotheses([]);
                    setPreviewHypothesisId(null);
                  }}
                />
              )}
              {/* Timeline View */}
              <div data-print-timeline className="relative">
                <TimelineView
                  personnel={[]}
                  tasks={displayedTimelineTasks}
                  selectedDate={selectedDate}
                  hasUnsavedChanges={hasUnsavedChanges}
                  onTaskMoved={handleTaskMoved}
                  isReadOnly={isWassManualLocked || isHkHypothesisPreview}
                  isLoadingDragDrop={isLoadingDragDrop || isRefreshingContainers}
                  loadingMessage={
                    isRefreshingContainers
                      ? "Sincronizzazione dati da ADAM"
                      : undefined
                  }
                  lastValidDragIndex={lastValidDragIndex}
                  draggingOverCleanerId={draggingOverCleanerId}
                  activeDragCleanerId={activeDragCleanerId}
                  searchTask={searchTask}
                  timelineMultiSelect={{
                    isActive: timelineMultiSelectActive,
                    selectedTasks: timelineSelectedTasks,
                    toggleMode: toggleTimelineMultiSelect,
                    toggleTask: toggleTimelineTask,
                    isTaskSelected: isTimelineTaskSelected,
                    getTaskOrder: getTimelineTaskOrder,
                  }}
                  preassignedAnimatedTaskIds={preassignedAnimatedTaskIds}
                  isOperationalDayStarted={isOperationalDayStarted}
                  onOperationalDayToggle={isAlgTest ? undefined : (started) => void handleOperationalDayToggle(started)}
                  isOperationalDaySwitchDisabled={isTimelineReadOnly || isSavingOperationalDay}
                  className={!showContainers ? "rounded-tr-none" : undefined}
                  onOpenStatistics={toggleStatistics}
                  onOpenMap={toggleMap}
                  statisticsOpen={timelineStatsPanel.isOpen}
                  mapOpen={timelineMapPanel.isOpen}
                />
                {!dockedMapVisible && (
                <TimelineFloatingPanel
                  side="right"
                  toggleVerticalOffset={52}
                  fitContent
                  hideClosedToggle
                  isOpen={timelineStatsPanel.isOpen}
                  onOpenChange={timelineStatsPanel.setIsOpen}
                  panel={timelineStatsPanel.panel}
                  onResetPanel={timelineStatsPanel.resetPanel}
                  toggleAriaLabel="Mostra statistiche"
                  toggleTitle="Mostra statistiche"
                  toggleIcon={<BarChart3 className="h-4 w-4" />}
                  dragTitle="Trascina statistiche"
                  closeAriaLabel="Nascondi statistiche"
                  closeTitle="Nascondi statistiche"
                  onPointerDown={timelineStatsPanel.handlePointerDown}
                  onPointerMove={timelineStatsPanel.handlePointerMove}
                  onPointerEnd={timelineStatsPanel.handlePointerEnd}
                >
                  <AssignmentTaskStatisticsPanel
                    variant={isOfficeScope ? "office" : "housekeeping"}
                    stats={assignmentStatistics}
                  />
                </TimelineFloatingPanel>
                )}
                {!useDockedMap && (
                <TimelineFloatingPanel
                  side="right"
                  hideClosedToggle
                  isOpen={timelineMapPanel.isOpen}
                  onOpenChange={timelineMapPanel.setIsOpen}
                  panel={timelineMapPanel.panel}
                  onResetPanel={timelineMapPanel.resetPanel}
                  toggleAriaLabel="Mostra mappa"
                  toggleTitle="Mostra mappa"
                  toggleIcon={<MapIcon className="h-4 w-4" />}
                  dragTitle="Trascina mappa"
                  closeAriaLabel="Nascondi mappa"
                  closeTitle="Nascondi mappa"
                  onPointerDown={timelineMapPanel.handlePointerDown}
                  onPointerMove={timelineMapPanel.handlePointerMove}
                  onPointerEnd={timelineMapPanel.handlePointerEnd}
                  contentClassName="border-custom-blue"
                  headerAction={
                    <button
                      type="button"
                      className={mapLayoutToggleClass}
                      title="Fissa la mappa a destra"
                      aria-label="Fissa la mappa a destra"
                      onClick={() => setMapLayout("docked")}
                    >
                      <Pin className="h-4 w-4" />
                    </button>
                  }
                >
                  <MapSection
                    tasks={displayedTimelineTasks}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    compact
                    className="h-full"
                    bodyClassName="flex flex-col"
                    mapClassName="h-full flex-1"
                    mapMinHeight={0}
                  />
                </TimelineFloatingPanel>
                )}
              </div>
            </div>
            <NoteOperativeDockSlot alignTop={!showContainers} />
            {useDockedMap && timelineMapPanel.isOpen && (
              <aside
                className={cn(
                  "sticky top-0 flex shrink-0 flex-col self-start print:!hidden",
                  !showContainers && "mt-[17px]",
                )}
                style={{ width: dockedMapWidth }}
              >
                <div className="relative h-[calc(100vh-1rem)] shrink-0">
                  <div
                    className="absolute inset-y-0 -left-2 z-30 flex w-4 cursor-ew-resize items-center justify-center"
                    title="Trascina per ridimensionare la mappa"
                    aria-label="Ridimensiona la mappa"
                    onPointerDown={resizeDockedMap}
                  >
                    <span className="h-10 w-1 rounded-full bg-custom-blue/70" />
                  </div>
                  <MapSection
                    tasks={allTasksWithAssignments}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    compact
                    className="h-full min-h-0 w-full border-custom-blue"
                    bodyClassName="flex min-h-0 flex-1 flex-col"
                    mapClassName="h-full min-h-0 flex-1"
                    mapMinHeight={0}
                    headerExtra={
                      <button
                        type="button"
                        data-viewer-allow=""
                        className={mapLayoutToggleClass}
                        title="Torna alla mappa fluttuante"
                        aria-label="Torna alla mappa fluttuante"
                        onClick={() => setMapLayout("floating")}
                      >
                        <PinOff className="h-4 w-4" />
                      </button>
                    }
                  />
                </div>
                {timelineStatsPanel.isOpen && (
                  <div className="mt-2 rounded-lg border-2 border-custom-blue bg-card shadow-sm">
                    <AssignmentTaskStatisticsPanel
                      variant={isOfficeScope ? "office" : "housekeeping"}
                      stats={assignmentStatistics}
                    />
                  </div>
                )}
              </aside>
            )}
          </div>
          {dragSequencePreview && (
            <div className="fixed bottom-4 right-4 z-[9999] bg-slate-900 text-white text-xs px-3 py-2 rounded shadow-lg pointer-events-none">
              <span className="opacity-80 mr-1">Posizione nella sequenza:</span>
              <span className="font-semibold">
                {dragSequencePreview.sequenceIndex}
              </span>
            </div>
          )}
          <DndRemoveZone
            scope="housekeeping"
            visible={isDraggingTimelineTask && !isWassManualLocked && !isLoadingDragDrop && !isRefreshingContainers}
            disabled={isWassManualLocked || isLoadingDragDrop || isRefreshingContainers}
          />
          <TaskCardDragOverlay
            activeItem={assignmentDnd.activeItem}
            activeDragTask={assignmentDnd.activeDragTask}
            activeRect={assignmentDnd.activeRect}
            insertTarget={assignmentDnd.insertTarget}
            tasks={displayedTimelineTasks}
            scope="housekeeping"
          />
        </DndContext>
        </MultiSelectContext.Provider>
        )}

      <AssignmentLoadingDialog
        open={isAssigning}
        title="Calcolo delle ipotesi"
        description="Sto preparando più giri diversi. Non chiudere la pagina finché non termina."
      />
      <AssignWorkloadDialog
        open={workloadDialogOpen}
        onOpenChange={setWorkloadDialogOpen}
        date={format(selectedDate, "yyyy-MM-dd")}
        scope={scopeValue}
        onConfirm={(choice) => {
          void startHousekeepingAssign(choice);
        }}
      />

      <AlertDialog open={triadeBlockMessage != null} onOpenChange={(open) => { if (!open) setTriadeBlockMessage(null); }}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Triade non rispettabile</AlertDialogTitle>
            <AlertDialogDescription>
              {triadeBlockMessage}
              {" "}L'assegnazione non è partita. Puoi aggiungere cleaner del livello mancante, oppure ignorare la triade e assegnare comunque.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const choice = pendingWorkload;
                setTriadeBlockMessage(null);
                if (choice) void startHousekeepingAssign(choice, true);
              }}
            >
              Ignora triade e assegna comunque
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showAlgTestRegenerateDialog} onOpenChange={setShowAlgTestRegenerateDialog}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Rigenera la giornata originale</AlertDialogTitle>
            <AlertDialogDescription>
              La prova torna allo stato originale di questa data. Le assegnazioni fatte qui vengono cancellate. I preassegnati non gestiti restano sul cleaner. Puoi rifarlo quante volte vuoi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowAlgTestRegenerateDialog(false);
                void (async () => {
                  try {
                    setIsRegeneratingAlgTest(true);
                    const year = selectedDate.getFullYear();
                    const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
                    const day = String(selectedDate.getDate()).padStart(2, "0");
                    const dateStr = `${year}-${month}-${day}`;
                    const response = await fetch("/api/alg-test/regenerate", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ date: dateStr, scope: "alg-test" }),
                    });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok || result?.success === false) {
                      throw new Error(result?.message || result?.error || "Rigenerazione non riuscita");
                    }
                    setHkHypotheses([]);
                    setPreviewHypothesisId(null);
                    await reloadAllTasks();
                    toast({
                      title: "Giornata originale ricaricata",
                      description: "Puoi rifare i test da capo. I preassegnati non gestiti sono rimasti sul cleaner.",
                    });
                  } catch (error) {
                    toast({
                      variant: "destructive",
                      title: "Rigenera",
                      description: error instanceof Error ? error.message : "Rigenerazione non riuscita",
                    });
                  } finally {
                    setIsRegeneratingAlgTest(false);
                  }
                })();
              }}
            >
              Rigenera
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showAdamRefreshDialog} onOpenChange={setShowAdamRefreshDialog}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Sync from ADAM</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                <p>
                  I containers vengono rigenerati da ADAM. I task già messi in timeline
                  restano sul cleaner dove li hai pianificati, se aggiorni solo i containers.
                </p>
                <div className="space-y-2 pt-1">
                  <Label className="text-foreground">Cosa sincronizzare</Label>
                  <RadioGroup
                    value={adamRefreshMode}
                    onValueChange={(value) => setAdamRefreshMode(value as AdamRefreshMode)}
                    className="gap-3"
                  >
                    <div className="flex items-start space-x-2">
                      <RadioGroupItem value="apt" id="refresh-mode-apt" className="mt-1" />
                      <Label htmlFor="refresh-mode-apt" className="font-normal leading-snug">
                        Solo containers e dati appartamento. Cleaner, sequenza e task in timeline restano.
                      </Label>
                    </div>
                    <div className="flex items-start space-x-2">
                      <RadioGroupItem
                        value="assignments"
                        id="refresh-mode-assignments"
                        className="mt-1"
                      />
                      <Label
                        htmlFor="refresh-mode-assignments"
                        className="font-normal leading-snug"
                      >
                        Anche assegnazioni: cleaner, sequenza e collaborazioni da ADAM, con ricalcolo di travel e orari.
                      </Label>
                    </div>
                  </RadioGroup>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={isRefreshingContainers}
              className="border-2 border-custom-blue"
            >
              Annulla
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isRefreshingContainers}
              onClick={(e) => {
                e.preventDefault();
                setShowAdamRefreshDialog(false);
                void runAdamContainersRefresh({ mode: adamRefreshMode });
              }}
              className="border-2 border-custom-blue bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
            >
              Conferma refresh
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={showUnlockConfirmDialog}
        onOpenChange={(open) => {
          setShowUnlockConfirmDialog(open);
          if (!open) setPendingLockedTasks([]);
        }}
      >
        <AlertDialogContent className="sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Task bloccate in WASS</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                <p>
                  ADAM richiede di spostare o riassegnare {pendingLockedTasks.length} task
                  attualmente locked. Confermi lo sblocco e l&apos;allineamento?
                </p>
                <ul className="max-h-40 overflow-y-auto rounded border p-2 text-xs text-foreground space-y-1">
                  {pendingLockedTasks.map((task) => (
                    <li key={task.task_id}>
                      #{task.logistic_code ?? task.task_id}
                      {task.locked_reason ? ` — ${task.locked_reason}` : ""}
                      {task.currentCleanerId || task.adamCleanerId
                        ? ` (cleaner ${task.currentCleanerId ?? "—"} → ${task.adamCleanerId ?? "—"})`
                        : ""}
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                isRefreshingContainersRef.current = false;
                setIsRefreshingContainers(false);
              }}
            >
              Annulla
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                setShowUnlockConfirmDialog(false);
                void runAdamContainersRefresh({
                  mode: pendingRefreshMode,
                  confirmUnlockLocked: true,
                  skipContainersRefresh: true,
                });
              }}
            >
              Sblocca e sincronizza
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </div>
  );
}