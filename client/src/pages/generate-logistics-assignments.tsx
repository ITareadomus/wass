import { useState, useEffect, useCallback, useRef, useMemo, type PointerEvent as ReactPointerEvent } from "react";
import { DndContext, MeasuringStrategy } from "@dnd-kit/core";
import { HousekeepingLogisticsSwitch } from "@/components/housekeeping-logistics-switch";
import { Link } from "wouter";
import { getStoredUserRole, isLogisticaRole } from "@/lib/auth-role";
import { useToast } from "@/hooks/use-toast";
import PriorityColumn from "@/components/drag-drop/priority-column";
import TaskCardDragOverlay from "@/components/drag-drop/task-card-drag-overlay";
import AssignedTasksSequenceSummary from "@/components/assigned-tasks-sequence-summary";
import LogisticsTimelineView from "@/components/timeline/logistics-timeline-view";
import { LogisticsQueueReorderDialog } from "@/components/timeline/logistics-queue-reorder-dialog";
import MapSection from "@/components/map/map-section";
import type { TaskType } from "@shared/schema";
import {
  mergeLogisticsExecutionStatusIntoAssignments,
  pickLogisticsExecutionStatusFields,
} from "@shared/logistics-task-execution-status";
import { useLogisticsExecutionStatusPoll } from "@/hooks/use-logistics-execution-status-poll";
import { isWorkDateHistoricallyLocked, isWorkDateInPast } from "@shared/work-date-access";
import {
  bindLogisticsProgramPoll,
  markLogisticsProgramCatchupDone,
  nudgeLogisticsProgramPoll,
} from "@/lib/logistics-program-poll";
import type { LogisticsAssignedSyncNotice } from "@shared/logistics-assigned-sync-diff";
import {
  appendLogisticsAdamSyncNotice,
  readLogisticsAdamSyncHistory,
  writeLogisticsAdamSyncHistory,
} from "@/lib/logistics-adam-sync-history";
import { ensureProgramPollClock, flushProgramPollTick } from "@/lib/program-poll-clock";
import { NoteOperativeDockSlot, PassaggioConsegneButton } from "@/components/passaggio-consegne-dialog";
import { useNoteOperativeDockVisible } from "@/lib/note-operative-layout";
import {
  CalendarIcon,
  KeyRound,
  RefreshCw,
  Search,
  Map as MapIcon,
  BarChart3,
  ChevronUp,
  ChevronDown,
  Pin,
  PinOff,
} from "lucide-react";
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
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PageViewportCentered } from "@/components/page-viewport-centered";
import { isTaskLocked } from "@/lib/taskValidation";
import { isEquivalentStraordinariaTask } from "@/lib/housekeeping-intervention-type";
import { buildSequenceSummaryGroupsFromDriverAssignments } from "@/lib/sequence-summary";
import {
  isLogisticsRemovedLeftoverTask,
  logisticsLaneStaffId,
  resolveLogisticsLaneStaffId,
  splitLogisticsAssignmentLanes,
} from "@shared/logistics-removed-leftover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AssignmentLoadingDialog } from "@/components/dialogs/assignment-loading-dialog";
import { LogisticsHypothesisSwitcher } from "@/components/dialogs/logistics-hypothesis-switcher";
import { LogisticsDeliveryQuotaDialog } from "@/components/dialogs/logistics-delivery-quota-dialog";
import { LogisticsStartChoiceDialog } from "@/components/dialogs/logistics-start-choice-dialog";
import type {
  LogisticsPreferredStartsPayload,
  LogisticsZoneDriverAssignmentsPayload,
  LogisticsZoneStartPlan,
  LogisticsZoneTaskIdsPayload,
} from "@shared/logistics-zone-start-plan";
import {
  mergeHypothesisPreviewAssignments,
  type LogisticsHypothesisPickerItem,
} from "@/lib/logistics-hypothesis-preview";
import {
  DndRemoveZone,
  useLogisticsDnd,
  type DndDropOperation,
  type DndInsertTarget,
} from "@/lib/dnd";

function readSharedWorkDate(): Date {
  const savedDate = localStorage.getItem("selected_work_date");
  if (!savedDate) return new Date();
  const [year, month, day] = savedDate.split("-").map(Number);
  if (!year || !month || !day) return new Date();
  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function getCurrentUsername(): string {
  try {
    const raw = localStorage.getItem("user");
    if (raw) {
      const u = JSON.parse(raw);
      return u.username || "unknown";
    }
  } catch {
    /* ignore */
  }
  return "unknown";
}

const getDefaultTimelineMapPanel = () => getDefaultTimelineFloatingPanel("right");
const getDefaultTimelineStatsPanel = () =>
  getDefaultTimelineFloatingPanel("right", { width: 320, height: 320 });

const LOGISTICS_MAP_LAYOUT_KEY = "logistics_map_layout";
const LOGISTICS_DOCKED_MAP_MIN_WIDTH = 1280;
const LOGISTICS_DOCKED_MAP_WIDTH_KEY = "logistics_docked_map_width";
const DOCKED_MAP_MIN_PX = 280;
const DOCKED_MAP_MAX_PX = 840;

function readDockedMapWidth(): number {
  try {
    const value = Number(localStorage.getItem(LOGISTICS_DOCKED_MAP_WIDTH_KEY));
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

type LogisticsMapLayout = "floating" | "docked";

function readLogisticsMapLayout(): LogisticsMapLayout {
  try {
    return localStorage.getItem(LOGISTICS_MAP_LAYOUT_KEY) === "docked" ? "docked" : "floating";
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

/** Task logistics da API / PostgreSQL (snake_case) */
interface LogisticsTask {
  task_id?: number | string;
  logistic_code?: string | null;
  client_id?: number | null;
  address?: string | null;
  apt_code?: string | null;
  alias?: string | null;
  customer_name?: string | null;
  customer_reference?: string | null;
  /** Minuti da DB — usati solo per larghezza card (come duration nei TaskCard housekeeping) */
  cleaning_time?: number | null;
  type_apt?: string | null;
  confirmed_operation?: boolean | number | null;
  locked?: boolean | null;
  locked_reason?: string | null;
  duplicate_group_id?: string | null;
  duplicate_group_size_active?: number | null;
  is_duplicate_active?: boolean | null;
  checkout_date?: string | null;
  checkout_time?: string | null;
  checkin_date?: string | null;
  checkin_time?: string | null;
  pax_in?: number | null;
  pax_out?: number | null;
  operation_id?: number | null;
  premium?: boolean | null;
  straordinaria?: boolean | null;
  lat?: string | null;
  lng?: string | null;
  logistics_task_kind?: string | null;
  logistics_task_kind_source?: string | null;
  cleaner_id?: number | null;
  cleaner_sequence?: number | null;
  priority?: string | null;
  sort_order?: number | null;
}

interface LogisticsTaskLists {
  early_out: LogisticsTask[];
  high_priority: LogisticsTask[];
  low_priority: LogisticsTask[];
}

type LogisticsContainerKey = keyof LogisticsTaskLists;

const EMPTY_LOGISTICS_TASK_LISTS: LogisticsTaskLists = {
  early_out: [],
  high_priority: [],
  low_priority: [],
};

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

function parseLogisticsTaskLists(data: any): LogisticsTaskLists {
  return {
    early_out: containerTasks(data?.containers?.early_out) as LogisticsTask[],
    high_priority: containerTasks(data?.containers?.high_priority) as LogisticsTask[],
    low_priority: containerTasks(data?.containers?.low_priority) as LogisticsTask[],
  };
}

/** Come `formatDuration` in generate-assignments.tsx */
function formatDurationMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours}.${mins.toString().padStart(2, "0")}`;
}

/** Converte riga API logistics → TaskType per PriorityColumn / TaskCard (housekeeping) */
function convertLogisticsRawToTask(
  raw: LogisticsTask,
  priority: "early_out" | "high_priority" | "low_priority"
): TaskType {
  const cleaning =
    typeof raw.cleaning_time === "number" && Number.isFinite(raw.cleaning_time)
      ? raw.cleaning_time
      : 0;
  const duration = formatDurationMinutes(cleaning);
  const name = String(raw.logistic_code ?? raw.task_id ?? "N/A");
  const id = String(raw.task_id ?? name);
  const priorityUi: "early-out" | "high" | "low" =
    priority === "early_out" ? "early-out" : priority === "high_priority" ? "high" : "low";

  const co = raw.confirmed_operation;
  const confirmed_operation =
    typeof co === "boolean" ? co : typeof co === "number" ? co !== 0 : undefined;

  const convertedTask: TaskType & {
    duplicate_group_id?: string;
    duplicate_group_size_active?: number;
    is_duplicate_active?: boolean;
  } = {
    id,
    name,
    alias: raw.alias ?? undefined,
    type: String(raw.customer_name || `Client ${raw.client_id ?? ""}`),
    duration,
    priority: priorityUi,
    assignedTo: null,
    status: "pending",
    scheduledTime: null,
    address: raw.address != null ? String(raw.address) : undefined,
    apt_code: raw.apt_code != null ? String(raw.apt_code).trim() || undefined : undefined,
    lat: raw.lat != null ? String(raw.lat) : undefined,
    lng: raw.lng != null ? String(raw.lng) : undefined,
    premium: Boolean(raw.premium),
    straordinaria: isEquivalentStraordinariaTask(raw),
    confirmed_operation,
    checkout_date: raw.checkout_date != null ? String(raw.checkout_date) : undefined,
    checkout_time: raw.checkout_time != null ? String(raw.checkout_time) : undefined,
    checkin_date: raw.checkin_date != null ? String(raw.checkin_date) : undefined,
    checkin_time: raw.checkin_time != null ? String(raw.checkin_time) : undefined,
    pax_in: typeof raw.pax_in === "number" ? raw.pax_in : undefined,
    pax_out: typeof raw.pax_out === "number" ? raw.pax_out : undefined,
    operation_id: typeof raw.operation_id === "number" ? raw.operation_id : undefined,
    customer_name: raw.customer_name != null ? String(raw.customer_name) : undefined,
    customer_reference:
      raw.customer_reference != null ? String(raw.customer_reference) : undefined,
    type_apt: raw.type_apt != null ? String(raw.type_apt) : undefined,
    locked: Boolean(raw.locked),
    locked_reason: raw.locked_reason != null ? String(raw.locked_reason) : undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(raw.logistics_task_kind != null
      ? { logistics_task_kind: String(raw.logistics_task_kind) }
      : {}),
    ...(raw.logistics_task_kind_source != null
      ? { logistics_task_kind_source: String(raw.logistics_task_kind_source) }
      : {}),
    ...(raw.cleaner_id != null && Number.isFinite(Number(raw.cleaner_id))
      ? { cleaner_id: Number(raw.cleaner_id) }
      : {}),
    ...(raw.cleaner_sequence != null && Number.isFinite(Number(raw.cleaner_sequence))
      ? { cleaner_sequence: Number(raw.cleaner_sequence) }
      : {}),
    ...(typeof raw.task_id !== "undefined"
      ? { task_id: Number(raw.task_id) }
      : {}),
  };

  convertedTask.duplicate_group_id =
    raw.duplicate_group_id != null ? String(raw.duplicate_group_id) : undefined;
  convertedTask.duplicate_group_size_active = Number(raw.duplicate_group_size_active || 0);
  convertedTask.is_duplicate_active = Boolean(raw.is_duplicate_active);
  return convertedTask as TaskType;
}

function priorityUiFromTimelineTask(t: any): "early-out" | "high" | "low" {
  const p = String(t?.priority || "").toLowerCase();
  if (["early_out", "early-out", "earlyout", "early_out_assignment", "eo"].includes(p)) return "early-out";
  if (["high_priority", "high-priority", "highpriority", "high", "high_priority_assignment", "hp"].includes(p)) return "high";
  return "low";
}

function convertLogisticsTimelineTaskToMapTask(task: any, driverId: number): TaskType {
  const cleaning = Number(task?.cleaning_time) || 0;
  const hours = Math.floor(cleaning / 60);
  const mins = cleaning % 60;
  const co = task?.confirmed_operation;
  const confirmed_operation =
    typeof co === "boolean" ? co : typeof co === "number" ? co !== 0 : undefined;

  return {
    id: String(task?.task_id ?? task?.id ?? ""),
    name: String(task?.logistic_code ?? task?.task_id ?? task?.id ?? "N/A"),
    alias: task?.alias ?? undefined,
    type: String(task?.customer_name || ""),
    duration: `${hours}.${String(mins).padStart(2, "0")}`,
    priority: priorityUiFromTimelineTask(task),
    assignedTo: null,
    status: "pending",
    scheduledTime: task?.start_time ?? null,
    address: task?.address != null ? String(task.address) : undefined,
    apt_code: task?.apt_code != null ? String(task.apt_code).trim() || undefined : undefined,
    lat: task?.lat != null ? String(task.lat) : undefined,
    lng: task?.lng != null ? String(task.lng) : undefined,
    premium: Boolean(task?.premium),
    straordinaria: Boolean(task?.straordinaria),
    confirmed_operation,
    checkout_date: task?.checkout_date != null ? String(task.checkout_date) : undefined,
    checkout_time: task?.checkout_time != null ? String(task.checkout_time) : undefined,
    checkin_date: task?.checkin_date != null ? String(task.checkin_date) : undefined,
    checkin_time: task?.checkin_time != null ? String(task.checkin_time) : undefined,
    pax_in: task?.pax_in != null && task?.pax_in !== "" ? Number(task.pax_in) : undefined,
    pax_out: task?.pax_out != null && task?.pax_out !== "" ? Number(task.pax_out) : undefined,
    operation_id: typeof task?.operation_id === "number" ? task.operation_id : undefined,
    customer_name: task?.customer_name != null ? String(task.customer_name) : undefined,
    customer_reference: task?.customer_reference != null ? String(task.customer_reference) : undefined,
    type_apt: task?.type_apt != null ? String(task.type_apt) : undefined,
    locked: Boolean(task?.locked),
    locked_reason: task?.locked_reason != null ? String(task.locked_reason) : undefined,
    is_finished: Boolean(task?.is_finished ?? task?.isFinished),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(task?.logistics_task_kind != null
      ? { logistics_task_kind: String(task.logistics_task_kind) }
      : {}),
    ...(task?.logistics_task_kind_source != null
      ? { logistics_task_kind_source: String(task.logistics_task_kind_source) }
      : {}),
    ...(task?.cleaner_id != null && Number.isFinite(Number(task.cleaner_id))
      ? { cleaner_id: Number(task.cleaner_id) }
      : {}),
    ...(task?.cleaner_sequence != null && Number.isFinite(Number(task.cleaner_sequence))
      ? { cleaner_sequence: Number(task.cleaner_sequence) }
      : {}),
    ...pickLogisticsExecutionStatusFields(task),
    ...( { assignedCleaner: driverId, sequence: task?.sequence } as any ),
  } as TaskType;
}

/** Stessa logica di evidenziazione ricerca usata in generate-assignments (PriorityColumn + TaskCard). */
function highlightedIdsForSearch(
  tasks: TaskType[],
  searchTask: string,
  containerHighlightTaskId?: string | null
): Set<string> {
  const result = new Set<string>();

  if (containerHighlightTaskId) {
    const matchingTask = tasks.find((task) =>
      String((task as any).id || (task as any).task_id || "") === containerHighlightTaskId
    );
    if (matchingTask) {
      result.add(containerHighlightTaskId);
    }
  }

  const q = searchTask.trim();
  if (!q) return result;
  const lowerSearch = q.toLowerCase();
  for (const task of tasks) {
    const taskId = String((task as any).id || (task as any).task_id || "");
    const logisticCode = String((task as any).logisticCode || (task as any).logistic_code || task.name || "");
    const address = String(task.address || "");
    const customerName = String(task.customer_name || "");
    const alias = String(task.alias || "");
    const customerReference = String(task.customer_reference || "");
    if (
      taskId.toLowerCase().includes(lowerSearch) ||
      logisticCode.toLowerCase().includes(lowerSearch) ||
      address.toLowerCase().includes(lowerSearch) ||
      customerName.toLowerCase().includes(lowerSearch) ||
      alias.toLowerCase().includes(lowerSearch) ||
      customerReference.toLowerCase().includes(lowerSearch)
    ) {
      result.add(taskId);
    }
  }
  return result;
}

function containerTasks(container: any): any[] {
  if (!container) return [];
  if (Array.isArray(container)) return container;
  if (Array.isArray(container.tasks)) return container.tasks;
  return [];
}

/** Evita SyntaxError su `response.json()` quando il body è HTML (es. SPA fallback / porta sbagliata). */
async function parseFetchJsonOrFallback<T>(res: Response, fallback: T): Promise<T> {
  const raw = await res.text();
  if (!res.ok) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function parseFetchJsonStrictWhenOk(res: Response, notOkMessage: string): Promise<unknown> {
  const raw = await res.text();
  if (!res.ok) throw new Error(notOkMessage);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(
      raw.trimStart().startsWith("<")
        ? "Risposta HTML al posto di JSON: apri l'app con npm run dev (Express + Vite sulla stessa porta, es. 5000), non solo il dev server Vite su un'altra porta."
        : "Risposta non valida dal server (non JSON)."
    );
  }
}

/** Task timeline → TaskType per ricerca / drag */
function timelineRowToTaskType(t: any, fallbackPriority: TaskType["priority"]): TaskType {
  const cleaning = Number(t.cleaning_time) || 0;
  const hours = Math.floor(cleaning / 60);
  const mins = cleaning % 60;
  const pr = String(t.priority || "").toLowerCase();
  let priorityUi: TaskType["priority"] = fallbackPriority;
  if (["early_out", "early-out", "earlyout", "early_out_assignment", "eo"].includes(pr)) {
    priorityUi = "early-out";
  } else if (
    ["high_priority", "high-priority", "highpriority", "high", "high_priority_assignment", "hp"].includes(pr)
  ) {
    priorityUi = "high";
  } else if (
    ["low_priority", "low-priority", "lowpriority", "low", "low_priority_assignment", "lp"].includes(pr)
  ) {
    priorityUi = "low";
  }
  return {
    id: String(t.task_id),
    name: String(t.logistic_code ?? t.task_id),
    type: String(t.customer_name || ""),
    duration: `${hours}.${String(mins).padStart(2, "0")}`,
    priority: priorityUi,
    assignedTo: null,
    status: "pending",
    scheduledTime: t.start_time ?? null,
    address: t.address != null ? String(t.address) : undefined,
    apt_code: t.apt_code != null ? String(t.apt_code).trim() || undefined : undefined,
    premium: Boolean(t.premium),
    straordinaria: isEquivalentStraordinariaTask(t),
    locked: Boolean(t.locked),
    locked_reason: t.locked_reason != null ? String(t.locked_reason) : undefined,
    is_finished: Boolean(t.is_finished ?? t.isFinished),
    customer_name: t.customer_name != null ? String(t.customer_name) : undefined,
    customer_reference: t.customer_reference != null ? String(t.customer_reference) : undefined,
    alias: t.alias != null ? String(t.alias) : undefined,
    start_time: t.start_time != null ? String(t.start_time) : undefined,
    end_time: t.end_time != null ? String(t.end_time) : undefined,
    travel_time: t.travel_time != null ? Number(t.travel_time) : undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...pickLogisticsExecutionStatusFields(t),
  };
}

const LOGISTICS_SEND_DRIVERS_ATTENTION_PREFIX = "wass:logistics-send-drivers-attention:";

function readLogisticsSendDriversAttention(workDate: string): boolean {
  try {
    return sessionStorage.getItem(`${LOGISTICS_SEND_DRIVERS_ATTENTION_PREFIX}${workDate}`) === "1";
  } catch {
    return false;
  }
}

function writeLogisticsSendDriversAttention(workDate: string, pending: boolean) {
  try {
    const key = `${LOGISTICS_SEND_DRIVERS_ATTENTION_PREFIX}${workDate}`;
    if (pending) sessionStorage.setItem(key, "1");
    else sessionStorage.removeItem(key);
  } catch {
    /* promemoria non persistito */
  }
}

export default function GenerateLogisticsAssignments() {
  const { toast } = useToast();
  // Chi vede solo la logistica apre sempre oggi. Gli altri usano la stessa data di housekeeping.
  const [selectedDate, setSelectedDate] = useState<Date>(() =>
    isLogisticaRole(getStoredUserRole()) ? new Date() : readSharedWorkDate()
  );
  const [sendToDriversAttention, setSendToDriversAttention] = useState(() =>
    readLogisticsSendDriversAttention(format(selectedDate, "yyyy-MM-dd"))
  );

  useEffect(() => {
    setSendToDriversAttention(
      readLogisticsSendDriversAttention(format(selectedDate, "yyyy-MM-dd"))
    );
  }, [selectedDate]);
  const [searchTask, setSearchTask] = useState("");
  const [mapLayout, setMapLayoutState] = useState<LogisticsMapLayout>(readLogisticsMapLayout);
  const [dockedMapWidth, setDockedMapWidth] = useState(readDockedMapWidth);
  const isWideEnoughForDockedMap = useMinWidth(LOGISTICS_DOCKED_MAP_MIN_WIDTH);
  const useDockedMap = mapLayout === "docked" && isWideEnoughForDockedMap;
  const notesDockVisible = useNoteOperativeDockVisible();
  const timelineMapPanel = useTimelineFloatingPanel("right", getDefaultTimelineMapPanel);
  const timelineStatsPanel = useTimelineFloatingPanel("right", getDefaultTimelineStatsPanel);

  const setMapLayout = useCallback((next: LogisticsMapLayout) => {
    setMapLayoutState(next);
    try {
      localStorage.setItem(LOGISTICS_MAP_LAYOUT_KEY, next);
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
          localStorage.setItem(LOGISTICS_DOCKED_MAP_WIDTH_KEY, String(width));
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

  const [containerHighlightTaskId, setContainerHighlightTaskId] = useState<string | null>(null);
  const containerHighlightRef = useRef<string | null>(null);

  const [isRunningLogisticsOptimizer, setIsRunningLogisticsOptimizer] = useState(false);
  const [logisticsHypotheses, setLogisticsHypotheses] = useState<LogisticsHypothesisPickerItem[]>([]);
  const [previewHypothesisId, setPreviewHypothesisId] = useState<string | null>(null);
  const [applyingHypothesisId, setApplyingHypothesisId] = useState<string | null>(null);
  const [zoneStartPlan, setZoneStartPlan] = useState<LogisticsZoneStartPlan | null>(null);
  const [showStartChoiceDialog, setShowStartChoiceDialog] = useState(false);
  const [showDeliveryQuotaDialog, setShowDeliveryQuotaDialog] = useState(false);
  const [isPlanningZoneStarts, setIsPlanningZoneStarts] = useState(false);
  const [showMissingLogisticsKindWarningDialog, setShowMissingLogisticsKindWarningDialog] = useState(false);
  const [missingLogisticsKindTaskCount, setMissingLogisticsKindTaskCount] = useState(0);
  const [missingLogisticsKindTaskCodes, setMissingLogisticsKindTaskCodes] = useState<string[]>([]);
  const [showMissingLogisticsKindTaskCodesList, setShowMissingLogisticsKindTaskCodesList] = useState(false);
  const [logisticsTaskLists, setLogisticsTaskLists] = useState<LogisticsTaskLists>(EMPTY_LOGISTICS_TASK_LISTS);
  const [logisticsDrivers, setLogisticsDrivers] = useState<
    Array<{
      id: number;
      name?: string;
      lastname?: string;
      role?: string;
      premium?: boolean;
      start_time?: string | null;
      isRemoved?: boolean;
      leftoverLane?: boolean;
    }>
  >([]);
  const [logisticsDriversAssignments, setLogisticsDriversAssignments] = useState<
    Array<{
      driver: {
        id: number;
        name?: string;
        lastname?: string;
        role?: string;
        premium?: boolean;
        start_time?: string | null;
        isRemoved?: boolean;
        leftoverLane?: boolean;
      };
      tasks: any[];
    }>
  >([]);
  const [isLoadingDragDrop, setIsLoadingDragDrop] = useState(false);
  const [isDraggingTimelineTask, setIsDraggingTimelineTask] = useState(false);
  const [queueReorderDriverId, setQueueReorderDriverId] = useState<number | null>(null);
  const [draggingOverDriverId, setDraggingOverDriverId] = useState<number | null>(null);
  /** Nasconde i containers anche se restano task non locked. Il resoconto resta visibile. */
  const [containersManuallyCollapsed, setContainersManuallyCollapsed] = useState(false);
  /** Riapre i containers a mano anche se vuoti o con soli task locked. */
  const [containersForcedOpen, setContainersForcedOpen] = useState(false);
  const [activeDragDriverId, setActiveDragDriverId] = useState<number | null>(null);
  /** Estrazione / refresh da ADAM al cambio data (come checkAndAutoLoadSavedAssignments + extractData su HK) */
  const [isExtractingLogistics, setIsExtractingLogistics] = useState(false);
  const selectedWorkDateKey = format(selectedDate, "yyyy-MM-dd");
  const [adamSyncHistory, setAdamSyncHistory] = useState<LogisticsAssignedSyncNotice[]>(() =>
    readLogisticsAdamSyncHistory(format(selectedDate, "yyyy-MM-dd"))
  );
  const adamSyncHistoryDateRef = useRef(selectedWorkDateKey);
  if (adamSyncHistoryDateRef.current !== selectedWorkDateKey) {
    adamSyncHistoryDateRef.current = selectedWorkDateKey;
    setAdamSyncHistory(readLogisticsAdamSyncHistory(selectedWorkDateKey));
  }
  const [extractionStep, setExtractionStep] = useState("Inizializzazione...");
  /** Allinea titolo e riga "Step x/2" al loader housekeeping */
  const [logisticsLoaderKind, setLogisticsLoaderKind] = useState<
    "extract" | "load-tasks" | "general"
  >("general");
  const [lastValidDragIndex, setLastValidDragIndex] = useState<number | null>(null);
  const lastValidDragIndexRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const dragTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isExtractingLogisticsRef = useRef(false);
  const logisticsProgramBlockedRef = useRef(false);

  const isTimelineReadOnly = isWorkDateHistoricallyLocked(selectedDate);

  const [multiSelectModes, setMultiSelectModes] = useState({
    early_out: false,
    high_priority: false,
    low_priority: false,
  });
  const [selectedTasks, setSelectedTasks] = useState<
    Array<{ taskId: string; order: number; container: string }>
  >([]);
  const [isLockingSelected, setIsLockingSelected] = useState(false);
  const [timelineMultiSelectActive, setTimelineMultiSelectActive] = useState(false);
  const [timelineSelectedTasks, setTimelineSelectedTasks] = useState<
    Array<{ taskId: string; order: number; cleanerId: number }>
  >([]);
  const isAnyMultiSelectActive =
    multiSelectModes.early_out || multiSelectModes.high_priority || multiSelectModes.low_priority;

  const toggleMode = useCallback(() => {
    const next = !isAnyMultiSelectActive;
    if (next) {
      setTimelineMultiSelectActive(false);
      setTimelineSelectedTasks([]);
    }
    setMultiSelectModes({
      early_out: next,
      high_priority: next,
      low_priority: next,
    });
    if (!next) setSelectedTasks([]);
  }, [isAnyMultiSelectActive]);

  const toggleTask = useCallback((taskId: string, container?: string) => {
    setSelectedTasks((prev) => {
      const existing = prev.find((task) => task.taskId === taskId);
      if (existing) return prev.filter((task) => task.taskId !== taskId);
      const maxOrder = prev.length > 0 ? Math.max(...prev.map((task) => task.order)) : 0;
      return [...prev, { taskId, order: maxOrder + 1, container: container ?? "high_priority" }];
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedTasks([]);
    setTimelineSelectedTasks([]);
  }, []);

  const isTaskSelected = useCallback(
    (taskId: string) => selectedTasks.some((task) => task.taskId === taskId),
    [selectedTasks],
  );

  const getTaskOrder = useCallback(
    (taskId: string) => selectedTasks.find((task) => task.taskId === taskId)?.order,
    [selectedTasks],
  );

  const getContainerMultiSelectState = useCallback(
    (container: "early_out" | "high_priority" | "low_priority") => ({
      isActive: isAnyMultiSelectActive,
      toggleMode,
      selectedTasks,
      toggleTask: (taskId: string) => toggleTask(taskId, container),
      clearSelection,
      isTaskSelected,
      getTaskOrder,
    }),
    [isAnyMultiSelectActive, toggleMode, selectedTasks, toggleTask, clearSelection, isTaskSelected, getTaskOrder],
  );

  const toggleTimelineMultiSelect = useCallback(() => {
    setTimelineMultiSelectActive((prev) => {
      const next = !prev;
      if (next) {
        setMultiSelectModes({ early_out: false, high_priority: false, low_priority: false });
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

  const isTimelineTaskSelected = useCallback(
    (taskId: string) => timelineSelectedTasks.some((task) => task.taskId === taskId),
    [timelineSelectedTasks],
  );

  const getTimelineTaskOrder = useCallback(
    (taskId: string) => timelineSelectedTasks.find((task) => task.taskId === taskId)?.order,
    [timelineSelectedTasks],
  );

  useEffect(() => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    localStorage.setItem("selected_logistics_work_date", dateStr);
    if (isLogisticaRole(getStoredUserRole())) return;
    localStorage.setItem("selected_work_date", dateStr);
    window.dispatchEvent(new Event("selected-work-date-change"));
  }, [selectedDate]);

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

  const handleDateSelect = (date: Date | undefined) => {
    if (date) {
      setLogisticsHypotheses([]);
      setPreviewHypothesisId(null);
      setShowStartChoiceDialog(false);
      setZoneStartPlan(null);
      setSelectedDate(date);
    }
  };

  const clearHypothesisPreview = useCallback(() => {
    setLogisticsHypotheses([]);
    setPreviewHypothesisId(null);
    setApplyingHypothesisId(null);
    setContainersManuallyCollapsed(false);
  }, []);

  /** Carica solo da PostgreSQL (GET), senza rigenerare da ADAM — come loadTasks dopo mount su HK */
  const loadLogisticsContainers = useCallback(async (date: Date) => {
    const dateStr = format(date, "yyyy-MM-dd");
    try {
      const getRes = await fetch(`/api/logistics-containers?date=${dateStr}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
      });
      const data = await parseFetchJsonStrictWhenOk(
        getRes,
        "Impossibile caricare i containers logistics"
      );
      setLogisticsTaskLists(parseLogisticsTaskLists(data));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Errore sconosciuto";
      toast({
        variant: "destructive",
        title: "Errore caricamento",
        description: msg,
      });
    }
  }, [toast]);

  const loadLogisticsTimelineState = useCallback(async (
    date: Date,
    options?: { preserveSchedule?: boolean }
  ) => {
    const dateStr = format(date, "yyyy-MM-dd");
    const preserve = options?.preserveSchedule ? "&preserveSchedule=1" : "";
    try {
      const [selRes, tlRes] = await Promise.all([
        fetch(`/api/selected-logistics-drivers?date=${dateStr}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
        }),
        fetch(`/api/logistics-timeline?date=${dateStr}${preserve}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
        }),
      ]);
      const sel = await parseFetchJsonOrFallback(selRes, { drivers: [] as unknown[] });
      const tl = await parseFetchJsonOrFallback(tlRes, { drivers_assignments: [] as unknown[] });
      const selDrivers = sel.drivers || [];
      const fromTl = tl.drivers_assignments || [];
      const selectedIds = new Set(selDrivers.map((d: { id: number }) => d.id));
      const mergedByDriver = new Map<number, { driver: any; tasks: any[] }>();
      for (const row of fromTl) {
        const driverId = Number(row?.driver?.id);
        if (!Number.isFinite(driverId)) continue;
        const existing = mergedByDriver.get(driverId);
        const tasks = Array.isArray(row.tasks) ? row.tasks : [];
        if (existing) {
          existing.tasks = [...existing.tasks, ...tasks];
        } else {
          mergedByDriver.set(driverId, {
            ...row,
            driver: { ...row.driver },
            tasks: [...tasks],
          });
        }
      }
      const mergedTl = [...mergedByDriver.values()];

      const mergedSelected = selDrivers.map((d: { id: number; name?: string; lastname?: string }) => {
        const hit = mergedTl.find((x: { driver?: { id: number } }) => x.driver?.id === d.id);
        return hit
          ? { ...hit, driver: { ...hit.driver, ...d, isRemoved: false } }
          : { driver: d, tasks: [] };
      });

      const orphanRows = mergedTl.filter(
        (x: { driver?: { id: number }; tasks?: unknown[] }) =>
          x.driver?.id != null &&
          !selectedIds.has(x.driver.id) &&
          (x.tasks?.length || 0) > 0
      );

      const assignments = splitLogisticsAssignmentLanes([
        ...mergedSelected,
        ...orphanRows.map((row: { driver: { id: number }; tasks: unknown[] }) => ({
          ...row,
          driver: { ...row.driver, isRemoved: true as const },
        })),
      ]);

      setLogisticsDrivers(
        assignments.map((row: { driver: (typeof selDrivers)[number] & { isRemoved?: boolean; leftoverLane?: boolean } }) => row.driver)
      );
      setLogisticsDriversAssignments(assignments);
    } catch (e) {
      console.error("loadLogisticsTimelineState", e);
      setLogisticsDrivers([]);
      setLogisticsDriversAssignments([]);
    }
  }, []);

  const reloadLogisticsPage = useCallback(async (options?: { preserveSchedule?: boolean }) => {
    await loadLogisticsContainers(selectedDate);
    await loadLogisticsTimelineState(selectedDate, options);
  }, [selectedDate, loadLogisticsContainers, loadLogisticsTimelineState]);

  const hasTimelineAssignments = logisticsDriversAssignments.some(
    (row) => (row.tasks?.length || 0) > 0
  );

  useLogisticsExecutionStatusPoll({
    workDate: format(selectedDate, "yyyy-MM-dd"),
    enabled: !isExtractingLogistics && hasTimelineAssignments && logisticsHypotheses.length === 0,
    isPaused: () => isDraggingRef.current || isLoadingDragDrop,
    onStatuses: (statuses) => {
      setLogisticsDriversAssignments((prev) => {
        const { assignments, changed } = mergeLogisticsExecutionStatusIntoAssignments(
          prev,
          statuses
        );
        return changed ? assignments : prev;
      });
    },
    onScheduleUpdated: () => {
      void loadLogisticsTimelineState(selectedDate, { preserveSchedule: true });
    },
  });

  // TaskCard chiama window.reloadAllTasks dopo lock/unlock: senza questo hook
  // i metadati duplicate_* restano stale e la grafica dei doppi non si spegne.
  useEffect(() => {
    (window as any).reloadAllTasks = reloadLogisticsPage;
    return () => {
      if ((window as any).reloadAllTasks === reloadLogisticsPage) {
        delete (window as any).reloadAllTasks;
      }
    };
  }, [reloadLogisticsPage]);

  /**
   * Data passata: solo PostgreSQL. Data oggi/futura: se la timeline ha già task si mostra quella,
   * senza riscrivere gli orari del giro; il polling programma fa poi il catch-up da ADAM/HK.
   * Timeline vuota: extract driver + refresh containers.
   */
  useEffect(() => {
    let cancelled = false;
    const date = selectedDate;
    const dateStr = format(date, "yyyy-MM-dd");

    const run = async () => {
      if (isWorkDateHistoricallyLocked(date)) {
        isExtractingLogisticsRef.current = false;
        markLogisticsProgramCatchupDone("");
        await loadLogisticsContainers(date);
        await loadLogisticsTimelineState(date, { preserveSchedule: true });
        return;
      }

      isExtractingLogisticsRef.current = true;
      markLogisticsProgramCatchupDone("");
      setIsExtractingLogistics(true);
      setLogisticsLoaderKind("general");
      setExtractionStep("Caricamento dati...");

      try {
        const tlRes = await fetch(`/api/logistics-timeline?date=${encodeURIComponent(dateStr)}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
        });

        if (cancelled) return;

        const timeline = await parseFetchJsonOrFallback(tlRes, {} as Record<string, unknown>);
        const hasTimelineWork = (timeline.drivers_assignments || []).some(
          (da: { tasks?: unknown[] }) => Array.isArray(da.tasks) && da.tasks.length > 0
        );
        const metadataOk = timeline.metadata?.date === dateStr;

        if (hasTimelineWork && metadataOk) {
          setLogisticsLoaderKind("load-tasks");
          setExtractionStep("Caricamento task nei contenitori...");
          await loadLogisticsContainers(date);
          await loadLogisticsTimelineState(date, { preserveSchedule: true });
          setExtractionStep("Dati caricati!");
          await new Promise((resolve) => setTimeout(resolve, 100));
          return;
        }

        if (isWorkDateInPast(date)) {
          setLogisticsLoaderKind("load-tasks");
          setExtractionStep("Caricamento task nei contenitori...");
          await loadLogisticsContainers(date);
          await loadLogisticsTimelineState(date, { preserveSchedule: true });
          setExtractionStep("Dati caricati!");
          await new Promise((resolve) => setTimeout(resolve, 100));
          return;
        }

        setLogisticsLoaderKind("extract");
        setExtractionStep("Estrazione dati dal database...");
        const exRes = await fetch("/api/extract-logistics-drivers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: dateStr }),
        });
        const exJson = await exRes.json().catch(() => ({}));
        if (!exJson?.success) {
          console.warn("extract-logistics-drivers:", exJson?.message || exRes.status);
        }

        if (cancelled) return;

        const refreshRes = await fetch("/api/logistics-containers/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: dateStr, modified_by: getCurrentUsername() }),
        });
        if (!refreshRes.ok) {
          const j = await refreshRes.json().catch(() => ({}));
          throw new Error((j as { error?: string }).error || "Refresh containers fallito");
        }
        markLogisticsProgramCatchupDone(dateStr);

        if (cancelled) return;

        setLogisticsLoaderKind("load-tasks");
        setExtractionStep("Caricamento task nei contenitori...");
        await loadLogisticsContainers(date);
        await loadLogisticsTimelineState(date);
        setExtractionStep("Task caricati!");
        await new Promise((resolve) => setTimeout(resolve, 100));
      } catch (e: unknown) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : "Errore sconosciuto";
        setExtractionStep("Errore durante l'estrazione. Caricamento task esistenti...");
        setLogisticsLoaderKind("load-tasks");
        toast({
          variant: "destructive",
          title: "Caricamento logistica",
          description: msg,
        });
        await loadLogisticsContainers(date);
        await loadLogisticsTimelineState(date);
      } finally {
        if (!cancelled) {
          isExtractingLogisticsRef.current = false;
          setIsExtractingLogistics(false);
          setExtractionStep("Inizializzazione...");
          setLogisticsLoaderKind("general");
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    selectedDate,
    loadLogisticsContainers,
    loadLogisticsTimelineState,
    toast,
  ]);

  const executeLogisticsOptimizer = useCallback(async (options?: {
    preferredStarts?: LogisticsPreferredStartsPayload;
    zoneDriverIds?: LogisticsZoneDriverAssignmentsPayload;
    zoneTaskIds?: LogisticsZoneTaskIdsPayload;
    skipAutoConvoke?: boolean;
  }) => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    setIsRunningLogisticsOptimizer(true);
    try {
      const response = await fetch("/api/logistics-optimizer-final/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: dateStr,
          apply: false,
          generateHypotheses: true,
          allowPartial: true,
          solver: "ortools-v1",
          debug: true,
          scope: "logistics",
          skipAutoConvoke: options?.skipAutoConvoke === true,
          preferredStarts: options?.preferredStarts ?? {},
          zoneDriverIds: options?.zoneDriverIds ?? {},
          zoneTaskIds: options?.zoneTaskIds ?? {},
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success) {
        throw new Error(
          data?.message ||
            data?.error ||
            data?.blockedReason ||
            "Esecuzione logistics-optimizer-final fallita"
        );
      }
      const hypotheses = Array.isArray(data?.hypotheses)
        ? (data.hypotheses as LogisticsHypothesisPickerItem[]).filter(
            (entry) => entry?.summary && entry?.solution
          )
        : [];
      if (hypotheses.length === 0) {
        throw new Error("Nessuna ipotesi di giro disponibile. Riprova o controlla i driver convocati.");
      }
      const debugDir = typeof data?.debugDir === "string" ? data.debugDir : null;
      if (debugDir) {
        console.info("[logistics-optimizer-final] Debug JSON:", debugDir);
      }
      setLogisticsHypotheses(hypotheses);
      setPreviewHypothesisId(hypotheses[0]?.summary.id ?? null);
      setContainersManuallyCollapsed(true);
      setContainersForcedOpen(false);
      toast({
        title: "Ipotesi pronte",
        description: "Confrontale in timeline e applica quella che preferisci.",
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Errore sconosciuto";
      toast({
        variant: "destructive",
        title: "Assegnazione non riuscita",
        description: msg || "Errore durante il calcolo delle ipotesi",
      });
    } finally {
      setIsRunningLogisticsOptimizer(false);
    }
  }, [selectedDate, toast]);

  const applyLogisticsHypothesis = useCallback(
    async (hypothesis: LogisticsHypothesisPickerItem) => {
      const dateStr = format(selectedDate, "yyyy-MM-dd");
      setApplyingHypothesisId(hypothesis.summary.id);
      setIsRunningLogisticsOptimizer(true);
      try {
        const response = await fetch("/api/logistics-optimizer-final/apply-hypothesis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: dateStr,
            solution: hypothesis.solution,
            allowPartial: true,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data?.success) {
          throw new Error(
            data?.message || data?.error || "Impossibile applicare l'ipotesi scelta"
          );
        }
        const assignedCount = Number(data?.apply?.insertedTasks ?? hypothesis.summary.assignedTaskCount);
        const unassignedCount = Number(hypothesis.summary.droppedTaskCount);
        toast({
          variant: "success",
          title: "Ipotesi applicata",
          description: `${hypothesis.summary.title}: ${assignedCount} task assegnate, ${unassignedCount} non assegnate`,
        });
        writeLogisticsSendDriversAttention(dateStr, true);
        setSendToDriversAttention(true);
        clearHypothesisPreview();
        await reloadLogisticsPage();
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : "Errore sconosciuto";
        toast({
          variant: "destructive",
          title: "Applicazione non riuscita",
          description: msg,
        });
      } finally {
        setApplyingHypothesisId(null);
        setIsRunningLogisticsOptimizer(false);
      }
    },
    [selectedDate, toast, reloadLogisticsPage, clearHypothesisPreview]
  );

  const deliveryQuotaDrivers = useMemo(
    () =>
      logisticsDrivers
        .filter((driver) => !driver.isRemoved && !driver.leftoverLane)
        .map((driver) => ({
          driverId: driver.id,
          driverName:
            [driver.name, driver.lastname]
              .map((part) => String(part ?? "").trim())
              .filter((part) => part.length > 0)
              .join(" ") || `Autista ${driver.id}`,
        })),
    [logisticsDrivers],
  );

  const deliveryQuotaTotal = useMemo(() => {
    const tasks = [
      ...logisticsTaskLists.early_out,
      ...logisticsTaskLists.high_priority,
      ...logisticsTaskLists.low_priority,
    ];
    return tasks.filter((task) => {
      if (task.locked) return false;
      const lat = Number(task.lat);
      const lng = Number(task.lng);
      return Number.isFinite(lat) && Number.isFinite(lng);
    }).length;
  }, [logisticsTaskLists]);

  const requestZonePlan = useCallback(async (deliveryQuotas: Record<string, number | null> | null) => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    setIsPlanningZoneStarts(true);
    setIsRunningLogisticsOptimizer(true);
    try {
      const zoneRes = await fetch("/api/logistics-optimizer-final/zone-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: dateStr,
          deliveryQuotas,
        }),
      });
      const zoneData = await zoneRes.json().catch(() => ({}));
      if (!zoneRes.ok || !zoneData?.success || !zoneData?.plan) {
        throw new Error(
          zoneData?.message || zoneData?.error || "Impossibile dividere i giri per autista"
        );
      }
      const plan = zoneData.plan as LogisticsZoneStartPlan;
      if (!Array.isArray(plan.drivers) || plan.drivers.length === 0) {
        await executeLogisticsOptimizer({ skipAutoConvoke: true });
        return;
      }
      setZoneStartPlan(plan);
      setShowStartChoiceDialog(true);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Errore sconosciuto";
      toast({
        variant: "destructive",
        title: "Divisione dei giri",
        description: msg,
      });
    } finally {
      setIsPlanningZoneStarts(false);
      setIsRunningLogisticsOptimizer(false);
    }
  }, [selectedDate, executeLogisticsOptimizer, toast]);

  const handleRunLogisticsOptimizer = useCallback(async () => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    setIsRunningLogisticsOptimizer(true);
    let continueWithZonePlan = false;
    try {
      const precheckRes = await fetch(
        `/api/logistics-optimizer-final/precheck?date=${encodeURIComponent(dateStr)}`,
        {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
        }
      );
      const precheck = await precheckRes.json().catch(() => ({}));
      if (!precheckRes.ok || !precheck?.success) {
        throw new Error(precheck?.error || "Precheck logistics-optimizer fallito");
      }

      const count = Number(precheck.count ?? 0);
      const taskCodes = Array.isArray(precheck.taskCodes)
        ? precheck.taskCodes.map((code: unknown) => String(code))
        : [];

      if (count > 0) {
        setMissingLogisticsKindTaskCount(count);
        setMissingLogisticsKindTaskCodes(taskCodes);
        setShowMissingLogisticsKindTaskCodesList(false);
        setShowMissingLogisticsKindWarningDialog(true);
        return;
      }

      if (deliveryQuotaDrivers.length >= 2 && deliveryQuotaTotal > 0) {
        setShowDeliveryQuotaDialog(true);
        return;
      }
      continueWithZonePlan = true;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Errore sconosciuto";
      toast({
        variant: "destructive",
        title: "Errore precheck",
        description: msg,
      });
    } finally {
      setIsPlanningZoneStarts(false);
      setIsRunningLogisticsOptimizer(false);
    }
    if (continueWithZonePlan) {
      await requestZonePlan(null);
    }
  }, [selectedDate, deliveryQuotaDrivers.length, deliveryQuotaTotal, requestZonePlan, toast]);

  const selectedHypothesis = useMemo(
    () =>
      logisticsHypotheses.find((hypothesis) => hypothesis.summary.id === previewHypothesisId) ??
      logisticsHypotheses[0] ??
      null,
    [logisticsHypotheses, previewHypothesisId]
  );
  const isHypothesisPreview = selectedHypothesis != null;

  logisticsProgramBlockedRef.current =
    isExtractingLogistics ||
    isRunningLogisticsOptimizer ||
    isHypothesisPreview ||
    isPlanningZoneStarts ||
    isLoadingDragDrop ||
    isDraggingTimelineTask ||
    isDraggingRef.current;

  const logisticsPollBindingRef = useRef({
    getWorkDate: () => format(selectedDate, "yyyy-MM-dd"),
    isBlocked: () => logisticsProgramBlockedRef.current || isDraggingRef.current,
    onSynced: async (workDate: string, notice: LogisticsAssignedSyncNotice | null) => {
      if (format(selectedDate, "yyyy-MM-dd") !== workDate) return;
      setAdamSyncHistory((current) => appendLogisticsAdamSyncNotice(current, notice));
      await reloadLogisticsPage({ preserveSchedule: true });
    },
    onError: (message: string) => {
      toast({
        variant: "destructive",
        title: "Errore sync logistica automatica",
        description: message,
      });
    },
  });
  logisticsPollBindingRef.current = {
    getWorkDate: () => format(selectedDate, "yyyy-MM-dd"),
    isBlocked: () =>
      isTimelineReadOnly ||
      isExtractingLogisticsRef.current ||
      logisticsProgramBlockedRef.current ||
      isDraggingRef.current,
    onSynced: async (workDate: string, notice: LogisticsAssignedSyncNotice | null) => {
      if (format(selectedDate, "yyyy-MM-dd") !== workDate) return;
      setAdamSyncHistory((current) => appendLogisticsAdamSyncNotice(current, notice));
      await reloadLogisticsPage({ preserveSchedule: true });
    },
    onError: (message: string) => {
      toast({
        variant: "destructive",
        title: "Errore sync logistica automatica",
        description: message,
      });
    },
  };

  useEffect(() => {
    return bindLogisticsProgramPoll(() => logisticsPollBindingRef.current);
  }, []);

  useEffect(() => {
    const startedClock = ensureProgramPollClock();
    if (startedClock) flushProgramPollTick();
  }, []);

  useEffect(() => {
    if (adamSyncHistoryDateRef.current !== selectedWorkDateKey) return;
    writeLogisticsAdamSyncHistory(selectedWorkDateKey, adamSyncHistory);
  }, [adamSyncHistory, selectedWorkDateKey]);

  useEffect(() => {
    nudgeLogisticsProgramPoll();
  }, [
    isTimelineReadOnly,
    isExtractingLogistics,
    isRunningLogisticsOptimizer,
    isHypothesisPreview,
    isPlanningZoneStarts,
    isLoadingDragDrop,
    isDraggingTimelineTask,
  ]);

  const displayedDriversAssignments = useMemo(() => {
    if (!selectedHypothesis) return logisticsDriversAssignments;
    return mergeHypothesisPreviewAssignments({
      drivers: logisticsDrivers,
      preview: selectedHypothesis.preview,
      solution: selectedHypothesis.solution,
      containerTasks: [
        ...logisticsTaskLists.early_out,
        ...logisticsTaskLists.high_priority,
        ...logisticsTaskLists.low_priority,
      ],
      baselineAssignments: logisticsDriversAssignments,
    });
  }, [
    selectedHypothesis,
    logisticsDrivers,
    logisticsDriversAssignments,
    logisticsTaskLists.early_out,
    logisticsTaskLists.high_priority,
    logisticsTaskLists.low_priority,
  ]);

  const displayedDrivers = isHypothesisPreview
    ? displayedDriversAssignments.map((row) => row.driver)
    : logisticsDrivers;

  const assignedLogisticsTaskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const row of displayedDriversAssignments) {
      for (const task of row?.tasks || []) {
        const tid = task?.task_id ?? task?.id;
        if (tid != null && tid !== "") ids.add(String(tid));
      }
    }
    return ids;
  }, [displayedDriversAssignments]);

  const earlyOutTasks = useMemo(() => {
    const assigned = assignedLogisticsTaskIds;
    return logisticsTaskLists.early_out
      .map((t) => convertLogisticsRawToTask(t, "early_out"))
      .filter((t) => !assigned.has(String(t.id)));
  }, [logisticsTaskLists.early_out, assignedLogisticsTaskIds]);
  const highPriorityTasks = useMemo(() => {
    const assigned = assignedLogisticsTaskIds;
    return logisticsTaskLists.high_priority
      .map((t) => convertLogisticsRawToTask(t, "high_priority"))
      .filter((t) => !assigned.has(String(t.id)));
  }, [logisticsTaskLists.high_priority, assignedLogisticsTaskIds]);
  const lowPriorityTasks = useMemo(() => {
    const assigned = assignedLogisticsTaskIds;
    return logisticsTaskLists.low_priority
      .map((t) => convertLogisticsRawToTask(t, "low_priority"))
      .filter((t) => !assigned.has(String(t.id)));
  }, [logisticsTaskLists.low_priority, assignedLogisticsTaskIds]);
  const mapTasks = useMemo(() => {
    const assigned: TaskType[] = [];

    for (const row of displayedDriversAssignments) {
      const driverId = Number(row?.driver?.id);
      if (!Number.isFinite(driverId)) continue;
      for (const task of row?.tasks || []) {
        assigned.push(convertLogisticsTimelineTaskToMapTask(task, driverId));
      }
    }

    return [...earlyOutTasks, ...highPriorityTasks, ...lowPriorityTasks, ...assigned];
  }, [earlyOutTasks, highPriorityTasks, lowPriorityTasks, displayedDriversAssignments]);
  const dayApartmentCodes = useMemo(() => {
    const codes: string[] = [];
    const seen = new Set<string>();
    const add = (task: { logistic_code?: string | null; logisticCode?: string | null; name?: string | null }) => {
      const code = String(task.logistic_code ?? task.logisticCode ?? task.name ?? "").trim();
      if (!code || code === "N/A" || seen.has(code)) return;
      seen.add(code);
      codes.push(code);
    };
    for (const task of logisticsTaskLists.early_out) add(task);
    for (const task of logisticsTaskLists.high_priority) add(task);
    for (const task of logisticsTaskLists.low_priority) add(task);
    for (const row of displayedDriversAssignments) {
      for (const task of row?.tasks || []) add(task);
    }
    return codes;
  }, [displayedDriversAssignments, logisticsTaskLists.early_out, logisticsTaskLists.high_priority, logisticsTaskLists.low_priority]);
  const assignmentStatistics = useMemo(
    () => computeAssignmentTaskStatisticsFromTasks(mapTasks, "logistics"),
    [mapTasks]
  );

  const highlightedEarlyOut = useMemo(
    () => highlightedIdsForSearch(earlyOutTasks, searchTask, containerHighlightTaskId),
    [earlyOutTasks, searchTask, containerHighlightTaskId]
  );
  const highlightedHighPriority = useMemo(
    () => highlightedIdsForSearch(highPriorityTasks, searchTask, containerHighlightTaskId),
    [highPriorityTasks, searchTask, containerHighlightTaskId]
  );
  const highlightedLowPriority = useMemo(
    () => highlightedIdsForSearch(lowPriorityTasks, searchTask, containerHighlightTaskId),
    [lowPriorityTasks, searchTask, containerHighlightTaskId]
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
    setLogisticsHypotheses([]);
    setPreviewHypothesisId(null);
    setMultiSelectModes({ early_out: false, high_priority: false, low_priority: false });
    setSelectedTasks([]);
    setTimelineMultiSelectActive(false);
    setTimelineSelectedTasks([]);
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

  const sequenceSummaryGroups = useMemo(() => {
    const groups = buildSequenceSummaryGroupsFromDriverAssignments(
      displayedDriversAssignments,
      format(selectedDate, "yyyy-MM-dd")
    );
    const order = displayedDrivers.map((driver) => logisticsLaneStaffId(driver));
    if (order.length === 0) return groups;

    const byId = new Map(groups.map((group) => [group.id, group]));
    const ordered = order
      .map((id) => byId.get(id))
      .filter((group): group is (typeof groups)[number] => group != null);

    for (const group of groups) {
      if (!order.includes(group.id)) {
        ordered.push(group);
      }
    }

    return ordered;
  }, [displayedDriversAssignments, displayedDrivers, selectedDate]);

  const queueReorderDriver = useMemo(() => {
    if (queueReorderDriverId == null) return null;
    const row = displayedDriversAssignments.find(
      (entry) => logisticsLaneStaffId(entry.driver) === queueReorderDriverId,
    );
    if (!row) return null;
    const group = sequenceSummaryGroups.find((item) => item.id === queueReorderDriverId);
    return {
      id: queueReorderDriverId,
      label: group?.label || `Autista ${queueReorderDriverId}`,
      tasks: row.tasks || [],
    };
  }, [queueReorderDriverId, displayedDriversAssignments, sequenceSummaryGroups]);

  const allTasksWithAssignments = useMemo(() => {
    const timelineTasks: TaskType[] = [];
    for (const row of displayedDriversAssignments) {
      for (const t of row.tasks || []) {
        timelineTasks.push(timelineRowToTaskType(t, "low"));
      }
    }
    return [...earlyOutTasks, ...highPriorityTasks, ...lowPriorityTasks, ...timelineTasks];
  }, [earlyOutTasks, highPriorityTasks, lowPriorityTasks, displayedDriversAssignments]);

  const selectedContainerTasks = useMemo(() => {
    const byId = new Map<string, TaskType>();
    for (const task of [...earlyOutTasks, ...highPriorityTasks, ...lowPriorityTasks]) {
      byId.set(String(task.id), task);
    }
    return selectedTasks
      .map((selected) => byId.get(selected.taskId))
      .filter((task): task is TaskType => Boolean(task));
  }, [selectedTasks, earlyOutTasks, highPriorityTasks, lowPriorityTasks]);

  const lockableSelectedTasks = useMemo(
    () =>
      selectedContainerTasks.filter((task) => {
        if (Boolean((task as any).is_finished ?? (task as any).isFinished)) return false;
        return true;
      }),
    [selectedContainerTasks],
  );

  const lockSelectedAction: "lock" | "unlock" =
    lockableSelectedTasks.length > 0 && lockableSelectedTasks.every((task) => isTaskLocked(task))
      ? "unlock"
      : "lock";

  const lockSelectedContainerTasks = async () => {
    if (isTimelineReadOnly || isHypothesisPreview || isLockingSelected) return;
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
      await reloadLogisticsPage();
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

  const saveLogisticsAssignment = async (
    taskId: string,
    driverId: number,
    logisticCode: string | undefined,
    insertAt?: number,
  ) => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    const res = await fetch("/api/save-logistics-timeline-assignment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskId,
        driverId,
        logisticCode,
        date: dateStr,
        insertAt,
        modified_by: user.username || "unknown",
      }),
    });
    if (!res.ok) {
      if (res.status === 423) throw new Error("Task bloccata");
      throw new Error("Assegnazione fallita");
    }
  };

  const removeLogisticsTimelineAssignment = async (
    taskId: string,
    logisticCode?: string,
  ) => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    const res = await fetch("/api/remove-logistics-timeline-assignment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId, logisticCode, date: dateStr }),
    });
    if (!res.ok) throw new Error("Rimozione fallita");
  };

  const reorderLogisticsTimeline = async (
    taskId: string,
    logisticCode: string | undefined,
    driverId: number,
    fromIndex: number,
    toIndex: number,
  ) => {
    const dateStr = format(selectedDate, "yyyy-MM-dd");
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    const res = await fetch("/api/reorder-logistics-timeline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: dateStr,
        driverId,
        taskId,
        logisticCode,
        fromIndex,
        toIndex,
        modified_by: user.username || "unknown",
      }),
    });
    if (!res.ok) throw new Error("Riordino fallito");
  };

  const resetDndUiState = useCallback(() => {
    setIsDraggingTimelineTask(false);
    setDraggingOverDriverId(null);
    setActiveDragDriverId(null);
    setLastValidDragIndex(null);
    lastValidDragIndexRef.current = null;
  }, []);

  const placeSelectedLogisticsTasks = async (
    sources: Array<{ taskId: string; staffId: number }>,
    destStaffId: number,
    insertAt: number,
  ) => {
    const ordered = [...sources];
    const groupIds = ordered.map((source) => String(source.taskId));
    const idsOnLane = (staffId: number) => {
      const lane = resolveLogisticsLaneStaffId(staffId);
      const row = displayedDriversAssignments.find(
        (entry) => Number(entry?.driver?.id) === lane.driverId,
      );
      return (row?.tasks || [])
        .filter((task) => isLogisticsRemovedLeftoverTask(task) === lane.leftoverLane)
        .map((task) => String(task?.task_id ?? task?.id ?? ""))
        .filter(Boolean);
    };
    const findTask = (taskId: string) =>
      allTasksWithAssignments.find((task) => String(task.id) === String(taskId));

    for (const source of ordered) {
      const task = findTask(source.taskId);
      if (Boolean((task as any)?.is_finished ?? (task as any)?.isFinished)) {
        throw new Error("Task già completata");
      }
      if (source.staffId !== destStaffId && isTaskLocked(task)) {
        throw new Error((task as any)?.locked_reason || "Task bloccata: impossibile spostare");
      }
    }

    let destIds = idsOnLane(destStaffId);
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    for (const source of ordered) {
      if (source.staffId === destStaffId) continue;
      const task = findTask(source.taskId);
      const response = await fetch("/api/move-task-between-drivers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: source.taskId,
          logisticCode: task?.name,
          sourceDriverId: source.staffId,
          destDriverId: destStaffId,
          destIndex: destIds.length,
          date: format(selectedDate, "yyyy-MM-dd"),
          modified_by: user.username || "unknown",
        }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({} as { message?: string; locked_reason?: string }));
        throw new Error(errorData.locked_reason || errorData.message || "Spostamento fallito");
      }
      destIds = [...destIds, String(source.taskId)];
    }

    const steps = planTimelineGroupMoves(destIds, groupIds, insertAt);
    for (const step of steps) {
      const task = findTask(step.taskId);
      await reorderLogisticsTimeline(step.taskId, task?.name, destStaffId, 0, step.toIndex);
    }
  };

  const handleDndOperation = useCallback(
    async (operation: DndDropOperation) => {
      if (operation.type === "noop") return;
      if (isDraggingRef.current || isLoadingDragDrop) return;

      if (isHypothesisPreview) {
        toast({
          title: "Anteprima",
          description: "Applica l'ipotesi prima di modificare i giri.",
          variant: "destructive",
        });
        return;
      }

      if (isTimelineReadOnly) {
        toast({
          title: "Sola lettura",
          description: "Data nel passato",
          variant: "destructive",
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
            const driverId = operation.to.staffId;
            let insertIndex = operation.index;
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              if (task && (task as TaskType & { locked?: boolean }).locked) {
                throw new Error("Task bloccata");
              }
              if (task && (task as any).is_finished) {
                throw new Error("Task già completata");
              }
              await saveLogisticsAssignment(
                taskId,
                driverId,
                task?.name,
                insertIndex,
              );
              insertIndex += 1;
            }
            await reloadLogisticsPage();
            toast({ title: "Task assegnata", variant: "success" });
            break;
          }

          case "reorder": {
            if (operation.taskSources && operation.taskSources.length > 1) {
              await placeSelectedLogisticsTasks(
                operation.taskSources,
                operation.in.staffId,
                operation.toIndex,
              );
              await reloadLogisticsPage();
              break;
            }
            const driverId = operation.in.staffId;
            let destIndex = operation.toIndex;
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              if (task && (task as any).is_finished) {
                throw new Error("Task già completata");
              }
              await reorderLogisticsTimeline(
                taskId,
                task?.name,
                driverId,
                operation.fromIndex,
                destIndex,
              );
              destIndex += 1;
            }
            await reloadLogisticsPage();
            break;
          }

          case "reassign": {
            if (operation.taskSources && operation.taskSources.length > 1) {
              await placeSelectedLogisticsTasks(
                operation.taskSources,
                operation.to.staffId,
                operation.index,
              );
              await reloadLogisticsPage();
              toast({ title: "Task spostate", variant: "success" });
              break;
            }
            let destIndex = operation.index;
            const user = JSON.parse(localStorage.getItem("user") || "{}");
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              if (task && (task as any).is_finished) {
                throw new Error("Task già completata");
              }
              const res = await fetch("/api/move-task-between-drivers", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  taskId,
                  logisticCode: task?.name,
                  sourceDriverId: operation.from.staffId,
                  destDriverId: operation.to.staffId,
                  destIndex,
                  date: format(selectedDate, "yyyy-MM-dd"),
                  modified_by: user.username || "unknown",
                }),
              });
              if (!res.ok) throw new Error("Spostamento fallito");
              destIndex += 1;
            }
            await reloadLogisticsPage();
            toast({ title: "Task spostata", variant: "success" });
            break;
          }

          case "remove": {
            for (const taskId of operation.taskIds) {
              const task = allTasksWithAssignments.find(
                (t) => String(t.id) === String(taskId),
              );
              if (task && (task as any).is_finished) {
                throw new Error("Task già completata");
              }
              await removeLogisticsTimelineAssignment(taskId, task?.name);
            }
            await reloadLogisticsPage();
            toast({
              title: "Task rimossa dalla timeline",
              variant: "success",
            });
            break;
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : "Errore";
        toast({ title: "Errore", description: msg, variant: "destructive" });
      } finally {
        isDraggingRef.current = false;
        if (dragTimeoutRef.current) clearTimeout(dragTimeoutRef.current);
        setIsLoadingDragDrop(false);
        resetDndUiState();
        clearSelection();
      }
    },
    [
      allTasksWithAssignments,
      isHypothesisPreview,
      isTimelineReadOnly,
      isLoadingDragDrop,
      reloadLogisticsPage,
      resetDndUiState,
      selectedDate,
      toast,
      placeSelectedLogisticsTasks,
      clearSelection,
    ],
  );

  const logisticsDnd = useLogisticsDnd({
    onOperation: handleDndOperation,
    onDragStart: (item) => {
      setIsDraggingTimelineTask(
        item.from.type === "timeline" || item.from.type === "summary"
      );
      setActiveDragDriverId(
        item.from.type === "timeline" || item.from.type === "summary"
          ? item.from.staffId
          : null
      );
    },
    onDragOver: (target: DndInsertTarget | null) => {
      if (target?.container.type === "timeline" || target?.container.type === "summary") {
        setLastValidDragIndex(target.index);
        lastValidDragIndexRef.current = target.index;
        setDraggingOverDriverId(target.container.staffId);
        return;
      }
      setLastValidDragIndex(null);
      lastValidDragIndexRef.current = null;
      setDraggingOverDriverId(null);
    },
    onDragCancel: resetDndUiState,
    onDragEnd: resetDndUiState,
  });

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground">
      <div className="mx-auto flex w-full min-h-0 max-w-[1920px] flex-1 flex-col overflow-x-hidden px-4 pb-6 pt-14">
        {!isExtractingLogistics && (
          <div className="mb-[17px] flex w-full flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-4">
              <h1 className="flex items-center gap-2 text-[25px] font-bold text-foreground">
                Assegnazioni Logistica del
              </h1>
              <div className="flex items-center gap-2">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn(
                        "justify-start border-2 border-custom-blue text-left text-[13px] font-normal [background-clip:unset] [-webkit-background-clip:unset]",
                        !selectedDate && "text-muted-foreground"
                      )}
                      data-testid="button-logistics-work-date"
                      data-viewer-allow=""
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
                <PassaggioConsegneButton workDate={selectedDate} dayApartmentCodes={dayApartmentCodes} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={`/keys?date=${format(selectedDate, "yyyy-MM-dd")}`}
                data-testid="button-key-registry"
                data-viewer-allow=""
                className="inline-flex h-9 items-center gap-2 rounded-md border-2 border-custom-blue bg-background px-3 text-sm font-medium text-custom-blue transition-colors hover:bg-custom-blue hover:text-white"
              >
                <KeyRound className="h-4 w-4 shrink-0" aria-hidden />
                Registro Chiavi
              </Link>
              <HousekeepingLogisticsSwitch
                active="logistics"
                workDate={format(selectedDate, "yyyy-MM-dd")}
              />
            </div>
          </div>
        )}

        {isExtractingLogistics ? (
          <PageViewportCentered layout="fill" className="py-4">
            <div className="max-w-lg space-y-4 text-center">
              <div className="flex justify-center">
                <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-primary" />
              </div>
              <h2 className="text-xl font-bold text-foreground">
                {logisticsLoaderKind === "extract"
                  ? "Estrazione Dati in Corso"
                  : logisticsLoaderKind === "load-tasks"
                    ? "Caricamento Task"
                    : "Caricamento Dati"}
              </h2>
              <p className="text-muted-foreground">{extractionStep}</p>
              <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                {logisticsLoaderKind === "extract" && (
                  <>
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
                    <span>Step 1/2: Estrazione driver dal database</span>
                  </>
                )}
                {logisticsLoaderKind === "load-tasks" && (
                  <>
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
                    <span>Step 2/2: Caricamento nei contenitori</span>
                  </>
                )}
                {logisticsLoaderKind === "general" && (
                  <>
                    <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
                    <span>Caricamento generale...</span>
                  </>
                )}
              </div>
            </div>
          </PageViewportCentered>
        ) : (
        <>
        <div className="mx-auto mb-0 flex w-full max-w-[1920px] flex-col gap-[17px]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="relative min-w-[200px] flex-1">
                <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 transform text-custom-blue" />
                <Input
                  placeholder="Cerca task..."
                  value={searchTask}
                  onChange={(e) => setSearchTask(e.target.value)}
                  className="border-2 border-custom-blue pl-10"
                  data-testid="input-search-task-logistics"
                  data-viewer-allow=""
                />
              </div>
              <div className="flex shrink-0 items-center overflow-hidden rounded-md border-2 border-custom-blue bg-custom-blue">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isRunningLogisticsOptimizer || isHypothesisPreview || showDeliveryQuotaDialog}
                  onClick={() => void handleRunLogisticsOptimizer()}
                  className="flex items-center gap-2 rounded-none px-3 text-black hover:bg-custom-blue/80 dark:text-white"
                  data-testid="button-run-logistics-optimizer"
                >
                  {isRunningLogisticsOptimizer ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Assegnando...
                    </>
                  ) : (
                    <>
                      <CalendarIcon className="h-4 w-4" />
                      Assegna
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>

          {isHypothesisPreview && selectedHypothesis && (
            <LogisticsHypothesisSwitcher
              hypotheses={logisticsHypotheses}
              selectedId={selectedHypothesis.summary.id}
              applyingId={applyingHypothesisId}
              onSelect={setPreviewHypothesisId}
              onApply={(hypothesis) => void applyLogisticsHypothesis(hypothesis)}
              onCancel={clearHypothesisPreview}
            />
          )}
        </div>

        <DndContext
          sensors={logisticsDnd.sensors}
          collisionDetection={logisticsDnd.collisionDetection}
          modifiers={logisticsDnd.modifiers}
          measuring={{ droppable: { strategy: MeasuringStrategy.WhileDragging } }}
          {...logisticsDnd.handlers}
        >
          {showContainers && (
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
                <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-3">
                  <PriorityColumn
                    title="EARLY OUT"
                    priority="early-out"
                    tasks={earlyOutTasks}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    droppableId="early-out"
                    icon="clock"
                    isDragDisabled={isTimelineReadOnly || isHypothesisPreview || isLoadingDragDrop}
                    disableToolbar={isHypothesisPreview}
                    containerMultiSelectState={getContainerMultiSelectState("early_out")}
                    onLockSelected={() => void lockSelectedContainerTasks()}
                    lockSelectedAction={lockSelectedAction}
                    isLockingSelected={isLockingSelected}
                    flushDropZone
                    operationsScope="logistics"
                    highlightedTaskIds={highlightedEarlyOut}
                    onLogisticsTimelineMutated={reloadLogisticsPage}
                  />
                  <PriorityColumn
                    title="HIGH PRIORITY"
                    priority="high"
                    tasks={highPriorityTasks}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    droppableId="high"
                    icon="alert-circle"
                    isDragDisabled={isTimelineReadOnly || isHypothesisPreview || isLoadingDragDrop}
                    disableToolbar={isHypothesisPreview}
                    containerMultiSelectState={getContainerMultiSelectState("high_priority")}
                    onLockSelected={() => void lockSelectedContainerTasks()}
                    lockSelectedAction={lockSelectedAction}
                    isLockingSelected={isLockingSelected}
                    flushDropZone
                    operationsScope="logistics"
                    highlightedTaskIds={highlightedHighPriority}
                    onLogisticsTimelineMutated={reloadLogisticsPage}
                  />
                  <PriorityColumn
                    title="LOW PRIORITY"
                    priority="low"
                    tasks={lowPriorityTasks}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    droppableId="low"
                    icon="arrow-down"
                    isDragDisabled={isTimelineReadOnly || isHypothesisPreview || isLoadingDragDrop}
                    disableToolbar={isHypothesisPreview}
                    containerMultiSelectState={getContainerMultiSelectState("low_priority")}
                    onLockSelected={() => void lockSelectedContainerTasks()}
                    lockSelectedAction={lockSelectedAction}
                    isLockingSelected={isLockingSelected}
                    flushDropZone
                    operationsScope="logistics"
                    highlightedTaskIds={highlightedLowPriority}
                    onLogisticsTimelineMutated={reloadLogisticsPage}
                    className="rounded-tr-none"
                  />
                </div>
              </div>
          )}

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
              <div className="relative">
                <LogisticsTimelineView
                  workDate={format(selectedDate, "yyyy-MM-dd")}
                  drivers={displayedDrivers}
                  driversAssignments={displayedDriversAssignments}
                  searchTask={searchTask}
                  isReadOnly={isTimelineReadOnly || isHypothesisPreview}
                  isLoadingOverlay={isLoadingDragDrop}
                  draggingOverDriverId={draggingOverDriverId}
                  activeDragDriverId={activeDragDriverId}
                  lastValidDragIndex={lastValidDragIndex}
                  onRefresh={reloadLogisticsPage}
                  adamSyncHistory={adamSyncHistory}
                  attentionSendToDrivers={sendToDriversAttention}
                  onDismissSendToDriversAttention={() => {
                    writeLogisticsSendDriversAttention(format(selectedDate, "yyyy-MM-dd"), false);
                    setSendToDriversAttention(false);
                  }}
                  className={!showContainers ? "rounded-tr-none" : undefined}
                  onOpenStatistics={toggleStatistics}
                  onOpenMap={toggleMap}
                  statisticsOpen={timelineStatsPanel.isOpen}
                  mapOpen={timelineMapPanel.isOpen}
                  timelineMultiSelect={{
                    isActive: timelineMultiSelectActive,
                    selectedTasks: timelineSelectedTasks,
                    toggleMode: toggleTimelineMultiSelect,
                    toggleTask: toggleTimelineTask,
                    isTaskSelected: isTimelineTaskSelected,
                    getTaskOrder: getTimelineTaskOrder,
                  }}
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
                    variant="logistics"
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
                    tasks={mapTasks}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    personnelColorScope="logistics"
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
                    tasks={mapTasks}
                    workDate={format(selectedDate, "yyyy-MM-dd")}
                    personnelColorScope="logistics"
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
                      variant="logistics"
                      stats={assignmentStatistics}
                    />
                  </div>
                )}
              </aside>
            )}
          </div>

          <AssignedTasksSequenceSummary
            groups={sequenceSummaryGroups}
            searchTask={searchTask}
            staffLabel="Driver"
            isDragDisabled={isTimelineReadOnly || isHypothesisPreview || isLoadingDragDrop}
            loadingDriverIds={
              isLoadingDragDrop ? logisticsDrivers.map((driver) => logisticsLaneStaffId(driver)) : []
            }
            workDate={format(selectedDate, "yyyy-MM-dd")}
            draggingOverDriverId={draggingOverDriverId}
            activeDragDriverId={activeDragDriverId}
            lastValidDragIndex={lastValidDragIndex}
            onReorderQueue={
              isTimelineReadOnly || isHypothesisPreview ? undefined : setQueueReorderDriverId
            }
          />
          <LogisticsQueueReorderDialog
            open={queueReorderDriver != null}
            onOpenChange={(open) => {
              if (!open) setQueueReorderDriverId(null);
            }}
            workDate={format(selectedDate, "yyyy-MM-dd")}
            drivers={queueReorderDriver ? [queueReorderDriver] : []}
            onSaved={reloadLogisticsPage}
          />
          <DndRemoveZone
            scope="logistics"
            visible={isDraggingTimelineTask && !isTimelineReadOnly && !isHypothesisPreview && !isLoadingDragDrop}
            disabled={isTimelineReadOnly || isHypothesisPreview || isLoadingDragDrop}
          />
          <TaskCardDragOverlay
            activeItem={logisticsDnd.activeItem}
            activeDragTask={logisticsDnd.activeDragTask}
            activeRect={logisticsDnd.activeRect}
            insertTarget={logisticsDnd.insertTarget}
            tasks={allTasksWithAssignments}
            scope="logistics"
            onLogisticsTimelineMutated={reloadLogisticsPage}
          />
        </DndContext>

        <AssignmentLoadingDialog
          open={isRunningLogisticsOptimizer}
          title={
            applyingHypothesisId
              ? "Applico l'ipotesi"
              : isPlanningZoneStarts
                ? "Divido i giri"
                : "Calcolo delle ipotesi"
          }
          description={
            applyingHypothesisId
              ? "Attendere, il giro scelto viene scritto in timeline."
              : isPlanningZoneStarts
                ? "Attendere, sto suddividendo gli appartamenti tra gli autisti."
                : "Attendere, sto calcolando i giri per zona e le anteprime in timeline. Non chiudere la pagina."
          }
        />

        <LogisticsDeliveryQuotaDialog
          open={showDeliveryQuotaDialog}
          drivers={deliveryQuotaDrivers}
          total={deliveryQuotaTotal}
          onCancel={() => setShowDeliveryQuotaDialog(false)}
          onConfirm={(deliveryQuotas) => {
            setShowDeliveryQuotaDialog(false);
            void requestZonePlan(deliveryQuotas);
          }}
        />

        <LogisticsStartChoiceDialog
          open={showStartChoiceDialog}
          plan={zoneStartPlan}
          onCancel={() => {
            setShowStartChoiceDialog(false);
            setZoneStartPlan(null);
          }}
          onConfirm={(preferredStarts, zoneDriverIds, zoneTaskIds) => {
            setShowStartChoiceDialog(false);
            setZoneStartPlan(null);
            void executeLogisticsOptimizer({
              preferredStarts,
              zoneDriverIds,
              zoneTaskIds,
              skipAutoConvoke: true,
            });
          }}
        />

        <Dialog
          open={showMissingLogisticsKindWarningDialog}
          onOpenChange={(open) => {
            setShowMissingLogisticsKindWarningDialog(open);
            if (!open) setShowMissingLogisticsKindTaskCodesList(false);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Attenzione prima dell&apos;avvio</DialogTitle>
              <DialogDescription>
                Ci sono{" "}
                <button
                  type="button"
                  className="font-semibold underline underline-offset-2 text-foreground"
                  onClick={() =>
                    setShowMissingLogisticsKindTaskCodesList((prev) => !prev)
                  }
                >
                  {missingLogisticsKindTaskCount}
                </button>{" "}
                task senza tipologia logistica (delivery, pick-up o entrambi). La tipologia va inserita per tutti i task prima di avviare l&apos;assegnazione.
              </DialogDescription>
            </DialogHeader>

            {showMissingLogisticsKindTaskCodesList && (
              <div className="max-h-52 overflow-y-auto rounded-md border p-3 text-sm">
                <p className="mb-2 font-medium">Codici ADAM:</p>
                {missingLogisticsKindTaskCodes.length === 0 ? (
                  <p className="text-muted-foreground">Nessun codice disponibile.</p>
                ) : (
                  <ul className="space-y-1">
                    {missingLogisticsKindTaskCodes.map((code) => (
                      <li key={code} className="font-mono">
                        {code}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <DialogFooter>
              <Button
                variant="outline"
                className="border-2 border-custom-blue"
                onClick={() => {
                  setShowMissingLogisticsKindWarningDialog(false);
                  setShowMissingLogisticsKindTaskCodesList(false);
                }}
              >
                OK
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </>
        )}
      </div>
    </div>
  );
}
