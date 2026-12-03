import {
  Calendar as CalendarIcon,
  RotateCcw,
  Users,
  Loader2,
  UserPlus,
  UserMinus,
  Truck,
  RefreshCw,
  CheckCircle,
  Pencil,
  Save,
  Bike,
  ChevronLeft,
  ChevronRight,
  BarChart3,
  Map as MapIcon,
  CheckSquare,
} from "lucide-react";
import { TimelineActionHistoryButton } from "@/components/timeline/timeline-action-history-button";
import { TimelineDayExportButton } from "@/components/timeline/timeline-day-export-button";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Fragment,
} from "react";
import { useLocation } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import SortableTaskCard from "@/components/drag-drop/sortable-task-card";
import { FirstApartmentTimeShift } from "@/components/timeline/first-apartment-time-shift-handle";
import { TimelineHorizontalScrollbar } from "@/components/timeline/timeline-horizontal-scrollbar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { openTimelineMapPanel } from "@/lib/timeline-map-panel";
import { getPersonnelHexColor } from "@/lib/cleaner-colors";
import { useSyncedTimelineScroll } from "@/hooks/use-synced-timeline-scroll";
import type { TaskType as Task } from "@shared/schema";
import type { LogisticsAssignedSyncNotice } from "@shared/logistics-assigned-sync-diff";
import { formatClockFromMinutes } from "@shared/clock-display";
import {
  computeLogisticsCheckoutWaitGap,
  formatLogisticsWorkedHours,
  LOGISTICS_SERVICE_DURATION_MIN,
  parseHmToMinutes,
  pickLogisticsViolationFields,
  sumLogisticsTaskWorkedMinutes,
} from "@shared/logistics-scheduling-constraints";
import {
  latestLogisticsExecutionTaskId,
  pickLogisticsExecutionStatusFields,
} from "@shared/logistics-task-execution-status";
import { estimateLogisticsReturnToDepotMinutes } from "@shared/logistics-travel-estimate";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DndDroppableSortableContainer,
  getTaskDndKey,
  taskDndId,
  type AppDndItem,
} from "@/lib/dnd";
import {
  collectLiveLogisticsDriverIds,
  filterLogisticsDriversAvailableToAssign,
} from "@shared/logistics-available-drivers";
import {
  logisticsDriverLaneKey,
  logisticsLaneStaffId,
  resolveLogisticsLaneStaffId,
} from "@shared/logistics-removed-leftover";

type PriorityWindows = {
  hpStart: string;
  hpEnd: string;
};

interface LogisticsVehicleOption {
  id: number;
  name: string;
  pms_code: string | null;
}

interface AddDriverToTimelinePayload {
  driverId: number;
  startTime: string;
  vehicleId: number;
  vehicleName: string;
  vehiclePmsCode: string | null;
  replaceDriverId?: number | null;
}

export interface LogisticsDriverRow {
  id: number;
  name?: string;
  lastname?: string;
  role?: string;
  premium?: boolean;
  start_time?: string | null;
  end_time?: string | null;
  alias?: string;
  counter_hours?: number | string;
  counter_days?: number;
  contract_type?: string | null;
  assigned_vehicle_pms_code?: string | null;
  assigned_vehicle_name?: string | null;
  assigned_vehicle_id?: number | null;
  vehicle_pms_code?: string | null;
  vehicle_name?: string | null;
  show_plus_one?: boolean;
  /** Presente se il driver ha task in timeline ma non è più nei convocati */
  isRemoved?: boolean;
  leftoverLane?: boolean;
}

interface LogisticsTimelineViewProps {
  workDate: string;
  drivers: LogisticsDriverRow[];
  driversAssignments: Array<{ driver: LogisticsDriverRow; tasks: any[]; return_travel_time?: number }>;
  searchTask: string;
  isReadOnly?: boolean;
  isLoadingOverlay?: boolean;
  suppressTaskDrag?: boolean;
  draggingOverDriverId?: number | null;
  activeDragDriverId?: number | null;
  /** Indice di insert durante drag cross-autista (per spacer di preview). */
  lastValidDragIndex?: number | null;
  onRefresh: () => Promise<void>;
  adamSyncHistory?: LogisticsAssignedSyncNotice[];
  className?: string;
  onOpenStatistics?: () => void;
  onOpenMap?: () => void;
  statisticsOpen?: boolean;
  mapOpen?: boolean;
  /** Lampeggio di "Invia a drivers" dopo la conferma della giornata. */
  attentionSendToDrivers?: boolean;
  onDismissSendToDriversAttention?: () => void;
  timelineMultiSelect?: {
    isActive: boolean;
    selectedTasks: Array<{ taskId: string; order: number; cleanerId: number }>;
    toggleMode: () => void;
    toggleTask: (taskId: string, cleanerId: number) => void;
    isTaskSelected: (taskId: string) => boolean;
    getTaskOrder: (taskId: string) => number | undefined;
  };
}

/** Tasto shift orario prima fermata (come HK). Mettere `true` per riattivarlo. */
const ENABLE_FIRST_LOGISTICS_TASK_TIME_SHIFT = false;

/** Larghezza minima card 15' — anche scala minima della timeline (abilita scroll orizzontale). */
const MIN_TIMELINE_TASK_WIDTH_PX = 56;
const COMPACT_DRAG_MIN_TIMELINE_TASK_WIDTH_PX = 56;

const DEFAULT_TIMELINE_START_MINUTES = 10 * 60;
const DEFAULT_TIMELINE_END_MINUTES = 20 * 60;
const TIMELINE_END_BUFFER_MINUTES = 60;

const parseTimelineClockToMinutes = (value?: string | null) => {
  if (!value) return null;
  const parts = String(value).split(":");
  if (parts.length < 2) return null;

  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;

  return hours * 60 + minutes;
};

const roundDownToHour = (minutes: number) => Math.floor(minutes / 60) * 60;
const roundUpToHour = (minutes: number) => Math.ceil(minutes / 60) * 60;

const formatTimelineSlot = (minutes: number) => formatClockFromMinutes(roundDownToHour(minutes));

function minutesToTimelineWidthPx(
  minutes: number,
  virtualMinutes: number,
  timelineWidth: number
): number {
  if (minutes <= 0 || virtualMinutes <= 0 || timelineWidth <= 0) return 0;
  return (minutes / virtualMinutes) * timelineWidth;
}

function layoutFirstLogisticsStop(args: {
  startMinutes: number;
  travelMinutes: number;
  waitMinutes: number;
  gridStartMinutes: number;
}): { idleMinutes: number; waitMinutes: number } {
  const travelMinutes = Math.max(0, args.travelMinutes);
  let waitMinutes = Math.max(0, args.waitMinutes);
  let idleMinutes = args.startMinutes - waitMinutes - travelMinutes - args.gridStartMinutes;
  if (idleMinutes < 0) {
    waitMinutes = Math.max(0, waitMinutes + idleMinutes);
    idleMinutes = 0;
  }
  return { idleMinutes: Math.max(0, idleMinutes), waitMinutes };
}

const ROME_TZ = "Europe/Rome";

type RomeClockNow = {
  dateStr: string;
  minutes: number;
  label: string;
};

function getRomeClockNow(date = new Date()): RomeClockNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: ROME_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  ) as Record<string, string>;

  const hours = Number(parts.hour);
  const mins = Number(parts.minute);
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hours * 60 + mins,
    label: `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`,
  };
}

function LogisticsClockNowLine({
  leftPx,
  label,
  showLabel = false,
}: {
  leftPx: number;
  label?: string;
  showLabel?: boolean;
}) {
  return (
    <div
      aria-hidden
      data-testid="logistics-timeline-now-line"
      className={cn(
        "pointer-events-none absolute z-40 flex -translate-x-1/2 flex-col items-center print:hidden",
        showLabel ? "top-0 bottom-0" : "inset-y-0"
      )}
      style={{ left: `${leftPx}px` }}
    >
      {showLabel && label ? (
        <span
          className={cn(
            "shrink-0 rounded bg-yellow-400/55 px-1 py-0.5 text-[11px] font-semibold tabular-nums leading-none text-yellow-950/80",
            "dark:bg-yellow-300/45 dark:text-yellow-100/80"
          )}
        >
          {label}
        </span>
      ) : null}
      <div className="w-px min-h-0 flex-1 bg-yellow-400/55 dark:bg-yellow-300/45" />
    </div>
  );
}

function LogisticsRouteLineSegment({
  widthPx,
  title,
  showEndCap = false,
  showStartCap = false,
}: {
  widthPx: number;
  title?: string;
  showEndCap?: boolean;
  showStartCap?: boolean;
}) {
  if (widthPx <= 0) return null;
  return (
    <div
      className="flex flex-shrink-0 cursor-pointer items-center"
      style={{ width: `${widthPx}px`, minHeight: "50px" }}
      title={title}
    >
      <div className="relative flex w-full items-center">
        {showStartCap && (
          <div
            aria-hidden
            className="h-3 w-0.5 shrink-0 rounded-full bg-orange-500 dark:bg-orange-400"
          />
        )}
        <div aria-hidden className="h-0.5 flex-1 bg-slate-500/55 dark:bg-slate-400/40" />
        {showEndCap && (
          <div
            aria-hidden
            className="h-3 w-0.5 shrink-0 rounded-full bg-orange-500 dark:bg-orange-400"
          />
        )}
      </div>
    </div>
  );
}

function priorityUiFromTask(t: any): "early-out" | "high" | "low" {
  const p = String(t?.priority || "").toLowerCase();
  if (["early_out", "early-out", "earlyout", "early_out_assignment", "eo"].includes(p)) return "early-out";
  if (["high_priority", "high-priority", "highpriority", "high", "high_priority_assignment", "hp"].includes(p)) return "high";
  return "low";
}

function timelineTaskToTask(t: any, driverId: number): Task {
  const cleaning = Number(t.cleaning_time) || 0;
  const hours = Math.floor(cleaning / 60);
  const mins = cleaning % 60;
  const pr = priorityUiFromTask(t);
  const co = t.confirmed_operation;
  const confirmed_operation =
    typeof co === "boolean" ? co : typeof co === "number" ? co !== 0 : undefined;
  return {
    id: String(t.task_id),
    name: String(t.logistic_code ?? t.task_id),
    alias: t.alias ?? undefined,
    type: String(t.customer_name || ""),
    duration: `${hours}.${String(mins).padStart(2, "0")}`,
    priority: pr,
    assignedTo: null,
    status: "pending",
    scheduledTime: t.start_time ?? null,
    address: t.address != null ? String(t.address) : undefined,
    apt_code: t.apt_code != null ? String(t.apt_code).trim() || undefined : undefined,
    lat: t.lat != null ? String(t.lat) : undefined,
    lng: t.lng != null ? String(t.lng) : undefined,
    premium: Boolean(t.premium),
    straordinaria: Boolean(t.straordinaria),
    confirmed_operation,
    checkout_date: t.checkout_date != null ? String(t.checkout_date) : undefined,
    checkout_time: t.checkout_time != null ? String(t.checkout_time) : undefined,
    checkin_date: t.checkin_date != null ? String(t.checkin_date) : undefined,
    checkin_time: t.checkin_time != null ? String(t.checkin_time) : undefined,
    pax_in: t.pax_in != null && t.pax_in !== "" ? Number(t.pax_in) : undefined,
    pax_out: t.pax_out != null && t.pax_out !== "" ? Number(t.pax_out) : undefined,
    operation_id: typeof t.operation_id === "number" ? t.operation_id : undefined,
    customer_name: t.customer_name != null ? String(t.customer_name) : undefined,
    customer_reference: t.customer_reference != null ? String(t.customer_reference) : undefined,
    type_apt: t.type_apt != null ? String(t.type_apt) : undefined,
    start_time: t.start_time != null ? String(t.start_time) : undefined,
    end_time: t.end_time != null ? String(t.end_time) : undefined,
    travel_time: t.travel_time != null ? Number(t.travel_time) : undefined,
    checkout_wait_minutes:
      t.checkout_wait_minutes != null ? Number(t.checkout_wait_minutes) : undefined,
    locked: Boolean(t.locked),
    locked_reason: t.locked_reason != null ? String(t.locked_reason) : undefined,
    is_finished: Boolean(t.is_finished ?? t.isFinished),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(t.logistics_task_kind != null ? { logistics_task_kind: String(t.logistics_task_kind) } : {}),
    ...(t.logistics_task_kind_source != null
      ? { logistics_task_kind_source: String(t.logistics_task_kind_source) }
      : {}),
    ...pickLogisticsExecutionStatusFields(t),
    ...( { assignedCleaner: driverId, sequence: t.sequence } as any ),
    ...pickLogisticsViolationFields(t),
  };
}

function highlightedIdsForDriverTasks(tasks: Task[], q: string): Set<string> {
  const result = new Set<string>();
  const lower = q.trim().toLowerCase();
  if (!lower) return result;
  for (const task of tasks) {
    const taskId = String(task.id);
    const code = String(task.name || "");
    const addr = String(task.address || "");
    const cn = String(task.customer_name || "");
    if (
      taskId.toLowerCase().includes(lower) ||
      code.toLowerCase().includes(lower) ||
      addr.toLowerCase().includes(lower) ||
      cn.toLowerCase().includes(lower)
    ) {
      result.add(taskId);
    }
  }
  return result;
}

function formatAdamSyncClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Rome",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "";
  return hour && minute ? `${hour}:${minute}` : "";
}

export default function LogisticsTimelineView({
  workDate,
  drivers,
  driversAssignments,
  searchTask,
  isReadOnly = false,
  isLoadingOverlay = false,
  suppressTaskDrag = false,
  draggingOverDriverId = null,
  activeDragDriverId = null,
  lastValidDragIndex = null,
  onRefresh,
  adamSyncHistory = [],
  className,
  onOpenStatistics,
  onOpenMap,
  statisticsOpen = false,
  mapOpen = false,
  attentionSendToDrivers = false,
  onDismissSendToDriversAttention,
  timelineMultiSelect,
}: LogisticsTimelineViewProps) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [showAdamSyncChanges, setShowAdamSyncChanges] = useState(false);
  const [adamSyncIndex, setAdamSyncIndex] = useState(0);
  const latestAdamSyncAt = adamSyncHistory[adamSyncHistory.length - 1]?.syncedAt ?? "";

  useEffect(() => {
    if (!latestAdamSyncAt) {
      setShowAdamSyncChanges(false);
      setAdamSyncIndex(0);
      return;
    }
    setAdamSyncIndex(adamSyncHistory.length - 1);
  }, [latestAdamSyncAt, adamSyncHistory.length]);

  const selectedAdamSyncNotice =
    adamSyncHistory[Math.min(adamSyncIndex, Math.max(0, adamSyncHistory.length - 1))] ?? null;
  const adamSyncClock = selectedAdamSyncNotice
    ? formatAdamSyncClock(selectedAdamSyncNotice.syncedAt)
    : "";
  const canBrowseOlderAdamSync = adamSyncIndex > 0;
  const canBrowseNewerAdamSync =
    adamSyncHistory.length > 0 && adamSyncIndex < adamSyncHistory.length - 1;
  const [showRemoveDriversDialog, setShowRemoveDriversDialog] = useState(false);
  const [driverIdsToRemove, setDriverIdsToRemove] = useState<number[]>([]);
  const [addDriverOpen, setAddDriverOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const [availableDrivers, setAvailableDrivers] = useState<any[]>([]);
  const [isLoadingAvailableDrivers, setIsLoadingAvailableDrivers] = useState(false);
  const [driverToReplace, setDriverToReplace] = useState<number | null>(null);
  const [startTimeDialog, setStartTimeDialog] = useState<{
    open: boolean;
    driverId: number | null;
    driverName: string;
    isAvailable: boolean;
  }>({ open: false, driverId: null, driverName: "", isAvailable: true });
  const [pendingStartTime, setPendingStartTime] = useState("10:00");
  const [pendingVehicleId, setPendingVehicleId] = useState("");
  const [logisticsVehicles, setLogisticsVehicles] = useState<LogisticsVehicleOption[]>([]);
  const [isLoadingLogisticsVehicles, setIsLoadingLogisticsVehicles] = useState(false);
  const [isConfirmingStartTimeAndAdd, setIsConfirmingStartTimeAndAdd] = useState(false);
  const [confirmUnavailableDialog, setConfirmUnavailableDialog] = useState<{
    open: boolean;
    driverId: number | null;
  }>({ open: false, driverId: null });

  const [showAdamTransferDialog, setShowAdamTransferDialog] = useState(false);
  const [lastAdamTransfer, setLastAdamTransfer] = useState<string | null>(null);
  const [isTransferringToAdam, setIsTransferringToAdam] = useState(false);
  const [firstTaskTimeShiftPreview, setFirstTaskTimeShiftPreview] = useState<{
    driverId: number;
    startMinutes: number;
  } | null>(null);
  const [isSavingFirstTaskTime, setIsSavingFirstTaskTime] = useState(false);

  const [priorityWindows, setPriorityWindows] = useState<PriorityWindows | null>(null);
  const [timelineWidthPx, setTimelineWidthPx] = useState(0);
  const [romeClockNow, setRomeClockNow] = useState<RomeClockNow>(() => getRomeClockNow());
  const timelineRowRef = useRef<HTMLDivElement | null>(null);
  const {
    scrollLeft: timelineScrollLeft,
    setScrollRootRef,
    registerScrollRef: registerTimelineScrollRef,
    handleScroll: handleTimelineScroll,
    handlePointerDown: handleTimelinePointerDown,
    handlePointerMove: handleTimelinePointerMove,
    stopPan: stopTimelinePan,
  } = useSyncedTimelineScroll();

  const displayInputClass =
    "h-9 border-transparent bg-transparent shadow-none focus-visible:ring-0 px-0 pointer-events-none select-none";

  // Driver name box variants:
  // - left-bar: thin colored stripe
  // - left-tag: colored left block
  const DRIVER_BOX_VARIANT: "left-bar" | "left-tag" = "left-bar";

  const [driverDetailsOpen, setDriverDetailsOpen] = useState(false);
  const [selectedDriverForDetails, setSelectedDriverForDetails] = useState<LogisticsDriverRow | null>(null);
  const [driversAliases, setDriversAliases] = useState<Record<number, { alias: string }>>({});
  const [aliasDialog, setAliasDialog] = useState<{
    open: boolean;
    driverId: number | null;
    driverName: string;
  }>({ open: false, driverId: null, driverName: "" });
  const [editingAlias, setEditingAlias] = useState("");
  const [isSavingAlias, setIsSavingAlias] = useState(false);
  const [editDriverStartDialog, setEditDriverStartDialog] = useState<{
    open: boolean;
    driverId: number | null;
    driverName: string;
  }>({ open: false, driverId: null, driverName: "" });
  const [pendingEditStartTime, setPendingEditStartTime] = useState("10:00");
  const [isSavingDriverStartTime, setIsSavingDriverStartTime] = useState(false);
  const [editDriverEndDialog, setEditDriverEndDialog] = useState<{
    open: boolean;
    driverId: number | null;
    driverName: string;
  }>({ open: false, driverId: null, driverName: "" });
  const [pendingEditEndTime, setPendingEditEndTime] = useState("20:00");
  const [isSavingDriverEndTime, setIsSavingDriverEndTime] = useState(false);
  const [confirmRemoveDriverId, setConfirmRemoveDriverId] = useState<number | null>(null);
  const [selectedSwapDriver, setSelectedSwapDriver] = useState<string>("");
  const [filteredDriverIdForMap, setFilteredDriverIdForMap] = useState<number | null>(null);
  const [driverClickTimer, setDriverClickTimer] = useState<ReturnType<typeof setTimeout> | null>(null);

  const loadDriverAliases = useCallback(async () => {
    try {
      const response = await fetch(`/api/cleaners-aliases?date=${encodeURIComponent(workDate)}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
      });
      if (!response.ok) return;
      const aliasesData = await response.json();
      const raw = aliasesData.aliases || {};
      const mapped: Record<number, { alias: string }> = {};
      for (const [k, v] of Object.entries(raw)) {
        const id = Number(k);
        if (!Number.isFinite(id)) continue;
        mapped[id] = { alias: String((v as { alias?: string }).alias ?? "") };
      }
      setDriversAliases(mapped);
    } catch (e) {
      console.warn("loadDriverAliases:", e);
    }
  }, [workDate]);

  useEffect(() => {
    void loadDriverAliases();
  }, [loadDriverAliases]);

  useEffect(() => {
    if (!driverDetailsOpen || selectedDriverForDetails == null) return;
    const latest = drivers.find((d) => d.id === selectedDriverForDetails.id);
    if (!latest) return;
    setSelectedDriverForDetails((prev) =>
      prev?.id === latest.id ? { ...prev, ...latest } : prev
    );
  }, [drivers, driverDetailsOpen, selectedDriverForDetails?.id]);

  useEffect(() => {
    const loadPriorityWindows = async () => {
      try {
        const res = await fetch("/api/settings", {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
        });
        if (!res.ok) return;
        const s = await res.json();
        const hpStart = s?.["high-priority"]?.hp_start_time;
        const hpEnd = s?.["high-priority"]?.hp_end_time;
        if (hpStart && hpEnd) {
          setPriorityWindows({ hpStart, hpEnd });
        }
      } catch (e) {
        console.warn("Failed to load /api/settings for logistics priority windows", e);
      }
    };
    void loadPriorityWindows();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const response = await fetch(
          `/api/logistics-last-adam-transfer?date=${encodeURIComponent(workDate)}`
        );
        const data = await response.json();
        if (cancelled) return;
        if (data.success && data.lastTransfer) {
          setLastAdamTransfer(data.lastTransfer);
        } else {
          setLastAdamTransfer(null);
        }
      } catch {
        if (!cancelled) setLastAdamTransfer(null);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [workDate]);

  const handleTransferLogisticsToAdam = async () => {
    try {
      setIsTransferringToAdam(true);
      setShowAdamTransferDialog(false);

      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");

      toast({
        title: "Trasferimento in corso…",
        description: "Scrittura assegnazioni logistica su ADAM",
        variant: "default",
      });

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

      const response = await fetch("/api/transfer-logistics-to-adam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: workDate,
          username: currentUser.username || "system",
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`Server error: ${response.status} ${response.statusText}`);
      }

      const result = await response.json();

      if (result.success) {
        try {
          const lr = await fetch(
            `/api/logistics-last-adam-transfer?date=${encodeURIComponent(workDate)}`
          );
          const lj = await lr.json();
          if (lj.success && lj.lastTransfer) setLastAdamTransfer(lj.lastTransfer);
          else setLastAdamTransfer(new Date().toISOString());
        } catch {
          setLastAdamTransfer(new Date().toISOString());
        }
        toast({
          title: "Trasferimento completato",
          description: result.message || "Assegnazioni logistica scritte su ADAM",
          variant: "success",
        });
      } else {
        toast({
          title: "Errore trasferimento",
          description: result.message || "Operazione non riuscita",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      console.error("Errore trasferimento ADAM (logistica):", error);
      let errorMessage = "Impossibile comunicare con il server";
      if (error.name === "AbortError") {
        errorMessage = "Timeout: il server impiega troppo tempo a rispondere";
      } else if (error.message) {
        errorMessage = error.message;
      }
      toast({
        title: "Errore connessione",
        description: errorMessage,
        variant: "destructive",
      });
    } finally {
      setIsTransferringToAdam(false);
    }
  };

  const assignmentByDriver = new Map<number, any[]>();
  const returnTravelByDriver = new Map<number, number>();
  for (const row of driversAssignments) {
    const laneId = logisticsLaneStaffId(row.driver);
    assignmentByDriver.set(laneId, row.tasks || []);
    if (row.return_travel_time != null && Number.isFinite(Number(row.return_travel_time))) {
      returnTravelByDriver.set(laneId, Number(row.return_travel_time));
    }
  }

  const hasTasksInTimeline = driversAssignments.some((r) => (r.tasks?.length || 0) > 0);
  const showSendToDriversAttention =
    attentionSendToDrivers && !isReadOnly && hasTasksInTimeline && !isTransferringToAdam;
  const convocatiDrivers = drivers.filter((d) => !d.isRemoved);

  const getDriverRowDisplayLabel = (driver: LogisticsDriverRow) => {
    const label =
      driversAliases[driver.id]?.alias ||
      driver.alias ||
      `${(driver.name || "").toUpperCase()} ${(driver.lastname || "").toUpperCase()}`.trim() ||
      `ID ${driver.id}`;
    return label.toUpperCase();
  };

  const getDriverPlate = (driver: LogisticsDriverRow) =>
    String(
      (driver as any).assigned_vehicle_pms_code ?? (driver as any).vehicle_pms_code ?? ""
    ).trim();

  const calculateDriverColumnWidth = () => {
    if (drivers.length === 0) return 128;

    const colorBarWidth = DRIVER_BOX_VARIANT === "left-bar" ? 10 : 32;
    const paddingX = 16;
    const gap = 8;
    const charWidth = 8;
    const widthBuffer = 12;

    return drivers.reduce((maxWidth, driver) => {
      const label = getDriverRowDisplayLabel(driver);
      const plate = getDriverPlate(driver);
      const colorBar = driver.isRemoved ? 0 : colorBarWidth;

      let leftWidth = label.length * charWidth;
      if (driver.isRemoved) {
        leftWidth += gap + 58;
      } else if (driver.role === "Straordinario") {
        leftWidth += gap + 22;
      } else if (driver.role === "Premium" || driver.role === "Formatore") {
        leftWidth += gap + 22;
      }

      let rightWidth = 0;
      if (plate) {
        rightWidth = plate.length * 6.5 + 10;
      }

      const width =
        colorBar + paddingX + leftWidth + (plate ? gap : 0) + rightWidth + widthBuffer;

      return Math.max(maxWidth, width);
    }, 128);
  };
  const driverColumnWidth = calculateDriverColumnWidth();

  const getGlobalStartTime = () => {
    if (drivers.length === 0) return formatTimelineSlot(DEFAULT_TIMELINE_START_MINUTES);

    const driverStartMinutes = drivers.map(
      (d) => parseTimelineClockToMinutes(d.start_time) ?? DEFAULT_TIMELINE_START_MINUTES
    );
    const startMinutes =
      driverStartMinutes.length > 0
        ? Math.min(...driverStartMinutes)
        : DEFAULT_TIMELINE_START_MINUTES;

    return formatTimelineSlot(roundDownToHour(startMinutes));
  };

  const globalStartTime = getGlobalStartTime();
  const timelineStartMinutes =
    parseTimelineClockToMinutes(globalStartTime) ?? DEFAULT_TIMELINE_START_MINUTES;

  const timelineEndMinutes = useMemo(() => {
    const endCandidates: number[] = [];

    for (const row of driversAssignments) {
      for (const raw of row.tasks || []) {
        const endMin = parseTimelineClockToMinutes(raw?.end_time);
        if (endMin !== null) endCandidates.push(endMin);

        const startMin = parseHmToMinutes(raw?.start_time, null);
        if (startMin != null) {
          endCandidates.push(startMin + LOGISTICS_SERVICE_DURATION_MIN);
        }
      }
    }

    if (endCandidates.length === 0) {
      const shiftEnds = drivers
        .map((d) => parseTimelineClockToMinutes(d.end_time))
        .filter((value): value is number => value !== null);
      if (shiftEnds.length > 0) {
        return Math.max(timelineStartMinutes + 60, roundUpToHour(Math.max(...shiftEnds)));
      }
      return DEFAULT_TIMELINE_END_MINUTES;
    }

    const latestEnd = Math.max(...endCandidates);
    return Math.max(
      timelineStartMinutes + 60,
      roundUpToHour(latestEnd + TIMELINE_END_BUFFER_MINUTES)
    );
  }, [drivers, driversAssignments, timelineStartMinutes]);

  const generateGlobalTimeSlots = () => {
    const slots: string[] = [];
    const slotsCount = Math.max(1, Math.ceil((timelineEndMinutes - timelineStartMinutes) / 60));

    for (let idx = 0; idx < slotsCount; idx++) {
      slots.push(formatTimelineSlot(timelineStartMinutes + idx * 60));
    }

    return slots;
  };

  const getGlobalTimelineMinutes = () =>
    Math.max(60, timelineEndMinutes - timelineStartMinutes);

  const globalTimeSlots = generateGlobalTimeSlots();
  const globalTimelineMinutes = getGlobalTimelineMinutes();
  // Come HK: contenuto almeno largo abbastanza da dare 56px a ogni slot 15',
  // altrimenti la timeline si comprime nel viewport e le scrollbar non scorrono.
  const minimumTimelinePxPerMinute =
    MIN_TIMELINE_TASK_WIDTH_PX / LOGISTICS_SERVICE_DURATION_MIN;
  const minimumTimelineContentWidthPx =
    globalTimelineMinutes * minimumTimelinePxPerMinute;
  const timelineContentWidthPx = Math.max(
    timelineWidthPx,
    minimumTimelineContentWidthPx,
  );
  const timelinePxPerMinute =
    globalTimelineMinutes > 0 && timelineContentWidthPx > 0
      ? timelineContentWidthPx / globalTimelineMinutes
      : 0;
  const timelineScaledWidth =
    timelineContentWidthPx > 0 ? `${timelineContentWidthPx}px` : "100%";

  const timeToMinutes = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  };

  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

  const minutesToPct = (absoluteMinutes: number) => {
    const total = timelineEndMinutes - timelineStartMinutes;
    if (total <= 0) return 0;
    return ((absoluteMinutes - timelineStartMinutes) / total) * 100;
  };

  useEffect(() => {
    const tick = () => setRomeClockNow(getRomeClockNow());
    tick();
    const id = window.setInterval(tick, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const clockNowLineLeftPx = useMemo(() => {
    // In sviluppo: mostra la linea su qualsiasi data (utile per test).
    // In produzione: solo se la data selezionata è oggi (Europe/Rome).
    if (!import.meta.env.DEV && romeClockNow.dateStr !== workDate) return null;
    if (timelinePxPerMinute <= 0) return null;
    if (
      romeClockNow.minutes < timelineStartMinutes ||
      romeClockNow.minutes > timelineEndMinutes
    ) {
      return null;
    }
    return (romeClockNow.minutes - timelineStartMinutes) * timelinePxPerMinute;
  }, [
    romeClockNow.dateStr,
    romeClockNow.minutes,
    timelineEndMinutes,
    timelinePxPerMinute,
    timelineStartMinutes,
    workDate,
  ]);

  useEffect(() => {
    (window as any).globalTimelineMinutes = globalTimelineMinutes;
    (window as any).globalTimeSlotsCount = globalTimeSlots.length;
    (window as any).timelinePxPerMinute = timelinePxPerMinute;
    (window as any).minTimelineTaskWidthPx = MIN_TIMELINE_TASK_WIDTH_PX;
  }, [globalTimelineMinutes, globalTimeSlots.length, timelinePxPerMinute]);

  useEffect(() => {
    let resizeObserver: ResizeObserver | null = null;
    let attachTimer: ReturnType<typeof setTimeout> | null = null;

    const measureWidth = () => {
      if (timelineRowRef.current) {
        setTimelineWidthPx(timelineRowRef.current.offsetWidth);
      }
    };

    const attach = () => {
      const node = timelineRowRef.current;
      if (!node) return false;

      measureWidth();
      resizeObserver = new ResizeObserver(measureWidth);
      resizeObserver.observe(node);
      return true;
    };

    if (!attach()) {
      attachTimer = setTimeout(attach, 100);
    }

    window.addEventListener("resize", measureWidth);

    return () => {
      resizeObserver?.disconnect();
      if (attachTimer) clearTimeout(attachTimer);
      window.removeEventListener("resize", measureWidth);
    };
  }, [drivers, globalTimeSlots.length]);

  const loadLogisticsVehicles = useCallback(async () => {
    try {
      setIsLoadingLogisticsVehicles(true);
      const vRes = await fetch(`/api/logistics-vehicles?date=${encodeURIComponent(workDate)}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
      });
      if (vRes.ok) {
        const vj = await vRes.json();
        setLogisticsVehicles(Array.isArray(vj.vehicles) ? vj.vehicles : []);
      } else {
        setLogisticsVehicles([]);
      }
    } catch (e) {
      console.error("loadLogisticsVehicles:", e);
      setLogisticsVehicles([]);
    } finally {
      setIsLoadingLogisticsVehicles(false);
    }
  }, [workDate]);

  const assignedVehicleIds = useMemo(() => {
    const used = new Set<number>();
    for (const driver of drivers) {
      const vehicleId = Number(driver.assigned_vehicle_id);
      if (Number.isFinite(vehicleId)) used.add(vehicleId);
    }
    return used;
  }, [drivers]);

  const vehicleByDriverId = useMemo(() => {
    const map = new Map<
      number,
      { assigned_vehicle_id: number; assigned_vehicle_name: string | null; assigned_vehicle_pms_code: string | null }
    >();
    for (const driver of drivers) {
      const vehicleId = Number(driver.assigned_vehicle_id);
      if (!Number.isFinite(vehicleId)) continue;
      map.set(driver.id, {
        assigned_vehicle_id: vehicleId,
        assigned_vehicle_name: driver.assigned_vehicle_name ?? driver.vehicle_name ?? null,
        assigned_vehicle_pms_code: driver.assigned_vehicle_pms_code ?? driver.vehicle_pms_code ?? null,
      });
    }
    return map;
  }, [drivers]);

  const mergeDriverVehicleFromTimeline = useCallback(
    (driver: any, driverIdToUpdate?: number) => {
      const id = Number(driver.id);
      if (driverIdToUpdate != null && id === driverIdToUpdate) {
        return driver;
      }
      const preserved = vehicleByDriverId.get(id);
      if (!preserved) return driver;
      const hasVehicle =
        driver.assigned_vehicle_id != null && driver.assigned_vehicle_id !== "";
      if (hasVehicle) return driver;
      return {
        ...driver,
        assigned_vehicle_id: preserved.assigned_vehicle_id,
        assigned_vehicle_name: preserved.assigned_vehicle_name,
        assigned_vehicle_pms_code: preserved.assigned_vehicle_pms_code,
      };
    },
    [vehicleByDriverId]
  );

  const selectableVehicles = useMemo(
    () => logisticsVehicles.filter((vehicle) => !assignedVehicleIds.has(vehicle.id)),
    [logisticsVehicles, assignedVehicleIds]
  );

  const buildAddDriverPayload = (driverId: number): AddDriverToTimelinePayload | null => {
    const vehicleId = Number(pendingVehicleId);
    if (!Number.isFinite(vehicleId)) {
      toast({
        title: "Veicolo obbligatorio",
        description: "Seleziona un veicolo da associare al driver",
        variant: "destructive",
      });
      return null;
    }
    const vehicle = logisticsVehicles.find((v) => v.id === vehicleId);
    if (!vehicle) {
      toast({
        title: "Errore",
        description: "Veicolo selezionato non valido",
        variant: "destructive",
      });
      return null;
    }
    return {
      driverId,
      startTime: pendingStartTime,
      vehicleId,
      vehicleName: vehicle.name,
      vehiclePmsCode: vehicle.pms_code,
      replaceDriverId: driverToReplace,
    };
  };

  const loadAvailableDrivers = useCallback(async (replaceDriverId: number | null = null) => {
    setIsLoadingAvailableDrivers(true);
    try {
      try {
        await fetch("/api/extract-logistics-drivers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: workDate }),
        });
      } catch {
        /* ADAM opzionale */
      }

      const driversResponse = await fetch(`/api/logistics-drivers?date=${encodeURIComponent(workDate)}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
      });

      if (!driversResponse.ok) {
        setAvailableDrivers([]);
        return;
      }

      const driversData = await driversResponse.json();
      const dateDrivers = driversData.drivers || [];
      const liveIds = collectLiveLogisticsDriverIds(drivers, driversAssignments);
      const available = filterLogisticsDriversAvailableToAssign(
        dateDrivers,
        liveIds,
        replaceDriverId
      );

      available.sort((a: any, b: any) => {
        const ha = Number(a.weekly_hours ?? a.counter_hours ?? 0);
        const hb = Number(b.weekly_hours ?? b.counter_hours ?? 0);
        return hb - ha;
      });

      setAvailableDrivers(available);
    } catch (e) {
      console.error("loadAvailableDrivers logistics:", e);
      setAvailableDrivers([]);
    } finally {
      setIsLoadingAvailableDrivers(false);
    }
  }, [workDate, drivers, driversAssignments]);

  const handleOpenAddDriverDialog = useCallback(
    async (replaceDriverId: number | null = null) => {
      setDriverToReplace(replaceDriverId);
      setAddDriverOpen(true);
      await loadAvailableDrivers(replaceDriverId);
    },
    [loadAvailableDrivers]
  );

  const addDriverMutation = useMutation({
    mutationFn: async (payload: AddDriverToTimelinePayload) => {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const username = user.username || "unknown";

      await apiRequest("POST", "/api/add-driver-to-timeline", {
        driverId: payload.driverId,
        date: workDate,
        modified_by: username,
        start_time: payload.startTime,
        assigned_vehicle_id: payload.vehicleId,
        assigned_vehicle_name: payload.vehicleName,
        assigned_vehicle_pms_code: payload.vehiclePmsCode,
        replaceDriverId: payload.replaceDriverId ?? null,
      });

      const selRes = await fetch(`/api/selected-logistics-drivers?date=${encodeURIComponent(workDate)}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
      });
      if (!selRes.ok) {
        throw new Error("Impossibile caricare i driver convocati dopo l'aggiunta");
      }
      const selData = await selRes.json();
      const currentDrivers = Array.isArray(selData.drivers) ? selData.drivers : [];
      const mergedDrivers = currentDrivers.map((driver: any) => {
        if (Number(driver.id) === payload.driverId) {
          return {
            ...driver,
            start_time: payload.startTime,
            assigned_vehicle_id: payload.vehicleId,
            assigned_vehicle_name: payload.vehicleName,
            assigned_vehicle_pms_code: payload.vehiclePmsCode,
          };
        }
        return mergeDriverVehicleFromTimeline(driver);
      });
      if (!mergedDrivers.some((driver: any) => Number(driver.id) === payload.driverId)) {
        mergedDrivers.push({
          id: payload.driverId,
          start_time: payload.startTime,
          assigned_vehicle_id: payload.vehicleId,
          assigned_vehicle_name: payload.vehicleName,
          assigned_vehicle_pms_code: payload.vehiclePmsCode,
        });
      }

      await apiRequest("POST", "/api/save-selected-logistics-drivers", {
        drivers: mergedDrivers,
        total_selected: mergedDrivers.length,
        date: workDate,
        action_type: "replace",
        modified_by: username,
      });

      const transferResponse = await apiRequest("POST", "/api/sync-logistics-driver-vehicles-to-adam", {
        date: workDate,
        username,
      });
      const transferResult = await transferResponse.json();
      if (!transferResult?.success) {
        throw new Error(
          transferResult?.message || "Sincronizzazione driver-veicolo su ADAM non riuscita"
        );
      }

      return payload.driverId;
    },
    onSuccess: async (driverId: number) => {
      await onRefresh();
      toast({
        title: driverToReplace != null ? "Driver sostituito" : "Driver aggiunto",
        description: `Driver aggiunto con veicolo associato (ID ${driverId})`,
        variant: "success",
      });
      setAddDriverOpen(false);
      setStartTimeDialog({ open: false, driverId: null, driverName: "", isAvailable: true });
      setPendingVehicleId("");
      setDriverToReplace(null);
      setConfirmUnavailableDialog({ open: false, driverId: null });
    },
    onError: (error: any) => {
      toast({
        title: "Errore",
        description: error?.message || "Impossibile aggiungere il driver",
        variant: "destructive",
      });
    },
    onSettled: () => {
      setIsConfirmingStartTimeAndAdd(false);
    },
  });

  const isAddingDriverToTimeline = isConfirmingStartTimeAndAdd || addDriverMutation.isPending;

  const handlePickDriver = (driverId: number, isAvailable: boolean) => {
    const d = availableDrivers.find((x) => x.id === driverId);
    const driverName = d ? `${d.name ?? ""} ${d.lastname ?? ""}`.trim() || `ID ${driverId}` : `ID ${driverId}`;
    setStartTimeDialog({
      open: true,
      driverId,
      driverName,
      isAvailable,
    });
    setPendingStartTime(d?.start_time || "10:00");
    setPendingVehicleId("");
    void loadLogisticsVehicles();
    setAddDriverOpen(false);
  };

  const handleConfirmStartTimeAndAdd = async () => {
    if (startTimeDialog.driverId == null) return;
    const driverId = startTimeDialog.driverId;
    const payload = buildAddDriverPayload(driverId);
    if (!payload) return;

    setIsConfirmingStartTimeAndAdd(true);
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-logistics-driver-start-time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driverId,
          startTime: pendingStartTime,
          date: workDate,
          modified_by: user.username || "unknown",
        }),
      });
      if (!response.ok) {
        throw new Error("Errore nel salvataggio dello start time");
      }
    } catch {
      toast({
        title: "Errore",
        description: "Impossibile salvare lo start time",
        variant: "destructive",
      });
      setIsConfirmingStartTimeAndAdd(false);
      return;
    }

    setAvailableDrivers((prev) =>
      prev.map((c) => (c.id === driverId ? { ...c, start_time: pendingStartTime } : c))
    );

    if (!startTimeDialog.isAvailable) {
      setIsConfirmingStartTimeAndAdd(false);
      setConfirmUnavailableDialog({ open: true, driverId });
      return;
    }

    addDriverMutation.mutate(payload);
  };

  const handleConfirmAddUnavailableDriver = async () => {
    const driverId = confirmUnavailableDialog.driverId;
    if (driverId == null) return;
    const payload = buildAddDriverPayload(driverId);
    if (!payload) return;

    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const res = await fetch("/api/update-logistics-driver-field", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driverId,
          date: workDate,
          field: "available",
          value: true,
          modified_by: user.username || "unknown",
        }),
      });
      if (!res.ok) throw new Error("update field failed");
    } catch (e) {
      console.error(e);
    }

    setAvailableDrivers((prev) =>
      prev.map((c) => (c.id === driverId ? { ...c, start_time: pendingStartTime, available: true } : c))
    );
    setConfirmUnavailableDialog({ open: false, driverId: null });
    addDriverMutation.mutate(payload);
  };

  const removeSelectedDriversMutation = useMutation({
    mutationFn: async (driverIds: number[]) => {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const results: Array<{
        driverId: number;
        success: boolean;
        removedFromTimeline?: boolean;
        error?: string;
      }> = [];
      for (const driverId of driverIds) {
        try {
          const response = await apiRequest("POST", "/api/remove-driver-from-selected", {
            driverId,
            date: workDate,
            modified_by: user.username || "unknown",
          });
          const data = await response.json();
          results.push({
            driverId,
            success: Boolean(data?.success),
            removedFromTimeline: data?.removedFromTimeline,
            error: data?.error || data?.message,
          });
        } catch (error: any) {
          results.push({
            driverId,
            success: false,
            error: error?.message || "Impossibile rimuovere il driver",
          });
        }
      }
      return results;
    },
    onSuccess: async (results) => {
      if ((window as any).setHasUnsavedChanges) {
        (window as any).setHasUnsavedChanges(true);
      }

      await onRefresh();

      const ok = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);
      const keptOnTimeline = ok.filter((r) => !r.removedFromTimeline).length;
      const fullyRemoved = ok.filter((r) => r.removedFromTimeline).length;

      if (ok.length > 0) {
        toast({
          title: ok.length === 1 ? "Driver rimosso" : "Driver rimossi",
          description:
            `${ok.length} ${ok.length === 1 ? "driver rimosso" : "driver rimossi"} dalla convocazione.` +
            (keptOnTimeline > 0
              ? ` ${keptOnTimeline} ${keptOnTimeline === 1 ? "resta" : "restano"} in timeline con le task assegnate.`
              : "") +
            (fullyRemoved > 0
              ? ` ${fullyRemoved} ${fullyRemoved === 1 ? "è stato rimosso" : "sono stati rimossi"} completamente (nessuna task).`
              : ""),
          variant: "success",
        });
      }
      if (failed.length > 0) {
        toast({
          title: "Errore",
          description: `Impossibile rimuovere ${failed.length} driver.`,
          variant: "destructive",
        });
      }

      setShowRemoveDriversDialog(false);
      setDriverIdsToRemove([]);
    },
    onError: (error: any) => {
      toast({
        title: "Errore",
        description: error.message || "Impossibile rimuovere i driver convocati",
        variant: "destructive",
      });
    },
  });

  const removeDriverMutation = useMutation({
    mutationFn: async (id: number) => {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const res = await apiRequest("POST", "/api/remove-driver-from-selected", {
        driverId: id,
        date: workDate,
        modified_by: user.username || "unknown",
      });
      return res.json() as Promise<{ success?: boolean; message?: string }>;
    },
    onSuccess: async (data) => {
      setConfirmRemoveDriverId(null);
      setDriverDetailsOpen(false);
      setSelectedDriverForDetails(null);
      await onRefresh();
      toast({
        title: "Driver aggiornato",
        description: data?.message || "Operazione completata",
        variant: "success",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Errore",
        description: error?.message || "Rimozione non riuscita",
        variant: "destructive",
      });
    },
  });

  const swapDriversMutation = useMutation({
    mutationFn: async (payload: { sourceDriverId: number; destDriverId: number }) => {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const res = await apiRequest("POST", "/api/swap-drivers-tasks", {
        ...payload,
        date: workDate,
        modified_by: user.username || "unknown",
      });
      return res.json() as Promise<{ success?: boolean; message?: string }>;
    },
    onSuccess: async (data) => {
      setSelectedSwapDriver("");
      await onRefresh();
      toast({
        title: "Task scambiate",
        description: data?.message || "Operazione completata",
        variant: "success",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Errore",
        description: error?.message || "Scambio non riuscito",
        variant: "destructive",
      });
    },
  });

  const handleSwapDrivers = () => {
    if (!selectedSwapDriver || !selectedDriverForDetails) return;
    const destDriverId = parseInt(selectedSwapDriver, 10);
    if (!Number.isFinite(destDriverId)) return;
    swapDriversMutation.mutate({
      sourceDriverId: selectedDriverForDetails.id,
      destDriverId,
    });
  };

  const openDriverDetails = (driver: LogisticsDriverRow) => {
    const latest =
      drivers.find(
        (d) =>
          d.id === driver.id && Boolean(d.leftoverLane) === Boolean(driver.leftoverLane)
      ) || driver;
    setSelectedDriverForDetails(latest);
    setDriverDetailsOpen(true);
    void loadDriverAliases();
  };

  const handleDriverHeaderClick = (driver: LogisticsDriverRow, e: any) => {
    e.preventDefault();

    if (driver.isRemoved) {
      if (!isReadOnly) {
        void handleOpenAddDriverDialog(logisticsLaneStaffId(driver));
      }
      return;
    }

    if (driverClickTimer) {
      clearTimeout(driverClickTimer);
      setDriverClickTimer(null);

      const currentFilteredDriverId = (window as any).mapFilteredCleanerId as number | null;
      if (currentFilteredDriverId === driver.id) {
        setFilteredDriverIdForMap(null);
        (window as any).mapFilteredCleanerId = null;
        toast({
          title: "Filtro mappa rimosso",
          description: "Ora visualizzi tutte le task in mappa",
          variant: "default",
        });
      } else {
        setFilteredDriverIdForMap(driver.id);
        (window as any).mapFilteredCleanerId = driver.id;
        (window as any).mapFilteredTaskId = null;
        const driverLabel =
          driversAliases[driver.id]?.alias ||
          driver.alias ||
          `${(driver.name || "").trim()} ${(driver.lastname || "").trim()}`.trim() ||
          `Driver ${driver.id}`;
        toast({
          title: "Filtro mappa attivato",
          description: `Visualizzi solo le task di ${driverLabel}`,
          variant: "default",
        });
        openTimelineMapPanel();
      }
      return;
    }

    const timer = setTimeout(() => {
      openDriverDetails(driver);
      setDriverClickTimer(null);
    }, 250);
    setDriverClickTimer(timer);
  };

  useEffect(() => {
    return () => {
      if (driverClickTimer) {
        clearTimeout(driverClickTimer);
      }
    };
  }, [driverClickTimer]);

  useEffect(() => {
    const sync = setInterval(() => {
      const globalFilteredDriverId = (window as any).mapFilteredCleanerId;
      const normalized =
        globalFilteredDriverId == null || Number.isNaN(Number(globalFilteredDriverId))
          ? null
          : Number(globalFilteredDriverId);
      setFilteredDriverIdForMap((prev) => (prev === normalized ? prev : normalized));
    }, 250);

    return () => clearInterval(sync);
  }, []);

  const handleOpenAliasDialogForDriver = (d: LogisticsDriverRow) => {
    const currentAlias = driversAliases[d.id]?.alias ?? d.alias ?? "";
    setEditingAlias(currentAlias);
    setAliasDialog({
      open: true,
      driverId: d.id,
      driverName: `${d.name ?? ""} ${d.lastname ?? ""}`.trim() || `ID ${d.id}`,
    });
  };

  const handleSaveDriverAlias = async () => {
    if (aliasDialog.driverId == null) return;
    setIsSavingAlias(true);
    try {
      const response = await fetch("/api/update-cleaner-alias", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cleanerId: aliasDialog.driverId,
          alias: editingAlias,
          date: workDate,
          scope: "logistics",
        }),
      });
      if (!response.ok) throw new Error("Salvataggio alias fallito");
      await loadDriverAliases();
      await onRefresh();
      toast({ title: "Alias salvato", variant: "success" });
      setAliasDialog({ open: false, driverId: null, driverName: "" });
    } catch (e: any) {
      toast({
        title: "Errore",
        description: e?.message || "Impossibile salvare l'alias",
        variant: "destructive",
      });
    } finally {
      setIsSavingAlias(false);
    }
  };

  const handleOpenEditDriverStartTime = (d: LogisticsDriverRow) => {
    setPendingEditStartTime(d.start_time || "10:00");
    setEditDriverStartDialog({
      open: true,
      driverId: d.id,
      driverName: `${d.name ?? ""} ${d.lastname ?? ""}`.trim() || `ID ${d.id}`,
    });
  };

  const handleSaveEditedDriverStartTime = async () => {
    if (editDriverStartDialog.driverId == null) return;
    if (!/^\d{2}:\d{2}$/.test(pendingEditStartTime)) {
      toast({
        variant: "destructive",
        title: "Formato orario non valido",
        description: "Usa HH:mm (es. 10:00)",
      });
      return;
    }
    setIsSavingDriverStartTime(true);
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-logistics-driver-start-time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driverId: editDriverStartDialog.driverId,
          startTime: pendingEditStartTime,
          date: workDate,
          modified_by: user.username || "unknown",
        }),
      });
      if (!response.ok) throw new Error("Aggiornamento start time fallito");
      await onRefresh();
      setSelectedDriverForDetails((prev) =>
        prev && prev.id === editDriverStartDialog.driverId
          ? { ...prev, start_time: pendingEditStartTime }
          : prev
      );
      toast({ title: "Start time aggiornato", variant: "success" });
      setEditDriverStartDialog({ open: false, driverId: null, driverName: "" });
    } catch (e: any) {
      toast({
        title: "Errore",
        description: e?.message || "Impossibile salvare",
        variant: "destructive",
      });
    } finally {
      setIsSavingDriverStartTime(false);
    }
  };

  const handleOpenEditDriverEndTime = (d: LogisticsDriverRow) => {
    setPendingEditEndTime(d.end_time || "20:00");
    setEditDriverEndDialog({
      open: true,
      driverId: d.id,
      driverName: `${d.name ?? ""} ${d.lastname ?? ""}`.trim() || `ID ${d.id}`,
    });
  };

  const handleSaveEditedDriverEndTime = async () => {
    if (editDriverEndDialog.driverId == null) return;
    if (!/^\d{2}:\d{2}$/.test(pendingEditEndTime)) {
      toast({
        variant: "destructive",
        title: "Formato orario non valido",
        description: "Usa HH:mm (es. 20:00)",
      });
      return;
    }
    setIsSavingDriverEndTime(true);
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-logistics-driver-end-time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driverId: editDriverEndDialog.driverId,
          endTime: pendingEditEndTime,
          date: workDate,
          modified_by: user.username || "unknown",
        }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.message || "Aggiornamento end time fallito");
      }
      await onRefresh();
      setSelectedDriverForDetails((prev) =>
        prev && prev.id === editDriverEndDialog.driverId
          ? { ...prev, end_time: pendingEditEndTime }
          : prev
      );
      toast({ title: "End time aggiornato", variant: "success" });
      setEditDriverEndDialog({ open: false, driverId: null, driverName: "" });
    } catch (e: any) {
      toast({
        title: "Errore",
        description: e?.message || "Impossibile salvare",
        variant: "destructive",
      });
    } finally {
      setIsSavingDriverEndTime(false);
    }
  };

  const persistFirstLogisticsTaskStart = async (
    driverId: number,
    taskId: string | number,
    startTime: string | null,
  ) => {
    setIsSavingFirstTaskTime(true);
    try {
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/reschedule-first-logistics-task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driverId,
          taskId,
          startTime,
          date: workDate,
          modified_by: currentUser.username || "unknown",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || result.message || "Errore nello spostamento dell'orario");
      }
      await onRefresh();
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile spostare l'inizio della prima task",
        variant: "destructive",
      });
    } finally {
      setFirstTaskTimeShiftPreview(null);
      setIsSavingFirstTaskTime(false);
    }
  };

  const handleReset = async () => {
    setIsResetting(true);
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      const res = await fetch("/api/reset-logistics-timeline-assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: workDate, modified_by: user.username || "unknown" }),
      });
      if (!res.ok) throw new Error("reset failed");
      toast({ title: "Assegnazioni resettate", variant: "success" });
      await onRefresh();
    } catch {
      toast({ title: "Errore", description: "Reset non riuscito", variant: "destructive" });
    } finally {
      setIsResetting(false);
      setShowResetDialog(false);
    }
  };

  return (
    <>
      <div
        className={cn(
          "relative overflow-hidden rounded-lg border-2 border-custom-blue bg-custom-blue-light shadow-sm",
          className
        )}
      >
        {(isLoadingOverlay || removeSelectedDriversMutation.isPending || isAddingDriverToTimeline) && (
          <div className="absolute inset-0 z-50 rounded-lg bg-black/20 backdrop-blur-sm pointer-events-none dark:bg-black/40 flex items-center justify-center">
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-8 w-8 animate-spin text-custom-blue" />
              <p className="text-sm font-medium text-foreground">
                {isAddingDriverToTimeline ? "La timeline sta ragionando..." : "Aggiornamento…"}
              </p>
            </div>
          </div>
        )}

        <div className="px-4 py-4 border-b border-border">
          <div className="mb-1 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <h2 className="text-xl font-bold text-foreground flex items-center justify-self-start">
              <CalendarIcon className="w-5 h-5 mr-2 text-custom-blue" />
              Timeline Logistica - {drivers.length} Driver
            </h2>
            {selectedAdamSyncNotice && selectedAdamSyncNotice.tasks.length > 0 ? (
              <div className="print:hidden justify-self-center inline-flex items-center gap-1">
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-yellow-400 bg-yellow-200 text-yellow-950 shadow-sm hover:bg-yellow-300 disabled:cursor-default disabled:opacity-40 dark:border-yellow-600 dark:bg-yellow-800/50 dark:text-yellow-50 dark:hover:bg-yellow-800/70"
                  aria-label="Sync precedente"
                  data-viewer-allow=""
                  disabled={!canBrowseOlderAdamSync}
                  onClick={() => setAdamSyncIndex((index) => Math.max(0, index - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-md border border-yellow-400 bg-yellow-200 px-3 py-1 text-center text-sm font-semibold text-yellow-950 shadow-sm hover:bg-yellow-300 dark:border-yellow-600 dark:bg-yellow-800/50 dark:text-yellow-50 dark:hover:bg-yellow-800/70"
                  data-viewer-allow=""
                  onClick={() => setShowAdamSyncChanges(true)}
                >
                  <span aria-hidden="true">⚠️</span>
                  <span>
                    {`${adamSyncClock ? `${adamSyncClock} ` : ""}Sync from ADAM, ci sono dei cambiamenti ai task assegnati`}
                  </span>
                </button>
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-yellow-400 bg-yellow-200 text-yellow-950 shadow-sm hover:bg-yellow-300 disabled:cursor-default disabled:opacity-40 dark:border-yellow-600 dark:bg-yellow-800/50 dark:text-yellow-50 dark:hover:bg-yellow-800/70"
                  aria-label="Sync successiva"
                  data-viewer-allow=""
                  disabled={!canBrowseNewerAdamSync}
                  onClick={() =>
                    setAdamSyncIndex((index) => Math.min(adamSyncHistory.length - 1, index + 1))
                  }
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <span />
            )}
            <div className="flex justify-self-end gap-3 print:hidden">
              <Button
                type="button"
                variant={timelineMultiSelect?.isActive ? "default" : "outline"}
                size="sm"
                onClick={() => timelineMultiSelect?.toggleMode()}
                disabled={
                  isReadOnly ||
                  !timelineMultiSelect ||
                  !driversAssignments.some((row) => (row.tasks || []).length > 0)
                }
                className="border-2 border-custom-blue px-2"
                aria-pressed={timelineMultiSelect?.isActive}
                title={
                  timelineMultiSelect?.isActive
                    ? timelineMultiSelect.selectedTasks.length > 0
                      ? `Disattiva la selezione multipla (${timelineMultiSelect.selectedTasks.length} task)`
                      : "Disattiva la selezione multipla in timeline"
                    : "Seleziona più task in timeline e trascinale insieme"
                }
                data-testid="button-toggle-timeline-multiselect"
              >
                <CheckSquare className="h-4 w-4" />
              </Button>
              <TimelineActionHistoryButton workDate={workDate} variant="logistics" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-viewer-allow=""
                aria-pressed={statisticsOpen}
                title={statisticsOpen ? "Chiudi statistiche" : "Apri statistiche"}
                className={cn(
                  "flex items-center gap-2 border-2 border-custom-blue",
                  statisticsOpen && "bg-custom-blue-light"
                )}
                onClick={() => onOpenStatistics?.()}
              >
                <BarChart3 className="w-4 h-4 shrink-0" aria-hidden />
                Statistiche
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-viewer-allow=""
                aria-pressed={mapOpen}
                title={mapOpen ? "Chiudi mappa" : "Apri mappa"}
                className={cn(
                  "flex items-center gap-2 border-2 border-custom-blue",
                  mapOpen && "bg-custom-blue-light"
                )}
                onClick={() => onOpenMap?.()}
              >
                <MapIcon className="w-4 h-4 shrink-0" aria-hidden />
                Mappa
              </Button>
              <Button
                variant="outline"
                size="sm"
                data-viewer-allow=""
                disabled={isReadOnly}
                className="flex items-center gap-2 border-2 border-custom-blue"
                onClick={() =>
                  setLocation(`/convocazioni?kind=drivers&date=${encodeURIComponent(workDate)}`)
                }
              >
                <Truck className="w-4 h-4 shrink-0" aria-hidden />
                Convocazioni
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={isReadOnly || !hasTasksInTimeline || isResetting}
                className="flex items-center gap-2 border-2 border-custom-blue"
                onClick={() => setShowResetDialog(true)}
                title={!hasTasksInTimeline ? "Nessuna task in timeline" : "Reset assegnazioni"}
              >
                {isResetting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                Reset Assegnazioni
              </Button>
              <TimelineDayExportButton workDate={workDate} />
            </div>
          </div>
        </div>

        <div ref={setScrollRootRef} className="flex min-h-0 flex-col overflow-hidden px-1 pt-4 pb-4">
          <div className="flex items-stretch mb-0 px-1 h-[40px]">
            <div className="flex-shrink-0 h-full print:hidden" style={{ width: `${driverColumnWidth}px` }} />
            <div
              ref={registerTimelineScrollRef}
              onScroll={handleTimelineScroll}
              onPointerDown={handleTimelinePointerDown}
              onPointerMove={handleTimelinePointerMove}
              onPointerUp={stopTimelinePan}
              onPointerCancel={stopTimelinePan}
              className="timeline-center-scroll min-w-0 flex-1 h-full"
            >
              {priorityWindows && (
                <div className="relative h-full" style={{ width: timelineScaledWidth, minWidth: "100%" }}>
                  {(() => {
                    const hpStartMin = timeToMinutes(priorityWindows.hpStart);
                    const hpEndMin = timeToMinutes(priorityWindows.hpEnd);
                    const hp1 = clamp(minutesToPct(hpStartMin), 0, 100);
                    const hp2 = clamp(minutesToPct(hpEndMin), 0, 100);
                    const lp1 = clamp(minutesToPct(hpEndMin), 0, 100);
                    const lp2 = 100;
                    const TOP_LP = 2;
                    const TOP_MAIN = 18;
                    // EO deve seguire sempre l'inizio visibile della timeline:
                    // se la timeline si estende verso sinistra, anche il bracket EO si estende.
                    const eoLeft = 0;

                    const windows = [
                      { key: "LP" as const, left: lp1, right: lp2, top: TOP_LP, opacity: 0.65 },
                      { key: "EO" as const, left: eoLeft, right: hp1, top: TOP_MAIN, opacity: 0.85 },
                      { key: "HP" as const, left: hp1, right: hp2, top: TOP_MAIN, opacity: 0.75 },
                    ];
                    return windows.map((w) => {
                      const width = Math.max(0, w.right - w.left);
                      if (width < 2) return null;
                      const hideLabel = width < 6;
                      return (
                        <div
                          key={w.key}
                          className="absolute"
                          style={{
                            left: `${w.left}%`,
                            width: `${width}%`,
                            top: `${w.top}px`,
                            opacity: w.opacity,
                          }}
                        >
                          <div className="relative h-[20px]">
                            <div className="absolute left-0 right-0 top-[10px] border-t border-slate-500/60 dark:border-white/60" />
                            <div className="absolute left-0 top-[6px] h-[8px] border-l border-slate-500/60 dark:border-white/60" />
                            <div className="absolute right-0 top-[6px] h-[8px] border-r border-slate-500/60 dark:border-white/60" />
                            {!hideLabel && (
                              <Badge
                                variant="outline"
                                className={cn(
                                  "absolute left-1/2 -translate-x-1/2 top-[-1px] text-xs shrink-0",
                                  w.key === "EO"
                                    ? "bg-blue-500 text-white border-blue-700 dark:bg-blue-600 dark:border-blue-300"
                                    : w.key === "HP"
                                      ? "bg-orange-500 text-white border-orange-700 dark:bg-orange-600 dark:border-orange-300"
                                      : "bg-gray-500 text-white border-gray-700 dark:bg-gray-600 dark:border-gray-300"
                                )}
                              >
                                {w.key}
                              </Badge>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}
            </div>
            <div className="flex-shrink-0 w-20 h-full" />
          </div>

          <div className="flex items-stretch my-0.5 px-1 h-[40px]">
            <div
              className="relative flex-shrink-0 p-1 flex items-center justify-center h-full overflow-visible print:hidden"
              style={{ width: `${driverColumnWidth}px` }}
            >
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[38px] z-0"
              >
                <svg className="h-full w-full" viewBox="0 0 160 38" preserveAspectRatio="none">
                  <path
                    d="M0,38 C16,38 30,34 44,26 C54,20 60,14 68,10 C72,8 76,7 80,7 C84,7 88,8 92,10 C100,14 106,20 116,26 C130,34 144,38 160,38 Z"
                    fill="rgba(239,68,68,0.14)"
                  />
                </svg>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={
                  isReadOnly ||
                  convocatiDrivers.length === 0 ||
                  removeSelectedDriversMutation.isPending
                }
                onClick={() => {
                  setDriverIdsToRemove([]);
                  setShowRemoveDriversDialog(true);
                }}
                className={cn(
                  "absolute inset-x-0 bottom-0 z-10 h-[38px] w-full rounded-none border-0 bg-transparent p-0",
                  "text-red-700 dark:text-red-400 hover:bg-transparent hover:text-red-700 dark:hover:text-red-400"
                )}
                aria-label="Rimuovi driver convocati"
                title={
                  isReadOnly
                    ? "Non disponibile in modalità storico (data passata)"
                    : convocatiDrivers.length === 0
                      ? "Nessun driver convocato da rimuovere"
                      : `Rimuovi convocati (${convocatiDrivers.length})`
                }
              >
                <UserMinus className="w-4 h-4" />
              </Button>
            </div>
            <div className="relative min-w-0 flex-1 h-full overflow-visible">
              {globalTimeSlots[0] && (
                <span
                  className={cn(
                    "pointer-events-none absolute left-0 top-[14px] z-30 inline-flex -translate-x-1/2 flex-col items-center gap-0.5 rounded bg-custom-blue-light px-1 text-[13px] font-medium tabular-nums leading-none text-foreground whitespace-nowrap",
                    timelineScrollLeft > 0 && "invisible"
                  )}
                >
                  <span>{globalTimeSlots[0]}</span>
                </span>
              )}
              <div
                ref={(node) => {
                  timelineRowRef.current = node;
                  registerTimelineScrollRef(node);
                }}
                onScroll={handleTimelineScroll}
                onPointerDown={handleTimelinePointerDown}
                onPointerMove={handleTimelinePointerMove}
                onPointerUp={stopTimelinePan}
                onPointerCancel={stopTimelinePan}
                className="timeline-center-scroll h-full w-full"
              >
                <div
                  className="relative h-full grid"
                  style={{
                    width: timelineScaledWidth,
                    minWidth: "100%",
                    gridTemplateColumns: `repeat(${globalTimeSlots.length}, 1fr)`,
                  }}
                >
                {globalTimeSlots.map((slot, idx) => (
                  <div
                    key={`${slot}-${idx}`}
                    className="relative h-full"
                  >
                    <span
                      className={cn(
                        "absolute top-[14px] z-30 inline-flex flex-col items-center gap-0.5 rounded bg-custom-blue-light px-1 text-[13px] font-medium tabular-nums leading-none text-foreground whitespace-nowrap",
                        idx === 0 ? "invisible -translate-x-1/2" : "-translate-x-1/2"
                      )}
                      style={{ left: "0px" }}
                    >
                      <span>{slot}</span>
                    </span>
                    <div
                      className="absolute top-[30px] h-[8px] border-l border-slate-500/60 dark:border-white/60 z-10"
                      style={{ left: "0px" }}
                    />
                  </div>
                ))}
                {clockNowLineLeftPx != null && (
                  <LogisticsClockNowLine
                    leftPx={clockNowLineLeftPx}
                    label={romeClockNow.label}
                    showLabel
                  />
                )}
                </div>
              </div>
            </div>
            <div className="flex-shrink-0 w-20 h-full text-center text-[13px] font-medium text-foreground border-l border-border/70 px-1 flex items-center justify-center">
              Ore lavorate
            </div>
          </div>

          <div className="timeline-rows-scroll min-h-0 flex-none overflow-x-hidden overflow-y-auto px-1 pb-0 pt-0">
            {drivers.length === 0 && !isReadOnly ? (
              <div className="flex items-center justify-center h-64 bg-yellow-100 dark:bg-yellow-950/50 border-2 border-yellow-300 dark:border-yellow-700 rounded-lg">
                <div className="text-center p-6">
                  <Users className="mx-auto h-12 w-12 text-yellow-600 dark:text-yellow-400 mb-3" />
                  <h3 className="text-lg font-semibold text-yellow-800 dark:text-yellow-200 mb-2">
                    Nessun driver convocato
                  </h3>
                  <p className="text-yellow-700 dark:text-yellow-300">
                    Vai alla pagina Convocazioni per selezionare i driver da convocare
                  </p>
                </div>
              </div>
            ) : drivers.length === 0 && isReadOnly ? (
              <div className="flex items-center justify-center h-64 bg-red-50 dark:bg-red-950/20 border-2 border-red-300 dark:border-blue-800 rounded-lg">
                <div className="text-center p-6">
                  <CalendarIcon className="mx-auto h-12 w-12 text-red-600 dark:text-red-400 mb-3" />
                  <h3 className="text-lg font-semibold text-red-800 dark:text-red-200 mb-2">
                    Nessuna assegnazione presente per questa data
                  </h3>
                  <p className="text-red-700 dark:text-red-300">
                    Non sono disponibili dati salvati per questa data passata
                  </p>
                </div>
              </div>
            ) : (
              drivers.map((driver) => {
                const staffId = logisticsLaneStaffId(driver);
                const laneKey = logisticsDriverLaneKey(driver);
                const rawTasks = [...(assignmentByDriver.get(staffId) || [])].sort(
                  (a, b) => Number(a?.sequence ?? 0) - Number(b?.sequence ?? 0)
                );
                const rawByTaskId = new Map<number, any>();
                for (const rt of rawTasks) {
                  const tid = Number((rt as any)?.task_id);
                  if (Number.isFinite(tid)) rawByTaskId.set(tid, rt);
                }
                const tasks = rawTasks.map((t) => timelineTaskToTask(t, driver.id));
                const latestExecutionTaskId = latestLogisticsExecutionTaskId(tasks);
                const hi = highlightedIdsForDriverTasks(tasks, searchTask);
                const driverRowDisplayLabel = getDriverRowDisplayLabel(driver);
                const driverPlate = getDriverPlate(driver);
                // Durante il drag: nascondi travel/checkout così i task possono riordinarsi in modo ottimistico
                const hideRouteSpacers =
                  activeDragDriverId === staffId ||
                  draggingOverDriverId === staffId;
                return (
                  <div
                    key={laneKey}
                    className="mb-0.5 flex h-[50px] min-w-0"
                  >
                    <div
                      className={cn(
                        "flex-shrink-0 flex items-center overflow-hidden rounded-md border border-border/60 bg-custom-blue-light",
                        "cursor-pointer hover:bg-muted/35 transition-colors",
                        filteredDriverIdForMap === driver.id &&
                          "ring-2 ring-amber-400 border-amber-500 dark:ring-amber-500/80 dark:border-amber-500",
                        driver.isRemoved && "opacity-80 border-red-400 bg-red-50 dark:bg-red-950/40"
                      )}
                      style={{ width: `${driverColumnWidth}px` }}
                      onClick={(e) => handleDriverHeaderClick(driver, e)}
                      title={
                        driver.isRemoved
                          ? "Driver rimosso - Click per sostituire o rimettere"
                          : "Dettagli driver (doppio click: filtro mappa)"
                      }
                    >
                      {!driver.isRemoved && (
                        <div
                          className={cn(
                            "flex-shrink-0 self-center my-[2px] ml-[2px] h-[calc(100%-4px)] rounded-sm",
                            DRIVER_BOX_VARIANT === "left-bar" ? "w-1.5" : "w-7"
                          )}
                          style={{ backgroundColor: getPersonnelHexColor(driver.id, "logistics") }}
                        />
                      )}
                      <div className="flex w-full min-w-0 flex-1 items-center justify-between gap-2 px-2">
                        <div className="flex shrink-0 items-center gap-2">
                          <div className="font-semibold text-[13px] leading-none whitespace-nowrap">
                            {driverRowDisplayLabel}
                          </div>
                          {driver.isRemoved && (
                            <div className="bg-red-600 text-white font-bold text-[10px] px-1 py-0.5 rounded flex-shrink-0">
                              RIMOSSO
                            </div>
                          )}
                          {!driver.isRemoved && driver.role === "Straordinario" && (
                            <div className="bg-red-500 text-white dark:text-black font-bold text-[10px] px-1 py-0.5 rounded flex-shrink-0">
                              S
                            </div>
                          )}
                          {!driver.isRemoved &&
                            driver.role !== "Straordinario" &&
                            driver.role === "Premium" && (
                              <div className="bg-yellow-500 text-white dark:text-black font-bold text-[10px] px-1 py-0.5 rounded flex-shrink-0">
                                P
                              </div>
                            )}
                          {!driver.isRemoved &&
                            driver.role !== "Straordinario" &&
                            driver.role === "Formatore" && (
                              <div className="bg-orange-500 text-white dark:text-black font-bold text-[10px] px-1 py-0.5 rounded flex-shrink-0">
                                F
                              </div>
                            )}
                        </div>
                        {driverPlate && (
                          <div className="rounded border border-custom-blue/40 bg-background/80 px-1 text-[10px] font-semibold leading-4 text-custom-blue flex-shrink-0">
                            {driverPlate}
                          </div>
                        )}
                      </div>
                    </div>
                    <DndDroppableSortableContainer
                      scope="logistics"
                      type="timeline"
                      staffId={staffId}
                      itemIds={tasks.map((task) =>
                        taskDndId("logistics", getTaskDndKey(task), staffId, "timeline")
                      )}
                      insertIndex={tasks.length}
                      disabled={isReadOnly || suppressTaskDrag || isLoadingOverlay}
                      orientation="horizontal"
                      innerRef={registerTimelineScrollRef}
                      onScroll={handleTimelineScroll}
                      onPointerDown={handleTimelinePointerDown}
                      onPointerMove={handleTimelinePointerMove}
                      onPointerUp={stopTimelinePan}
                      onPointerCancel={stopTimelinePan}
                      className={cn(
                        "timeline-center-scroll relative min-w-0 min-h-[45px] flex-1 border-l border-border bg-background",
                        driver.isRemoved && "border-red-300 bg-red-50/50 dark:border-red-800 dark:bg-red-950/25"
                      )}
                    >
                      {(() => {
                        return (
                        <div className="contents">
                          <div
                            className="absolute inset-y-0 left-0 pointer-events-none grid"
                            style={{
                              width: timelineScaledWidth,
                              minWidth: "100%",
                              gridTemplateColumns: `repeat(${globalTimeSlots.length}, 1fr)`,
                            }}
                          >
                            {globalTimeSlots.map((slot, idx) => (
                              <div
                                key={slot}
                                className={cn(
                                  "border-r border-border",
                                  idx % 2 === 0
                                    ? "bg-blue-50/30 dark:bg-blue-950/10"
                                    : "bg-sky-100/30 dark:bg-sky-900/10"
                                )}
                              />
                            ))}
                            {clockNowLineLeftPx != null && (
                              <LogisticsClockNowLine leftPx={clockNowLineLeftPx} />
                            )}
                          </div>
                          {driver.isRemoved && (
                            <div className="absolute inset-0 z-20 pointer-events-none flex items-center pl-2">
                              <span className="bg-red-600 text-white font-bold text-[10px] px-1.5 py-0.5 rounded shadow-sm">
                                RIMOSSO
                              </span>
                            </div>
                          )}
                          <div
                            className="relative z-10 flex items-center h-full min-h-[45px] px-0 gap-0"
                            style={{ width: timelineScaledWidth, minWidth: "100%" }}
                          >
                            {(() => {
                              const virtualMinutes = globalTimelineMinutes;
                              const timelineWidth = timelineContentWidthPx || 0;
                              const lastRawTask =
                                rawTasks.length > 0 ? rawTasks[rawTasks.length - 1] : null;
                              const returnTravelMinutes =
                                returnTravelByDriver.get(staffId) ??
                                (lastRawTask
                                  ? estimateLogisticsReturnToDepotMinutes(lastRawTask)
                                  : 0);
                              const returnTravelWidthPx = minutesToTimelineWidthPx(
                                returnTravelMinutes,
                                virtualMinutes,
                                timelineWidth
                              );

                              // Optimistic insert gap sulla riga target quando l'item
                              // non è nel SortableContext (cross-driver o assign da container).
                              const isExternalAssignTargetRow =
                                hideRouteSpacers &&
                                draggingOverDriverId === staffId &&
                                activeDragDriverId == null &&
                                lastValidDragIndex != null;
                              const isCrossDriverTargetRow =
                                (hideRouteSpacers &&
                                  draggingOverDriverId === staffId &&
                                  activeDragDriverId != null &&
                                  activeDragDriverId !== staffId &&
                                  lastValidDragIndex != null) ||
                                isExternalAssignTargetRow;
                              const isCrossDriverSourceRow =
                                hideRouteSpacers &&
                                activeDragDriverId === staffId &&
                                draggingOverDriverId != null &&
                                draggingOverDriverId !== staffId;
                              const crossDriverInsertWidthPx = Math.max(
                                15 * timelinePxPerMinute,
                                COMPACT_DRAG_MIN_TIMELINE_TASK_WIDTH_PX,
                              );
                              const renderCrossDriverInsertSlot = (atIndex: number) =>
                                isCrossDriverTargetRow &&
                                lastValidDragIndex === atIndex ? (
                                  <div
                                    key={`cross-insert-${staffId}-${atIndex}`}
                                    className="flex-shrink-0"
                                    style={{
                                      width: `${crossDriverInsertWidthPx}px`,
                                      minHeight: "50px",
                                    }}
                                    aria-hidden
                                  />
                                ) : null;

                              return (
                                <>
                            {tasks.map((task, index) => {
                              const tid = Number(task.id);
                              const raw = rawByTaskId.get(tid) as any;
                              const prevRaw = index > 0 ? rawTasks[index - 1] : null;
                              const seq = Number(raw?.sequence ?? index + 1);
                              const travelTime =
                                raw?.travel_time != null
                                  ? Number(raw.travel_time)
                                  : 0;
                              const checkoutWait = computeLogisticsCheckoutWaitGap({
                                    workDate,
                                    sequence: seq,
                                    startTime: raw?.start_time,
                                    checkoutTime: raw?.checkout_time,
                                    checkoutDate: raw?.checkout_date,
                                    checkoutWaitMinutes: raw?.checkout_wait_minutes,
                                    travelMinutes: travelTime,
                                    prevEndTime: prevRaw?.end_time,
                                    prevCheckinDate: prevRaw?.checkin_date,
                                  });
                              const travelWidthPx = minutesToTimelineWidthPx(
                                travelTime,
                                virtualMinutes,
                                timelineWidth
                              );
                              let displayWait = checkoutWait;
                              let initialIdleOffsetPx = 0;
                              if (
                                seq === 1 &&
                                virtualMinutes > 0 &&
                                timelineWidth > 0
                              ) {
                                const gridStartMinutes = timelineStartMinutes;
                                const previewMinutes =
                                  ENABLE_FIRST_LOGISTICS_TASK_TIME_SHIFT &&
                                  firstTaskTimeShiftPreview?.driverId === staffId
                                    ? firstTaskTimeShiftPreview.startMinutes
                                    : null;
                                const taskStartMinutes =
                                  previewMinutes ?? parseHmToMinutes(raw?.start_time, null);
                                const driverStartMinutes =
                                  parseHmToMinutes(driver.start_time, null) ?? gridStartMinutes;
                                const layoutStartMinutes = taskStartMinutes ?? driverStartMinutes;
                                const layout = layoutFirstLogisticsStop({
                                  startMinutes: layoutStartMinutes,
                                  travelMinutes: travelTime,
                                  waitMinutes: checkoutWait,
                                  gridStartMinutes,
                                });
                                displayWait = layout.waitMinutes;
                                initialIdleOffsetPx = minutesToTimelineWidthPx(
                                  layout.idleMinutes,
                                  virtualMinutes,
                                  timelineWidth
                                );
                              }
                              const waitingGapWidthPx = minutesToTimelineWidthPx(
                                displayWait,
                                virtualMinutes,
                                timelineWidth
                              );
                              return (
                                <Fragment key={`${task.id}-${laneKey}-frag`}>
                                  {seq === 1 && initialIdleOffsetPx > 0 && (
                                    <div
                                      className="pointer-events-none flex-shrink-0"
                                      style={{ width: `${initialIdleOffsetPx}px`, minHeight: "50px" }}
                                      aria-hidden
                                    />
                                  )}
                                  {!hideRouteSpacers && (
                                    <LogisticsRouteLineSegment
                                      widthPx={travelWidthPx}
                                      title={
                                        travelTime > 0
                                          ? seq === 1
                                            ? `Partenza da magazzino: ${travelTime} min`
                                            : `${travelTime} min`
                                          : undefined
                                      }
                                      showStartCap={seq === 1 && travelTime > 0}
                                    />
                                  )}
                                  {!hideRouteSpacers && displayWait > 0 && waitingGapWidthPx > 0 && (
                                    <div
                                      className="pointer-events-none flex-shrink-0"
                                      style={{ width: `${waitingGapWidthPx}px`, minHeight: "50px" }}
                                      aria-hidden
                                    />
                                  )}
                                  {renderCrossDriverInsertSlot(index)}
                                  {(() => {
                                    const taskKey = getTaskDndKey(task);
                                    const timelineSelectionActive = timelineMultiSelect?.isActive ?? false;
                                    const selectedTimelineSources = timelineSelectionActive
                                      && timelineMultiSelect?.isTaskSelected(taskKey)
                                      ? [...(timelineMultiSelect?.selectedTasks ?? [])]
                                          .sort((a, b) => a.order - b.order)
                                          .map((selected) => ({
                                            taskId: selected.taskId,
                                            staffId: selected.cleanerId,
                                          }))
                                      : undefined;
                                    const dndData: AppDndItem = {
                                      kind: "task",
                                      scope: "logistics",
                                      taskId: taskKey,
                                      index,
                                      initialIndex: index,
                                      from: {
                                        type: "timeline",
                                        staffId,
                                      },
                                      selectedTaskIds: selectedTimelineSources?.map((selected) => selected.taskId),
                                      selectedTaskSources: selectedTimelineSources,
                                    };
                                    const timelineCardMultiSelect = timelineSelectionActive && timelineMultiSelect
                                      ? {
                                          isMultiSelectMode: true,
                                          selectedTasks: timelineMultiSelect.selectedTasks,
                                          toggleMode: timelineMultiSelect.toggleMode,
                                          toggleTask: (taskId: string) =>
                                            timelineMultiSelect.toggleTask(taskId, staffId),
                                          clearSelection: () => {},
                                          isTaskSelected: timelineMultiSelect.isTaskSelected,
                                          getTaskOrder: timelineMultiSelect.getTaskOrder,
                                        }
                                      : null;
                                    const firstTaskId = raw?.task_id || task.id;

                                    return (
                                  <FirstApartmentTimeShift
                                    enabled={
                                      ENABLE_FIRST_LOGISTICS_TASK_TIME_SHIFT &&
                                      seq === 1 &&
                                      !hideRouteSpacers &&
                                      !isReadOnly &&
                                      !Boolean((task as any).locked) &&
                                      !Boolean((task as any).is_finished)
                                    }
                                    isPinned={Boolean(raw?.manual_start_time)}
                                    startTime={raw?.start_time || task.start_time}
                                    cleanerStartTime={driver.start_time || "10:00"}
                                    cleanerEndTime={driver.end_time || "20:00"}
                                    pxPerMinute={timelinePxPerMinute}
                                    leftSpacePx={initialIdleOffsetPx}
                                    disabled={isSavingFirstTaskTime}
                                    onPreview={(startMinutes) =>
                                      setFirstTaskTimeShiftPreview({
                                        driverId: staffId,
                                        startMinutes,
                                      })
                                    }
                                    onCommit={(nextStart) =>
                                      persistFirstLogisticsTaskStart(
                                        staffId,
                                        firstTaskId,
                                        nextStart,
                                      )
                                    }
                                    onReset={() =>
                                      persistFirstLogisticsTaskStart(
                                        staffId,
                                        firstTaskId,
                                        null,
                                      )
                                    }
                                    onCancel={() => setFirstTaskTimeShiftPreview(null)}
                                  >
                                  <SortableTaskCard
                                    key={`${task.id}-${laneKey}`}
                                    dndId={taskDndId("logistics", taskKey, staffId, "timeline")}
                                    dndData={dndData}
                                    draggingOpacity={0}
                                    hideWhileDragging
                                    collapsePullPx={
                                      isCrossDriverSourceRow
                                        ? crossDriverInsertWidthPx
                                        : 0
                                    }
                                    task={task}
                                    index={index}
                                    workDate={workDate}
                                    isInTimeline
                                    allTasks={tasks}
                                    currentContainer=""
                                    cleanerId={driver.id}
                                    isReadOnly={isReadOnly}
                                    isDragDisabled={
                                      isReadOnly ||
                                      suppressTaskDrag ||
                                      isLoadingOverlay ||
                                      Boolean((task as any).locked) ||
                                      Boolean((task as any).is_finished)
                                    }
                                    timelineWidthPx={timelineContentWidthPx}
                                    timelinePxPerMinute={timelinePxPerMinute}
                                    minTimelineTaskWidthPx={
                                      hideRouteSpacers
                                        ? COMPACT_DRAG_MIN_TIMELINE_TASK_WIDTH_PX
                                        : MIN_TIMELINE_TASK_WIDTH_PX
                                    }
                                    operationsScope="logistics"
                                    latestExecution={String(task.id) === latestExecutionTaskId}
                                    multiSelectContext={timelineCardMultiSelect}
                                    isHighlighted={hi.has(String(task.id))}
                                    timelineRowStaffDisplayLabel={driverRowDisplayLabel}
                                    onLogisticsTimelineMutated={onRefresh}
                                  />
                                  </FirstApartmentTimeShift>
                                    );
                                  })()}
                                </Fragment>
                              );
                            })}
                            {renderCrossDriverInsertSlot(tasks.length)}
                            {!hideRouteSpacers && (
                              <LogisticsRouteLineSegment
                                widthPx={returnTravelWidthPx}
                                title={
                                  returnTravelMinutes > 0
                                    ? `Rientro in magazzino: ${returnTravelMinutes} min`
                                    : undefined
                                }
                                showEndCap
                              />
                            )}
                                </>
                              );
                            })()}
                          </div>
                        </div>
                        );
                      })()}
                    </DndDroppableSortableContainer>
                    <div className="flex-shrink-0 w-20 h-[50px] flex items-center justify-center border-l border-border bg-sky-100/30 dark:bg-sky-900/10 text-center">
                      <span className="text-[13px] font-medium tabular-nums text-foreground">
                        {formatLogisticsWorkedHours(sumLogisticsTaskWorkedMinutes(rawTasks))}
                      </span>
                    </div>
                  </div>
                );
              })
            )}

            {/* Scrollbar (solo se serve) + riga + / Salvato / Invia */}
            <div className="relative z-20 -mx-1 flex shrink-0 flex-col bg-custom-blue-light">
              {/* Linguetta + attaccata alla timeline (sopra la scrollbar se presente) */}
              <div
                className="absolute top-0 left-1 z-30 h-[40px] overflow-visible print:hidden"
                style={{ width: `${driverColumnWidth}px` }}
              >
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-0"
                >
                  <svg className="h-full w-full" viewBox="0 0 160 38" preserveAspectRatio="none">
                    <path
                      d="M0,0 C16,0 30,4 44,12 C54,18 60,24 68,28 C72,30 76,31 80,31 C84,31 88,30 92,28 C100,24 106,18 116,12 C130,4 144,0 160,0 Z"
                      fill="rgba(59,130,246,0.12)"
                    />
                  </svg>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isReadOnly}
                  className="absolute inset-0 z-10 h-full w-full rounded-none border-0 bg-transparent p-0 text-custom-blue hover:bg-transparent hover:text-custom-blue dark:hover:text-custom-blue"
                  aria-label="Aggiungi driver"
                  title="Aggiungi driver"
                  onClick={() => void handleOpenAddDriverDialog(null)}
                >
                  <UserPlus className="w-4 h-4" />
                </Button>
              </div>
              <TimelineHorizontalScrollbar
                labelColumnWidth={driverColumnWidth}
                contentWidth={timelineScaledWidth}
                registerRef={registerTimelineScrollRef}
                onScroll={handleTimelineScroll}
              />
              <div className="relative mt-3 flex h-[40px] shrink-0 items-stretch px-1">
                <div
                  className="relative flex-shrink-0 print:hidden"
                  style={{ width: `${driverColumnWidth}px` }}
                  aria-hidden
                />
                <div className="grid h-full flex-1 grid-cols-[1fr_auto] items-center pl-2 pr-2">
                  <Button
                    onClick={() => {
                      onDismissSendToDriversAttention?.();
                      setShowAdamTransferDialog(true);
                    }}
                    size="sm"
                    variant="outline"
                    className={cn(
                      "col-start-2 h-[38px] justify-self-end border-2 px-3",
                      showSendToDriversAttention ? "animate-blink-send-drivers" : "border-custom-blue",
                    )}
                    disabled={isReadOnly || !hasTasksInTimeline || isTransferringToAdam}
                    title={
                      isReadOnly
                        ? "Non puoi inviare in modalità storico"
                        : !hasTasksInTimeline
                          ? "Nessuna task assegnata nella timeline"
                          : attentionSendToDrivers
                            ? "Giornata confermata: invia le assegnazioni ai driver"
                            : "Invia le assegnazioni logistica ai driver"
                    }
                    data-testid="button-transfer-logistics-adam"
                  >
                    {isTransferringToAdam ? (
                      <RefreshCw className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <svg className="mr-1 h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                      </svg>
                    )}
                    {isTransferringToAdam ? "Invio..." : "Invia a drivers"}
                  </Button>
                </div>
                <div
                  className="pointer-events-none absolute inset-y-0 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap text-sm font-medium leading-none text-slate-600 dark:text-slate-300"
                  data-testid="indicator-logistics-adam-last-save"
                >
                  <CheckCircle className="h-4 w-4 text-custom-blue" />
                  <span>
                    {lastAdamTransfer ? `Inviato il ${(() => {
                      const d = new Date(lastAdamTransfer);
                      const day = String(d.getDate()).padStart(2, "0");
                      const month = String(d.getMonth() + 1).padStart(2, "0");
                      const year = d.getFullYear();
                      const hours = String(d.getHours()).padStart(2, "0");
                      const minutes = String(d.getMinutes()).padStart(2, "0");
                      return `${day}/${month}/${year} alle ${hours}:${minutes}`;
                    })()}` : "Non inviato ai drivers"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AlertDialog open={showAdamTransferDialog} onOpenChange={setShowAdamTransferDialog}>
        <AlertDialogContent className="sm:max-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <CheckCircle className="w-5 h-5" />
              Conferma Trasferimento su ADAM
            </AlertDialogTitle>
            <AlertDialogDescription>
              <p className="text-base text-foreground font-semibold mb-3">
                Salvando su ADAM eventuali assegnazioni salvate precedentemente in questa data, VERRANNO
                SOVRASCRITTE!
              </p>
              <p className="text-sm text-muted-foreground">
                Sei sicuro di voler procedere? Questa azione è irreversibile.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-2 border-custom-blue">Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleTransferLogisticsToAdam()}
              className="border-2 border-custom-blue bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
            >
              Conferma Trasferimento
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showAdamSyncChanges} onOpenChange={setShowAdamSyncChanges}>
        <DialogContent className="max-h-[80vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Cambiamenti da ADAM{adamSyncClock ? ` · ${adamSyncClock}` : ""}</DialogTitle>
            <DialogDescription>
              Ci sono state delle modifiche al programma Housekeeping che potrebbero comportare dei cambiamenti al programma della Logistica
            </DialogDescription>
          </DialogHeader>
          {adamSyncHistory.length > 1 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canBrowseOlderAdamSync}
                onClick={() => setAdamSyncIndex((index) => Math.max(0, index - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                Precedente
              </Button>
              <span className="text-sm font-medium text-muted-foreground">
                {adamSyncIndex + 1} di {adamSyncHistory.length}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canBrowseNewerAdamSync}
                onClick={() =>
                  setAdamSyncIndex((index) => Math.min(adamSyncHistory.length - 1, index + 1))
                }
              >
                Successiva
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          ) : null}
          <div className="space-y-4">
            {selectedAdamSyncNotice?.tasks.map((task) => (
              <div key={`${task.taskId}-${task.removed ? "removed" : "updated"}`}>
                <p className="text-sm font-semibold text-foreground">Task {task.logisticCode}</p>
                <ul className="mt-1 space-y-1">
                  {task.changes.map((change) => (
                    <li key={`${task.taskId}-${change.field}`} className="text-sm text-foreground">
                      <span className="font-medium">{change.label}:</span> {change.from} → {change.to}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showResetDialog} onOpenChange={setShowResetDialog}>
        <AlertDialogContent className="sm:max-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <RotateCcw className="w-5 h-5" />
              Conferma Reset Assegnazioni
            </AlertDialogTitle>
            <AlertDialogDescription>
              <p className="text-base text-foreground font-semibold mb-3">
                Tutte le task assegnate nella timeline verranno riportate nei containers originali.
              </p>
              <p className="text-sm text-muted-foreground">
                Sei sicuro di voler procedere? Questa azione è irreversibile.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => setShowResetDialog(false)}
              className="border-2 border-custom-blue"
            >
              Annulla
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleReset()}
              className="border-2 border-custom-blue bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
            >
              Ho capito
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={showRemoveDriversDialog}
        onOpenChange={(open) => {
          setShowRemoveDriversDialog(open);
          if (!open) setDriverIdsToRemove([]);
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Rimuovi Driver dalla Timeline</DialogTitle>
            <DialogDescription>
              Seleziona uno o più driver convocati da rimuovere. Le task assegnate restano in timeline finché non vengono riassegnate; se un driver non ha task, sparisce insieme a lui.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between mt-4 mb-2">
            <p className="text-sm text-muted-foreground">
              {driverIdsToRemove.length} selezionat{driverIdsToRemove.length === 1 ? "o" : "i"} su {convocatiDrivers.length}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-custom-blue"
              disabled={convocatiDrivers.length === 0 || removeSelectedDriversMutation.isPending}
              onClick={() => {
                if (driverIdsToRemove.length === convocatiDrivers.length) {
                  setDriverIdsToRemove([]);
                } else {
                  setDriverIdsToRemove(
                    convocatiDrivers.map((d) => Number(d.id)).filter((id) => Number.isFinite(id))
                  );
                }
              }}
            >
              {driverIdsToRemove.length === convocatiDrivers.length && convocatiDrivers.length > 0
                ? "Deseleziona tutti"
                : "Seleziona tutti"}
            </Button>
          </div>
          <div className="space-y-2">
            {convocatiDrivers.length === 0 ? (
              <div className="flex min-h-[min(50vh,280px)] flex-col items-center justify-center py-8 px-2">
                <p className="text-muted-foreground text-center">Nessun driver convocato da rimuovere.</p>
              </div>
            ) : (
              [...convocatiDrivers]
                .sort((a, b) => {
                  const labelA = `${a.lastname || ""} ${a.name || ""}`.trim();
                  const labelB = `${b.lastname || ""} ${b.name || ""}`.trim();
                  return labelA.localeCompare(labelB, "it", { sensitivity: "base" });
                })
                .map((driver) => {
                  const isSelected = driverIdsToRemove.includes(driver.id);
                  return (
                    <div
                      key={driver.id}
                      className={`flex items-center justify-between p-3 border rounded-lg cursor-pointer ${
                        isSelected
                          ? "bg-accent border-custom-blue"
                          : "hover:bg-accent"
                      }`}
                      onClick={() => {
                        setDriverIdsToRemove((prev) =>
                          prev.includes(driver.id)
                            ? prev.filter((id) => id !== driver.id)
                            : [...prev, driver.id]
                        );
                      }}
                      data-testid={`remove-driver-option-${driver.id}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => {
                            setDriverIdsToRemove((prev) =>
                              prev.includes(driver.id)
                                ? prev.filter((id) => id !== driver.id)
                                : [...prev, driver.id]
                            );
                          }}
                          onClick={(e) => e.stopPropagation()}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {driver.name} {driver.lastname}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {driver.role ?? "Driver"}
                            {driver.contract_type != null && driver.contract_type !== ""
                              ? ` • Contratto: ${driver.contract_type}`
                              : ""}
                            {" • "}
                            {Number(driver.counter_hours ?? 0).toFixed(2)}h
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {driver.role === "Formatore" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-200 border-orange-300 dark:border-orange-700">
                            Formatore
                          </span>
                        )}
                        {driver.role === "Standard" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-200 border-green-300 dark:border-green-700">
                            Standard
                          </span>
                        )}
                        {driver.role === "Straordinario" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200 border-red-300 dark:border-red-700">
                            Straordinario
                          </span>
                        )}
                        {driver.role === "Premium" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-yellow-100 text-yellow-800 dark:bg-yellow-950/50 dark:text-yellow-200 border-yellow-300 dark:border-yellow-700">
                            Premium
                          </span>
                        )}
                        {!["Formatore", "Straordinario", "Premium", "Standard"].includes(
                          String(driver.role || "")
                        ) && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-sky-500/30 text-sky-900 dark:bg-sky-500/40 dark:text-sky-100 border-sky-600 dark:border-sky-400">
                            Driver
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
            )}
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button
              variant="outline"
              onClick={() => {
                setShowRemoveDriversDialog(false);
                setDriverIdsToRemove([]);
              }}
              disabled={removeSelectedDriversMutation.isPending}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              onClick={() => removeSelectedDriversMutation.mutate(driverIdsToRemove)}
              disabled={driverIdsToRemove.length === 0 || removeSelectedDriversMutation.isPending}
              className="border-2 border-custom-blue hover:bg-accent hover:text-accent-foreground"
            >
              {removeSelectedDriversMutation.isPending ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Rimozione...
                </>
              ) : driverIdsToRemove.length === 0 ? (
                "Rimuovi selezionati"
              ) : (
                `Rimuovi selezionati (${driverIdsToRemove.length})`
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={addDriverOpen}
        onOpenChange={(open) => {
          setAddDriverOpen(open);
          if (!open) {
            setDriverToReplace(null);
            setConfirmUnavailableDialog({ open: false, driverId: null });
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {driverToReplace != null ? "Sostituisci driver rimosso" : "Aggiungi driver alla timeline"}
            </DialogTitle>
            <DialogDescription>
              {driverToReplace != null ? (
                <>
                  Sostituendo{" "}
                  <strong>
                    {(() => {
                      const remLane = resolveLogisticsLaneStaffId(driverToReplace);
                      const rem = drivers.find(
                        (d) =>
                          d.id === remLane.driverId &&
                          Boolean(d.leftoverLane) === remLane.leftoverLane
                      );
                      return rem
                        ? `${rem.name ?? ""} ${rem.lastname ?? ""}`.trim() ||
                            `ID ${remLane.driverId}`
                        : `ID ${remLane.driverId}`;
                    })()}
                  </strong>
                  .
                </>
              ) : (
                "Seleziona un driver da aggiungere."
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 mt-4">
            {isLoadingAvailableDrivers ? (
              <div className="flex min-h-[min(50vh,280px)] flex-col items-center justify-center gap-3 py-8">
                <RefreshCw className="h-6 w-6 animate-spin text-custom-blue" />
                <p className="text-muted-foreground text-center">Caricamento driver disponibili…</p>
              </div>
            ) : availableDrivers.length === 0 ? (
              <div className="flex min-h-[min(50vh,280px)] flex-col items-center justify-center py-8 px-2">
                <p className="text-muted-foreground text-center">
                  {driverToReplace != null
                    ? "Nessun driver disponibile per la sostituzione."
                    : "Tutti gli autisti disponibili sono già convocati per questa data."}
                </p>
              </div>
            ) : (
              availableDrivers.map((d: any) => {
                const isAvailable = d.available !== false;
                const leftoverRemoved = driversAssignments.some(
                  (row) =>
                    Number(row.driver?.id) === Number(d.id) &&
                    row.driver?.isRemoved &&
                    (row.tasks?.length || 0) > 0
                );
                const isPutBack =
                  driverToReplace != null &&
                  Number(d.id) === resolveLogisticsLaneStaffId(driverToReplace).driverId;
                return (
                  <div
                    key={d.id}
                    className={cn(
                      "flex items-center justify-between p-3 border rounded-lg cursor-pointer",
                      !isAvailable ? "opacity-70 hover:opacity-80" : "hover:bg-accent"
                    )}
                    onClick={() => handlePickDriver(d.id, isAvailable)}
                  >
                    <div className="flex items-center gap-3">
                      <div>
                        <p className="font-semibold">
                          {d.name} {d.lastname}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {d.role ?? "Driver"}
                          {d.contract_type != null && d.contract_type !== ""
                            ? ` • Contratto: ${d.contract_type}`
                            : ""}
                          {" • "}
                          {Number(d.counter_hours ?? 0).toFixed(2)}h
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap justify-end">
                      {(isPutBack || leftoverRemoved) && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-red-600/15 text-red-800 dark:text-red-200 border-red-500/40">
                          {isPutBack ? "Rimettere" : "Task residue"}
                        </span>
                      )}
                      {!isAvailable && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-gray-500/30 text-gray-800 dark:bg-gray-500/40 dark:text-gray-200 border-gray-600 dark:border-gray-400">
                          Non disponibile
                        </span>
                      )}
                      {d.role === "Formatore" && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-200 border-orange-300 dark:border-orange-700">
                          Formatore
                        </span>
                      )}
                      {d.role === "Straordinario" && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200 border-red-300 dark:border-red-700">
                          Straordinario
                        </span>
                      )}
                      {d.role === "Premium" && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-yellow-100 text-yellow-800 dark:bg-yellow-950/50 dark:text-yellow-200 border-yellow-300 dark:border-yellow-700">
                          Premium
                        </span>
                      )}
                      {d.role === "Standard" && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-200 border-green-300 dark:border-green-700">
                          Standard
                        </span>
                      )}
                      {!["Formatore", "Straordinario", "Premium", "Standard"].includes(
                        String(d.role || "")
                      ) && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-medium bg-sky-500/30 text-sky-900 dark:bg-sky-500/40 dark:text-sky-100 border-sky-600 dark:border-sky-400">
                          Driver
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={startTimeDialog.open}
        onOpenChange={(open) => {
          if (isAddingDriverToTimeline) return;
          if (!open) {
            setStartTimeDialog({ open: false, driverId: null, driverName: "", isAvailable: true });
            setPendingVehicleId("");
            setAddDriverOpen(true);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          {isAddingDriverToTimeline && (
            <div className="absolute inset-0 z-50 flex items-center justify-center rounded-lg bg-background/80 backdrop-blur-sm">
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="h-8 w-8 animate-spin text-custom-blue" />
                <p className="text-sm font-medium text-foreground">La timeline sta ragionando...</p>
              </div>
            </div>
          )}
          <DialogHeader>
            <DialogTitle>Start time e veicolo</DialogTitle>
            <DialogDescription>
              Imposta orario di inizio e veicolo per <strong>{startTimeDialog.driverName}</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <span className="text-sm font-semibold text-muted-foreground mb-2 block">Start time</span>
              <div className="flex items-center justify-center gap-1 bg-background border-2 border-custom-blue rounded-lg px-3 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 hover:bg-red-100 dark:hover:bg-red-900"
                  onClick={(e) => {
                    e.stopPropagation();
                    const [hours, minutes] = pendingStartTime.split(":").map(Number);
                    let totalMinutes = hours * 60 + minutes - 30;
                    if (totalMinutes < 0) totalMinutes += 24 * 60;
                    const newHours = Math.floor(totalMinutes / 60);
                    const newMinutes = totalMinutes % 60;
                    setPendingStartTime(
                      `${String(newHours).padStart(2, "0")}:${String(newMinutes).padStart(2, "0")}`
                    );
                  }}
                >
                  <span className="text-lg font-bold">−</span>
                </Button>
                <span className="text-lg font-mono font-bold min-w-[60px] text-center">{pendingStartTime}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 hover:bg-green-100 dark:hover:bg-green-900"
                  onClick={(e) => {
                    e.stopPropagation();
                    const [hours, minutes] = pendingStartTime.split(":").map(Number);
                    let totalMinutes = hours * 60 + minutes + 30;
                    if (totalMinutes >= 24 * 60) totalMinutes -= 24 * 60;
                    const newHours = Math.floor(totalMinutes / 60);
                    const newMinutes = totalMinutes % 60;
                    setPendingStartTime(
                      `${String(newHours).padStart(2, "0")}:${String(newMinutes).padStart(2, "0")}`
                    );
                  }}
                >
                  <span className="text-lg font-bold">+</span>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mt-2 text-center">
                Intervalli di 30 minuti (+ / −)
              </p>
            </div>
            <div>
              <span className="text-sm font-semibold text-muted-foreground mb-2 block">
                Veicolo <span className="text-red-500">*</span>
              </span>
              {isLoadingLogisticsVehicles ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Caricamento veicoli...
                </div>
              ) : selectableVehicles.length === 0 ? (
                <p className="text-sm text-destructive">Nessun veicolo disponibile per questa data.</p>
              ) : (
                <select
                  value={pendingVehicleId}
                  onChange={(e) => setPendingVehicleId(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 bg-background px-3 text-sm dark:border-slate-700"
                >
                  <option value="">Seleziona veicolo</option>
                  {selectableVehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setStartTimeDialog({ open: false, driverId: null, driverName: "", isAvailable: true });
                setPendingVehicleId("");
                setAddDriverOpen(true);
              }}
              disabled={isAddingDriverToTimeline}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleConfirmStartTimeAndAdd()}
              disabled={
                isAddingDriverToTimeline ||
                isLoadingLogisticsVehicles ||
                !pendingVehicleId ||
                selectableVehicles.length === 0
              }
              className="border-2 border-custom-blue"
            >
              {isAddingDriverToTimeline ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Aggiunta in corso...
                </>
              ) : (
                "Conferma e aggiungi"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmUnavailableDialog.open}
        onOpenChange={(open) => setConfirmUnavailableDialog({ open, driverId: null })}
      >
        <DialogContent className="sm:max-md">
          <DialogHeader>
            <DialogTitle>Conferma Aggiunta Driver</DialogTitle>
            <DialogDescription>
              Il driver selezionato "{confirmUnavailableDialog.driverId ? (() => {
                const driver = availableDrivers.find((d) => d.id === confirmUnavailableDialog.driverId);
                return driver
                  ? `${driver.name ?? ""} ${driver.lastname ?? ""}`.trim() || "Unknown"
                  : "Unknown";
              })() : ""}" non è attualmente disponibile. Vuoi comunque aggiungerlo?
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmUnavailableDialog({ open: false, driverId: null })}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleConfirmAddUnavailableDriver()}
              disabled={isAddingDriverToTimeline}
              className="border-2 border-custom-blue"
            >
              {isAddingDriverToTimeline ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Aggiunta in corso...
                </>
              ) : (
                "Conferma e Aggiungi"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dettagli driver (stile dialog cleaner HK) */}
      <Dialog
        open={driverDetailsOpen}
        onOpenChange={(open) => {
          setDriverDetailsOpen(open);
          if (!open) {
            setSelectedDriverForDetails(null);
            setSelectedSwapDriver("");
          }
        }}
      >
        <DialogContent
          className={cn(
            "sm:max-w-2xl max-h-[80vh] overflow-y-auto",
            "bg-white dark:bg-background"
          )}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 w-full">
              <span className="flex min-w-0 items-center gap-2">
                Dettagli Driver #{selectedDriverForDetails?.id}
                {selectedDriverForDetails &&
                  (selectedDriverForDetails.role === "Straordinario" ? (
                    <span className="px-2 py-0.5 rounded border font-medium text-sm bg-red-600/30 text-gray-900 dark:bg-red-500/40 dark:text-red-200 border-red-700 dark:border-red-400">
                      Straordinario
                    </span>
                  ) : selectedDriverForDetails.role === "Formatore" ? (
                    <span className="px-2 py-0.5 rounded border font-medium text-sm bg-orange-600/30 text-gray-900 dark:bg-orange-500/40 dark:text-orange-200 border-orange-700 dark:border-orange-400">
                      Formatore
                    </span>
                  ) : selectedDriverForDetails.role === "Premium" ? (
                    <span className="px-2 py-0.5 rounded border font-medium text-sm bg-yellow-600/30 text-gray-900 dark:bg-yellow-500/40 dark:text-yellow-200 border-yellow-700 dark:border-yellow-400">
                      Premium
                    </span>
                  ) : selectedDriverForDetails.role === "Standard" ? (
                    <span className="px-2 py-0.5 rounded border font-medium text-sm bg-green-600/30 text-gray-900 dark:bg-green-500/40 dark:text-green-200 border-green-700 dark:border-green-400">
                      Standard
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded border font-medium text-sm bg-sky-500/30 text-sky-900 dark:bg-sky-500/40 dark:text-sky-100 border-sky-600 dark:border-sky-400">
                      Driver
                    </span>
                  ))}
              </span>
              {(() => {
                const vehicleName = String(
                  selectedDriverForDetails?.assigned_vehicle_name ??
                    selectedDriverForDetails?.vehicle_name ??
                    ""
                ).trim();
                if (!vehicleName) return null;
                const isScooterVehicle = /^piaggio\b/i.test(vehicleName);
                return (
                  <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-0.5 rounded border text-sm font-medium bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200 border-sky-300 dark:border-sky-700">
                    {isScooterVehicle ? (
                      <Bike className="h-3.5 w-3.5" />
                    ) : (
                      <Truck className="h-3.5 w-3.5" />
                    )}
                    <span>{vehicleName}</span>
                  </span>
                );
              })()}
            </DialogTitle>
          </DialogHeader>

          {selectedDriverForDetails && (
            <div className="space-y-4 text-gray-900 dark:text-foreground">
              <div className="grid grid-cols-4 gap-x-6 gap-y-4">
                <div className="col-span-2">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1 flex items-center gap-1">
                    Alias
                    <Pencil className="w-3 h-3 text-gray-700 dark:text-muted-foreground/60" />
                  </p>
                  <p
                    className="text-sm p-2 rounded border border-border cursor-pointer hover:bg-muted/50 hover:border-custom-blue"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenAliasDialogForDriver(selectedDriverForDetails);
                    }}
                  >
                    {driversAliases[selectedDriverForDetails.id]?.alias ||
                      selectedDriverForDetails.alias ||
                      `${selectedDriverForDetails.name ?? ""} ${selectedDriverForDetails.lastname ?? ""}`.trim() ||
                      `ID ${selectedDriverForDetails.id}`}
                  </p>
                </div>

                <div className="col-span-1">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1">Nome</p>
                  <Input
                    value={(selectedDriverForDetails.name ?? "").toUpperCase()}
                    readOnly
                    className={displayInputClass}
                  />
                </div>

                <div className="col-span-1">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1">Cognome</p>
                  <Input
                    value={(selectedDriverForDetails.lastname ?? "").toUpperCase()}
                    readOnly
                    className={displayInputClass}
                  />
                </div>

                <div className="col-span-2">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1">
                    Giorni lavorati
                  </p>
                  <div className={cn("flex items-center h-9 min-h-9", displayInputClass)}>
                    <span className="text-sm tabular-nums">
                      {selectedDriverForDetails.counter_days ?? ""}
                    </span>
                    {selectedDriverForDetails.show_plus_one && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="text-sm font-semibold text-yellow-600 dark:text-yellow-500 ml-1">
                            (+1)
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>In programma per questa data ma report non ancora compilato</p>
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>

                <div className="col-span-2">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1">
                    Ore lavorate questa settimana
                  </p>
                  <Input
                    value={String(selectedDriverForDetails.counter_hours ?? "")}
                    readOnly
                    className={displayInputClass}
                  />
                </div>

                <div className="col-span-1">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1 flex items-center gap-1">
                    Start Time
                    {!isReadOnly && (
                      <Pencil className="w-3 h-3 text-gray-700 dark:text-muted-foreground/60" />
                    )}
                  </p>
                  <p
                    className={cn(
                      "text-sm p-2 rounded border border-border",
                      !isReadOnly && "cursor-pointer hover:bg-muted/50 hover:border-custom-blue"
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isReadOnly) handleOpenEditDriverStartTime(selectedDriverForDetails);
                    }}
                  >
                    {selectedDriverForDetails.start_time || "10:00"}
                  </p>
                </div>

                <div className="col-span-1">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1 flex items-center gap-1">
                    End Time
                    {!isReadOnly && (
                      <Pencil className="w-3 h-3 text-gray-700 dark:text-muted-foreground/60" />
                    )}
                  </p>
                  <p
                    className={cn(
                      "text-sm p-2 rounded border border-border",
                      !isReadOnly && "cursor-pointer hover:bg-muted/50 hover:border-custom-blue"
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isReadOnly) handleOpenEditDriverEndTime(selectedDriverForDetails);
                    }}
                  >
                    {selectedDriverForDetails.end_time || "20:00"}
                  </p>
                </div>

                <div className="col-span-2">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-1">
                    Tipo contratto
                  </p>
                  <Input
                    value={String(selectedDriverForDetails.contract_type ?? "")}
                    readOnly
                    className={displayInputClass}
                  />
                </div>
              </div>

              {!selectedDriverForDetails.isRemoved && !isReadOnly && (
                <div className="border-t pt-4 mt-4">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-3">
                    Scambia Driver
                  </p>
                  <p className="text-xs text-gray-700 dark:text-muted-foreground mb-3">
                    Seleziona un altro driver per scambiare le task assegnate.
                  </p>
                  <div className="flex gap-3 items-end">
                    <div className="flex-1">
                      <Select
                        value={selectedSwapDriver}
                        onValueChange={setSelectedSwapDriver}
                        disabled={swapDriversMutation.isPending}
                      >
                        <SelectTrigger data-testid="select-swap-driver">
                          <SelectValue placeholder="Seleziona driver…" />
                        </SelectTrigger>
                        <SelectContent>
                          {drivers
                            .filter((d) => d.id !== selectedDriverForDetails.id)
                            .map((d) => (
                              <SelectItem key={d.id} value={String(d.id)}>
                                {driversAliases[d.id]?.alias ||
                                  `${d.name ?? ""} ${d.lastname ?? ""}`.trim() ||
                                  `ID ${d.id}`}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      onClick={handleSwapDrivers}
                      disabled={!selectedSwapDriver || swapDriversMutation.isPending}
                      variant="default"
                      className="flex gap-2 shrink-0"
                      data-testid="button-swap-driver"
                    >
                      {swapDriversMutation.isPending ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          Scambio…
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-4 w-4" />
                          Scambia
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              )}

              {!selectedDriverForDetails.isRemoved && (
                <div className="border-t pt-4 mt-4">
                  <p className="text-sm font-semibold text-gray-800 dark:text-muted-foreground mb-3">
                    Rimuovi driver
                  </p>
                  <p className="text-xs text-gray-700 dark:text-muted-foreground mb-3">
                    Il driver sarà rimosso dalla selezione, ma le sue task rimarranno in timeline. Sarà necessario
                    assegnarle a un altro driver.
                  </p>
                  <Button
                    onClick={() => {
                      setConfirmRemoveDriverId(selectedDriverForDetails.id);
                      setDriverDetailsOpen(false);
                    }}
                    disabled={removeDriverMutation.isPending || isReadOnly}
                    variant="destructive"
                    className="w-full"
                  >
                    Rimuovi dalla selezione
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={aliasDialog.open}
        onOpenChange={(open) => !open && setAliasDialog({ open: false, driverId: null, driverName: "" })}
      >
        <DialogContent
          className="sm:max-md"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Alias
            </DialogTitle>
            <DialogDescription>
              Stai modificando l&apos;alias di <strong>{aliasDialog.driverName}</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">Nuovo Alias</label>
              <Input
                value={editingAlias}
                onChange={(e) => setEditingAlias(e.target.value)}
                placeholder="Inserisci alias"
                className="w-full"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSaveDriverAlias();
                }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAliasDialog({ open: false, driverId: null, driverName: "" })}
              disabled={isSavingAlias}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSaveDriverAlias()}
              disabled={isSavingAlias}
              className="border-2 border-custom-blue"
            >
              {isSavingAlias ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Salvataggio...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  Salva
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editDriverStartDialog.open}
        onOpenChange={(open) => !open && setEditDriverStartDialog({ open: false, driverId: null, driverName: "" })}
      >
        <DialogContent
          className="sm:max-w-md"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Modifica start time</DialogTitle>
            <DialogDescription>
              Orario di inizio per <strong>{editDriverStartDialog.driverName}</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <span className="text-sm font-semibold text-muted-foreground mb-2 block">Start time</span>
              <div className="flex items-center justify-center gap-1 bg-background border-2 border-custom-blue rounded-lg px-3 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 hover:bg-red-100 dark:hover:bg-red-900"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const [hours, minutes] = pendingEditStartTime.split(":").map(Number);
                    let totalMinutes = hours * 60 + minutes - 30;
                    if (totalMinutes < 0) totalMinutes += 24 * 60;
                    const newHours = Math.floor(totalMinutes / 60);
                    const newMinutes = totalMinutes % 60;
                    setPendingEditStartTime(
                      `${String(newHours).padStart(2, "0")}:${String(newMinutes).padStart(2, "0")}`
                    );
                  }}
                >
                  <span className="text-lg font-bold">−</span>
                </Button>
                <span className="text-lg font-mono font-bold min-w-[60px] text-center">{pendingEditStartTime}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 hover:bg-green-100 dark:hover:bg-green-900"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const [hours, minutes] = pendingEditStartTime.split(":").map(Number);
                    let totalMinutes = hours * 60 + minutes + 30;
                    if (totalMinutes >= 24 * 60) totalMinutes -= 24 * 60;
                    const newHours = Math.floor(totalMinutes / 60);
                    const newMinutes = totalMinutes % 60;
                    setPendingEditStartTime(
                      `${String(newHours).padStart(2, "0")}:${String(newMinutes).padStart(2, "0")}`
                    );
                  }}
                >
                  <span className="text-lg font-bold">+</span>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mt-2 text-center">Intervalli di 30 minuti (+ / −)</p>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditDriverStartDialog({ open: false, driverId: null, driverName: "" })}
              className="border-2 border-custom-blue"
              disabled={isSavingDriverStartTime}
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSaveEditedDriverStartTime()}
              disabled={isSavingDriverStartTime}
              className="border-2 border-custom-blue"
            >
              {isSavingDriverStartTime ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Salvataggio…
                </>
              ) : (
                "Salva"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editDriverEndDialog.open}
        onOpenChange={(open) => !open && setEditDriverEndDialog({ open: false, driverId: null, driverName: "" })}
      >
        <DialogContent
          className="sm:max-w-md"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Modifica end time</DialogTitle>
            <DialogDescription>
              Orario di fine per <strong>{editDriverEndDialog.driverName}</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <span className="text-sm font-semibold text-muted-foreground mb-2 block">End time</span>
              <div className="flex items-center justify-center gap-1 bg-background border-2 border-custom-blue rounded-lg px-3 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 hover:bg-red-100 dark:hover:bg-red-900"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const [hours, minutes] = pendingEditEndTime.split(":").map(Number);
                    let totalMinutes = hours * 60 + minutes - 30;
                    if (totalMinutes < 0) totalMinutes += 24 * 60;
                    const newHours = Math.floor(totalMinutes / 60);
                    const newMinutes = totalMinutes % 60;
                    setPendingEditEndTime(
                      `${String(newHours).padStart(2, "0")}:${String(newMinutes).padStart(2, "0")}`
                    );
                  }}
                >
                  <span className="text-lg font-bold">−</span>
                </Button>
                <span className="text-lg font-mono font-bold min-w-[60px] text-center">{pendingEditEndTime}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 hover:bg-green-100 dark:hover:bg-green-900"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const [hours, minutes] = pendingEditEndTime.split(":").map(Number);
                    let totalMinutes = hours * 60 + minutes + 30;
                    if (totalMinutes >= 24 * 60) totalMinutes -= 24 * 60;
                    const newHours = Math.floor(totalMinutes / 60);
                    const newMinutes = totalMinutes % 60;
                    setPendingEditEndTime(
                      `${String(newHours).padStart(2, "0")}:${String(newMinutes).padStart(2, "0")}`
                    );
                  }}
                >
                  <span className="text-lg font-bold">+</span>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mt-2 text-center">Intervalli di 30 minuti (+ / −)</p>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditDriverEndDialog({ open: false, driverId: null, driverName: "" })}
              className="border-2 border-custom-blue"
              disabled={isSavingDriverEndTime}
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSaveEditedDriverEndTime()}
              disabled={isSavingDriverEndTime}
              className="border-2 border-custom-blue"
            >
              {isSavingDriverEndTime ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Salvataggio…
                </>
              ) : (
                "Salva"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmRemoveDriverId != null} onOpenChange={(open) => !open && setConfirmRemoveDriverId(null)}>
        <AlertDialogContent className="sm:max-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <UserMinus className="w-5 h-5" />
              Rimuovere il driver dalla selezione?
            </AlertDialogTitle>
            <AlertDialogDescription>
              <p className="text-base text-foreground font-semibold mb-3">
                {confirmRemoveDriverId != null
                  ? (() => {
                      const d = drivers.find((x) => x.id === confirmRemoveDriverId);
                      const label = d
                        ? `${d.name ?? ""} ${d.lastname ?? ""}`.trim() || `ID ${confirmRemoveDriverId}`
                        : `ID ${confirmRemoveDriverId}`;
                      return (
                        <>
                          Confermi la rimozione di <strong>{label}</strong> dai convocati per questa data?
                        </>
                      );
                    })()
                  : null}
              </p>
              <p className="text-sm text-muted-foreground">
                Le sue task rimarranno in timeline finché non verrà sostituito.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-2 border-custom-blue">Annulla</AlertDialogCancel>
            <AlertDialogAction
              className="border-2 border-custom-blue bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
              onClick={() => {
                if (confirmRemoveDriverId != null) removeDriverMutation.mutate(confirmRemoveDriverId);
              }}
              disabled={removeDriverMutation.isPending}
            >
              Rimuovi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}





