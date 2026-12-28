import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { useComparisonSelection } from "@/components/comparison/comparison-selection";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TaskType as Task } from "@shared/schema";
import { formatClockLabel } from "@shared/clock-display";
import {
  getLogisticsTimelineViolationMessages,
  getLogisticsTimelineViolationShortLabels,
  pickLogisticsViolationFields,
} from "@shared/logistics-scheduling-constraints";
import {
  getHousekeepingTimelineViolationMessages,
  getHousekeepingTimelineViolationShortLabels,
} from "@shared/housekeeping-timeline-violations";
import {
  resolveLogisticsTaskKind,
  type LogisticsTaskKind,
} from "@shared/logistics-task-kind";
import {
  resolveLogisticsTaskExecutionStatus,
  type LogisticsTaskExecutionStatus,
} from "@shared/logistics-task-execution-status";
import {
  resolveHousekeepingCleaningMinutes,
  resolveHousekeepingTaskExecutionStatus,
  resolveHousekeepingWorkProgress,
  type HousekeepingTaskExecutionStatus,
} from "@shared/housekeeping-task-execution-status";
import {
  hasManualCleaningSplit,
  hasManualCleaningTime,
  splitCleaningTimeAcrossCollaborators,
} from "@shared/wass-cleaning-time";
import {
  formatScheduleDurationLabel,
  hasManualCheckin,
  hasManualCheckout,
  hasManualCustomerNote,
  hasManualOperation,
  hasManualPax,
  hasManualSchedule,
  manualScheduleSpanMinutes,
  normalizeScheduleClock,
  scheduleClockToMinutes,
} from "@shared/wass-manual-schedule";
import { minutesToScheduleClock, taskScheduleFloor } from "@shared/housekeeping-start-shift";
import { countedCleaningMinutes, timelineBarDurationLabel } from "@shared/operation-base-duration";
import { NoteOperativeQuickMenu, type NoteQuickCategory } from "@/components/note-operative-quick-menu";
import { NoteOperativeTaskPanel } from "@/components/note-operative-task-panel";
import { SequenceSummaryViolationIndicator } from "@/components/sequence-summary-violation-indicator";
import { ignoreTriadeMismatch, useTriadeMismatchIgnored } from "@/lib/triade-mismatch-ignore";
import { usePassaggioConsegneEnabled } from "@/lib/passaggio-consegne-enabled";
import {
  isStaleIntervention,
  markStaleInterventionOpened,
  useDayLastInterventions,
  useStaleInterventionOpened,
} from "@/lib/stale-intervention-alert";
import { noteOperativeHits, type NoteOperativeDoc } from "@/lib/note-operative-matches";
import { requestOpenNoteOperative } from "@/lib/note-operative-open";
import { getStoredUser, getStoredUserRole, isLogisticaRole } from "@/lib/auth-role";
import { StructureAccessKeyTypeField } from "@/components/structure-access-key-type";
import {
  DIALOG_SECTION_CORNER_BADGE_WRAP_CLASS,
  LOGISTICS_KIND_BADGE_LABEL,
  LogisticsKindAddBadge,
  LogisticsKindBadge,
  LogisticsKindPickerDialog,
  LogisticsSequenceBadge,
  logisticsKindStripeClass,
} from "@/lib/logistics-task-kind-ui";
import {
  hasLogisticsExecutionStatusColor,
  LogisticsExecutionPausedIcon,
  logisticsExecutionStatusSurfaceClass,
} from "@/lib/logistics-task-execution-status-ui";
import {
  hasHousekeepingExecutionStatusColor,
  HousekeepingWorkProgressLine,
  HOUSEKEEPING_PROGRESS_ADVANCED_CLASS,
  HOUSEKEEPING_PROGRESS_SURFACE_CLASS,
  HOUSEKEEPING_TIME_ELAPSED_SURFACE_CLASS,
  housekeepingExecutionStatusSurfaceClass,
} from "@/lib/housekeeping-task-execution-status-ui";
import { format, parseISO } from "date-fns";
import { it } from "date-fns/locale";
import { fetchWithOperation } from '@/lib/operationManager';
import { openTimelineMapPanel } from "@/lib/timeline-map-panel";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Calendar as CalendarPicker } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipProvider,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { HelpCircle, ChevronLeft, ChevronRight, Save, Pencil, Calendar as CalendarIcon, Lock, LockOpen, Users, UserPlus, Trash2, RefreshCw, Truck, Building2, User, ClipboardList, Cloud } from "lucide-react";
import { CleanerSelectorDialog } from "@/components/dialogs/cleaner-selector-dialog";
import { cn } from "@/lib/utils";
import { copyTextToClipboard, isCopyableTaskValue, showCopiedNotice } from "@/lib/copy-text";
import { useToast } from "@/hooks/use-toast";
import { isContinuazioneStraordinariaTask, isTaskLocked } from "@/lib/taskValidation";
import { useTaskTriade } from "@/lib/task-triade";
import { useDayTriade } from "@/lib/day-triade";
import { useDayCleanerTriade } from "@/lib/day-cleaner-triade";
import { parseCleanerTriade, TaskTriadMark, type CleanerTriadeLevel } from "@/components/triad-mark";
import { DayTriadLevel } from "@/components/day-triad-level";
import { useTriadeEnabled } from "@/lib/triade-enabled";
import {
  getHousekeepingTypeTier,
  type HousekeepingTypeTier,
} from "@/lib/housekeeping-intervention-type";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Normalizza la chiave di una task indipendentemente dal campo usato
const getTaskKey = (t: any) => String(t?.id ?? t?.task_id ?? t?.logistic_code ?? "");

const localWorkDateYmd = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

/** HK e LG tengono la data in chiavi localStorage diverse. */
const getSelectedWorkDateForScope = (
  scope: "housekeeping" | "office" | "logistics"
): string => {
  const key =
    scope === "logistics" ? "selected_logistics_work_date" : "selected_work_date";
  return localStorage.getItem(key) || localWorkDateYmd();
};

function withMutationScope<T extends Record<string, unknown>>(
  payload: T,
  scope?: "housekeeping" | "office" | "logistics"
): T {
  if (!scope || scope === "housekeeping") return payload;
  return { ...payload, scope };
}

// Chiave di navigazione per il dialog (evita collisioni su task_id duplicati).
const getTaskNavigationKey = (t: any, listIndex?: number) =>
  `${getTaskKey(t)}::${String((t as any)?.sequence ?? "")}::${String(listIndex ?? "")}`;

// Minuti salvati su ADAM/WASS. Non include la durata di base usata solo per disegnare la barra.
const getStoredCleaningMinutes = (taskObj: any): number => {
  const direct = Number(taskObj?.cleaning_time ?? taskObj?.cleaningTime);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
  const duration = String(taskObj?.duration || "0.0");
  const [hours, mins] = duration.split(".").map(Number);
  return (hours || 0) * 60 + (mins || 0);
};

// Minuti del singolo cleaner: in collaborazione è già la quota divisa.
// Se ADAM ha mandato 0, mostra il blocco già disegnato in timeline.
const getDisplayedCleaningMinutes = (taskObj: any): number => {
  const stored = getStoredCleaningMinutes(taskObj);
  if (stored > 0) return stored;
  return countedCleaningMinutes(taskObj);
};

/** Orario di base delle impostazioni, mostrato solo perché ADAM ha mandato 0 ore. */
const usesPresetBaseDuration = (taskObj: any): boolean => {
  if (hasManualCleaningTime(taskObj)) return false;
  return getStoredCleaningMinutes(taskObj) <= 0 && getDisplayedCleaningMinutes(taskObj) > 0;
};

const getCollaboratorCount = (taskObj: any): number => {
  const count = Number(taskObj?.collaborator_count);
  return Number.isFinite(count) && count > 1 ? Math.round(count) : 1;
};

// Minuti dell'intero appartamento, indipendenti da quanti cleaner ci lavorano.
const getTotalCleaningMinutes = (taskObj: any): number => {
  const base = Number(taskObj?.base_cleaning_time);
  if (Number.isFinite(base) && base > 0) return Math.round(base);
  const stored = getStoredCleaningMinutes(taskObj);
  const displayed = getDisplayedCleaningMinutes(taskObj);
  if (stored <= 0) return displayed;
  return displayed * getCollaboratorCount(taskObj);
};

const formatCleaningHours = (minutes: unknown): string => {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const minutesToHourMinuteFields = (totalMinutes: number): { hours: string; minutes: string } => {
  const total = Math.max(0, Math.round(Number(totalMinutes) || 0));
  return {
    hours: String(Math.floor(total / 60)),
    minutes: String(total % 60).padStart(2, "0"),
  };
};

/** Minuti totali da ore e minuti. null se i minuti superano 59. */
const hourMinuteFieldsToMinutes = (hoursRaw: string, minutesRaw: string): number | null => {
  const hoursText = hoursRaw.trim();
  const minutesText = minutesRaw.trim();
  if (hoursText === "" && minutesText === "") return null;
  if ((hoursText !== "" && !/^\d+$/.test(hoursText)) || (minutesText !== "" && !/^\d+$/.test(minutesText))) {
    return null;
  }
  const hours = hoursText === "" ? 0 : Number(hoursText);
  const minutes = minutesText === "" ? 0 : Number(minutesText);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes > 59) return null;
  return hours * 60 + minutes;
};

function HourMinuteDurationFields({
  hours,
  minutes,
  onHoursChange,
  onMinutesChange,
  onSubmit,
}: {
  hours: string;
  minutes: string;
  onHoursChange: (value: string) => void;
  onMinutesChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const keepDigits = (value: string, maxLen: number) => value.replace(/\D/g, "").slice(0, maxLen);

  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label className="text-sm font-semibold text-muted-foreground mb-2 block">Ore</label>
        <Input
          type="text"
          inputMode="numeric"
          value={hours}
          onChange={(e) => onHoursChange(keepDigits(e.target.value, 2))}
          placeholder="1"
          className="w-full"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
          }}
        />
      </div>
      <div>
        <label className="text-sm font-semibold text-muted-foreground mb-2 block">Minuti</label>
        <Input
          type="text"
          inputMode="numeric"
          value={minutes}
          onChange={(e) => {
            const next = keepDigits(e.target.value, 2);
            if (next.length === 2 && Number(next) > 59) return;
            onMinutesChange(next);
          }}
          placeholder="30"
          className="w-full"
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
          }}
        />
      </div>
    </div>
  );
}

// Normalizza data nel formato YYYY-MM-DD per il picker HTML5
const normalizeDate = (dateStr: any): string => {
  if (!dateStr) return "";
  try {
    // Se è già nel formato YYYY-MM-DD, ritorna così
    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return dateStr;
    }
    // Prova a convertire da vari formati
    const parsed = new Date(dateStr);
    if (!isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
  } catch (e) {
    // Silenziosamente fallisce
  }
  return "";
};

const ITALIAN_MONTHS_SHORT = [
  "gen",
  "feb",
  "mar",
  "apr",
  "mag",
  "giu",
  "lug",
  "ago",
  "set",
  "ott",
  "nov",
  "dic",
] as const;

/** "30 set", senza anno. Vuoto se la data non è leggibile. */
function formatDayMonthLabel(dateStr: unknown): string {
  const normalized = normalizeDate(dateStr);
  if (!normalized) return "";
  const [, monthStr, dayStr] = normalized.split("-");
  const month = Number(monthStr);
  const day = Number(dayStr);
  const monthLabel = ITALIAN_MONTHS_SHORT[month - 1];
  if (!monthLabel || !day) return "";
  return `${day} ${monthLabel}`;
}

/** Data accanto all'orario solo se check-in/out non cade nella giornata di lavoro. */
function offDayDateLabel(dateStr: unknown, workDate: string | null | undefined): string | null {
  const normalized = normalizeDate(dateStr);
  const work = String(workDate ?? "").trim().slice(0, 10);
  if (!normalized || !/^\d{4}-\d{2}-\d{2}$/.test(work) || normalized === work) return null;
  return formatDayMonthLabel(normalized) || null;
}

// Normalizza ora nel formato HH:MM per il picker HTML5
const normalizeTime = (timeStr: any): string => {
  if (!timeStr) return "";
  try {
    // Se è già nel formato HH:MM, ritorna così
    if (typeof timeStr === 'string' && /^\d{2}:\d{2}$/.test(timeStr)) {
      return timeStr;
    }
    // Se è HH:MM:SS, rimuovi i secondi
    if (typeof timeStr === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(timeStr)) {
      return timeStr.substring(0, 5);
    }
  } catch (e) {
    // Silenziosamente fallisce
  }
  return "";
};

const PORTAL_LAYER_SELECTOR =
  '[data-radix-select-content],[data-radix-popper-content-wrapper],[role="listbox"]';

/**
 * Select e Popover vivono in un portal fuori dal DialogContent: senza questo guard
 * Radix legge il click sull'opzione come interazione esterna e chiude il dialog.
 * Il nodo cliccato sta in `detail.originalEvent`, non in `event.target` (che è il layer).
 */
const preventDialogDismissForPortals = (event: any) => {
  const originalEvent = event?.detail?.originalEvent;
  const target = (originalEvent?.composedPath?.()[0] ??
    originalEvent?.target ??
    event?.target) as HTMLElement | null;

  if (target?.closest?.(PORTAL_LAYER_SELECTOR)) {
    event.preventDefault();
  }
};

const PREASSIGNED_REASON_NORMAL = "preassigned_enable_wass";
const PREASSIGNED_REASON_READONLY = "preassigned_enable_wass_readonly";
type PreAssignedMode = "normal" | "readonly";

const normalizeReasons = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const reason of value) {
    const normalized = String(reason ?? "").trim();
    if (!normalized) continue;
    out.add(normalized);
  }
  return Array.from(out);
};

const resolvePreAssignedModeFromTask = (task: any): PreAssignedMode | null => {
  const explicit = String(task?.preAssignedMode ?? "").trim().toLowerCase();
  if (explicit === "readonly") return "readonly";
  if (explicit === "normal") return "normal";
  const reasons = normalizeReasons(task?.reasons);
  if (reasons.includes(PREASSIGNED_REASON_READONLY)) return "readonly";
  if (reasons.includes(PREASSIGNED_REASON_NORMAL)) return "normal";
  return null;
};

interface MultiSelectContextType {
  isMultiSelectMode: boolean;
  selectedTasks: Array<{ taskId: string; order: number; container?: string }>;
  toggleMode: () => void;
  toggleTask: (taskId: string, container?: string) => void;
  clearSelection: () => void;
  isTaskSelected: (taskId: string) => boolean;
  getTaskOrder: (taskId: string) => number | undefined;
}

export interface TaskCardProps {
  task: Task;
  index: number;
  /** Data della pagina che ospita la card; evita richieste basate su localStorage non sincronizzato. */
  workDate?: string;
  isInTimeline?: boolean;
  allTasks?: Task[];
  currentContainer?: 'early-out' | 'high' | 'low' | string;
  isDuplicate?: boolean;
  isDragDisabled?: boolean;
  isReadOnly?: boolean;
  multiSelectContext?: MultiSelectContextType | null;
  isIncompatible?: boolean;
  timelineWidthPx?: number;
  timelinePxPerMinute?: number;
  minTimelineTaskWidthPx?: number;
  dragOverlayWidthPx?: number;
  travelTime?: number;
  travelWidthPx?: number;
  waitingGap?: number;
  waitingGapWidthPx?: number;
  isHighlighted?: boolean;
  cleanerId?: number | null;
  draggableId?: string;
  dragWrapper?: "none";
  externalIsDragging?: boolean;
  externalDragHandleProps?: React.HTMLAttributes<HTMLDivElement> &
    React.RefAttributes<HTMLDivElement>;
  /** housekeeping → /api/operations (enable_wass); logistics → enable_wass_route */
  operationsScope?: "housekeeping" | "office" | "logistics";
  /**
   * Solo housekeeping/office: durante il DnD timeline, card compatte a 15 min
   * con solo codice ADAM (come la timeline logistica).
   */
  compactAdamTimelineUi?: boolean;
  /** Solo timeline logistica: nome driver (colonna sinistra). Non usare per HK — lì sarebbe il cleaner. */
  timelineRowStaffDisplayLabel?: string | null;
  /** Dopo mutazione timeline logistica (es. tipologia manuale). */
  onLogisticsTimelineMutated?: () => void;
  /**
   * Timeline housekeeping: se false, le card restano col colore normale
   * anche se il task è in corso o completato.
   */
  showExecutionStatusColors?: boolean;
  /** Livello triade del cleaner della riga, già risolto in timeline. */
  cleanerTriade?: CleanerTriadeLevel | null;
  /** Ruolo del cleaner della riga. La formatrice non ha il bordo giallo della triade. */
  cleanerRole?: string | null;
  /** Logistica: ultimo task aperto o compilato di questo autista. */
  latestExecution?: boolean;
}

function getTaskMapMarkerId(task: Task): string {
  const collaboratorIds = (task as any).collaborator_ids as number[] | null;
  const isCollaborativeTask = collaboratorIds && Array.isArray(collaboratorIds) && collaboratorIds.length > 1;
  const assignedCleaner = (task as any).assignedCleaner as number | null;
  const baseTaskId = String(
    (task as any).task_id ?? (task as any).taskId ?? (task as any).id ?? task.name ?? ""
  );
  return isCollaborativeTask && assignedCleaner != null
    ? `${baseTaskId}:${assignedCleaner}`
    : baseTaskId;
}

interface AssignedTask {
  task_id: number;
  logistic_code: number;
  start_time: string;
  end_time: string;
  travel_time?: number;
}

const LOGISTICS_ADAM_MAX_FONT_PX = 10;
const LOGISTICS_ADAM_MIN_FONT_PX = 8;
const LOGISTICS_ADAM_BASE_SCALE = 0.82;
const LOGISTICS_ADAM_MIN_SCALE = 0.58;
const LOGISTICS_ADAM_HEIGHT_BOOST = 1.12;
const LOGISTICS_ADAM_FIT_SAFETY_PX = 3;

function LogisticsAdamCodeLabel({
  code,
  lightOnColor = false,
}: {
  code: string;
  lightOnColor?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [labelStyle, setLabelStyle] = useState<{ fontSize: number; scaleX: number }>({
    fontSize: LOGISTICS_ADAM_MAX_FONT_PX,
    scaleX: LOGISTICS_ADAM_BASE_SCALE,
  });

  const fitLabel = useCallback(() => {
    const container = containerRef.current;
    const text = textRef.current;
    if (!container || !text) return;

    const available = container.clientWidth;
    if (available <= 0) return;

    const targetWidth = Math.max(available - LOGISTICS_ADAM_FIT_SAFETY_PX, 1);

    const measureAt = (fontSize: number) => {
      text.style.fontSize = `${fontSize}px`;
      text.style.transform = "scale(1)";
      text.style.transformOrigin = "center";
      void text.offsetWidth;
      return text.getBoundingClientRect().width;
    };

    let chosenFont = LOGISTICS_ADAM_MIN_FONT_PX;
    for (
      let fontSize = LOGISTICS_ADAM_MAX_FONT_PX;
      fontSize >= LOGISTICS_ADAM_MIN_FONT_PX;
      fontSize -= 0.5
    ) {
      if (measureAt(fontSize) <= targetWidth) {
        chosenFont = fontSize;
        break;
      }
    }

    const measuredWidth = measureAt(chosenFont);
    const fitScale = targetWidth / Math.max(measuredWidth, 1);
    const chosenScale = Math.max(
      LOGISTICS_ADAM_MIN_SCALE,
      Math.min(LOGISTICS_ADAM_BASE_SCALE, fitScale)
    );

    setLabelStyle((prev) =>
      prev.fontSize === chosenFont && prev.scaleX === chosenScale
        ? prev
        : { fontSize: chosenFont, scaleX: chosenScale }
    );
  }, [code]);

  useLayoutEffect(() => {
    fitLabel();
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => fitLabel());
    observer.observe(container);
    return () => observer.disconnect();
  }, [fitLabel, code]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-y-0 left-[8px] right-[1px] z-30 flex items-center justify-center overflow-hidden isolate"
    >
      <span
        ref={textRef}
        className={cn(
          "inline-block max-w-full whitespace-nowrap text-center font-extrabold leading-none tracking-[-0.04em]",
          lightOnColor
            ? "task-execution-fg"
            : "text-foreground drop-shadow-[0_1px_1px_rgba(255,255,255,0.85)] dark:drop-shadow-[0_1px_1px_rgba(0,0,0,0.85)]"
        )}
        style={{
          fontSize: `${labelStyle.fontSize}px`,
          transform: `scale(${labelStyle.scaleX}, ${labelStyle.scaleX * LOGISTICS_ADAM_HEIGHT_BOOST})`,
          transformOrigin: "center",
          ...(lightOnColor
            ? {
                color: "#ffffff",
                WebkitTextFillColor: "#ffffff",
                mixBlendMode: "normal",
              }
            : null),
        }}
      >
        {code}
      </span>
    </div>
  );
}

/** Sopravvive al rimontaggio della card dopo un blocco, così il dialog resta aperto. */
let openTaskDialogId: string | null = null;

function triadeWeightOf(
  level: CleanerTriadeLevel | null | undefined,
  override: number | null | undefined,
): number | null {
  if (override != null && Number.isInteger(override) && override >= 0) return Math.min(override, 3);
  if (level === undefined) return null;
  return parseCleanerTriade(level)?.weight ?? 1;
}

function triadeLevelLabel(levels: CleanerTriadeLevel[], weight: number): string {
  const match = levels.map((level) => parseCleanerTriade(level)).find((level) => level?.weight === weight);
  return match?.name || `livello ${weight}`;
}

function CustomerNotePreview({
  text,
  className,
  onEdit,
}: {
  text: string;
  className?: string;
  onEdit?: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [canToggle, setCanToggle] = useState(false);

  useLayoutEffect(() => {
    setExpanded(false);
  }, [text]);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || expanded) return;
    setCanToggle(el.scrollHeight > el.clientHeight + 1);
  }, [text, expanded]);

  return (
    <div>
      <div
        ref={bodyRef}
        className={cn(className, text && !expanded && "max-h-20 overflow-hidden")}
        tabIndex={onEdit ? 0 : -1}
        onFocus={(event) => {
          if (!onEdit) event.currentTarget.blur();
        }}
        onClick={(event) => {
          event.stopPropagation();
          onEdit?.();
        }}
      >
        {text || "—"}
      </div>
      {text && (canToggle || expanded) ? (
        <button
          type="button"
          data-viewer-allow=""
          className="mt-0.5 text-xs font-medium text-custom-blue"
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((current) => !current);
          }}
        >
          {expanded ? "Mostra meno" : "Mostra tutto"}
        </button>
      ) : null}
    </div>
  );
}

function triadeMismatchMessage(
  levels: CleanerTriadeLevel[],
  taskWeight: number,
  cleanerWeight: number,
): string {
  return `Livello triade non corrispondente: appartamento ${triadeLevelLabel(levels, taskWeight)}, cleaner ${triadeLevelLabel(levels, cleanerWeight)}.`;
}

function formatDialogRelativeDate(iso: string, referenceYmd: string): { label: string; written: string } | null {
  const match = String(iso ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const written = `${match[3]}/${match[2]}/${match[1]}`;
  const ref = String(referenceYmd ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!ref) return { label: written, written };
  const dateUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const refUtc = Date.UTC(Number(ref[1]), Number(ref[2]) - 1, Number(ref[3]));
  const days = Math.round((refUtc - dateUtc) / 86_400_000);
  if (days === 0) return { label: "oggi", written };
  if (days === 1) return { label: "1 giorno fa", written };
  if (days >= 2 && days <= 6) return { label: `${days} giorni fa`, written };
  if (days === 7) return { label: "1 settimana fa", written };
  return { label: written, written };
}

export default function TaskCard({
  task,
  index,
  workDate,
  isInTimeline = false,
  allTasks = [],
  currentContainer = '',
  isDuplicate = false,
  isDragDisabled = false,
  isReadOnly = false,
  multiSelectContext = null,
  isIncompatible = false,
  timelineWidthPx = 0,
  timelinePxPerMinute = 0,
  minTimelineTaskWidthPx = 0,
  dragOverlayWidthPx,
  travelTime = 0,
  travelWidthPx = 0,
  waitingGap = 0,
  waitingGapWidthPx = 0,
  isHighlighted = false,
  cleanerId = null,
  externalIsDragging = false,
  externalDragHandleProps,
  operationsScope = "housekeeping",
  compactAdamTimelineUi = false,
  timelineRowStaffDisplayLabel = null,
  onLogisticsTimelineMutated,
  showExecutionStatusColors,
  cleanerTriade,
  cleanerRole = null,
  latestExecution = false,
}: TaskCardProps) {
  const effectiveWorkDate = workDate || getSelectedWorkDateForScope(operationsScope);
  console.log('🔧 TaskCard render - isReadOnly:', isReadOnly, 'for task:', task.name);
  const triadeEnabled = useTriadeEnabled();
  const noteOperativeOn =
    usePassaggioConsegneEnabled() &&
    (typeof window === "undefined" || !window.location.pathname.includes("/alg-test"));
  const noteOperativeReadOnly = isLogisticaRole(getStoredUserRole());
  const noteDoc = useQuery<NoteOperativeDoc>({
    queryKey: ["/api/handover", "peek", effectiveWorkDate],
    enabled: noteOperativeOn && Boolean(effectiveWorkDate),
    staleTime: 15_000,
    queryFn: async () => {
      const response = await fetch(`/api/handover?date=${encodeURIComponent(effectiveWorkDate)}&peek=1`);
      if (!response.ok) throw new Error("note operative");
      return response.json();
    },
  });
  const showTriadeWarning = triadeEnabled && isInTimeline && operationsScope !== "logistics";
  const dayTaskTriade = useDayTriade(effectiveWorkDate, showTriadeWarning);
  const dayCleanerTriade = useDayCleanerTriade(effectiveWorkDate, showTriadeWarning);
  const taskDialogTaskKey = String((task as any).task_id ?? task.id ?? "");
  const taskDialogId = `${isInTimeline ? "timeline" : "container"}:${currentContainer}:${cleanerId ?? ""}:${taskDialogTaskKey}`;
  const looseTaskDialogId = `task:${taskDialogTaskKey}`;
  const [isModalOpen, setIsModalOpen] = useState(
    () => openTaskDialogId === taskDialogId || openTaskDialogId === looseTaskDialogId
  );
  useEffect(() => {
    if (isModalOpen) {
      openTaskDialogId = taskDialogId;
      return;
    }
    if (openTaskDialogId === taskDialogId || openTaskDialogId === looseTaskDialogId) {
      openTaskDialogId = null;
    }
  }, [isModalOpen, taskDialogId, looseTaskDialogId]);
  const [housekeepingNowMs, setHousekeepingNowMs] = useState(() => Date.now());
  const [showDissolveDialog, setShowDissolveDialog] = useState(false);
  const [isCollaborationDetailsOpen, setIsCollaborationDetailsOpen] = useState(false);
  const [isDissolvingCollaboration, setIsDissolvingCollaboration] = useState(false);
  
  const [clickTimer, setClickTimer] = useState<NodeJS.Timeout | null>(null);

  const displayInputClass =
  "h-9 border-transparent bg-transparent shadow-none focus-visible:ring-0 px-0 pointer-events-none select-none";

  const copyableInputClass =
    "h-9 border-transparent bg-transparent shadow-none focus-visible:ring-0 px-0 pointer-events-auto cursor-pointer select-none";

const displayClickableInputClass =
  "h-9 border-transparent bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none focus:border-transparent px-0";

const manualValueClass =
  "text-yellow-500 dark:text-yellow-400 no-underline hover:no-underline";

const valueFieldClass = (editable: boolean, manual: boolean) =>
  cn(
    editable
      ? cn(displayClickableInputClass, "cursor-pointer hover:bg-muted/50")
      : displayInputClass,
    manual && manualValueClass
  );

  const isOfficeScope = (() => {
    if (operationsScope === "office") return true;
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("scope") === "office";
  })();

  // Carica le operazioni da API (DB)
  const { data: operationsData } = useQuery<{
    active_operations: { id: number; name: string; enable_wass?: boolean; enable_wass_readonly?: boolean }[];
  }>({
    queryKey: ["/api/operations", operationsScope, isOfficeScope ? "office" : "default"],
    queryFn: async () => {
      const q =
        operationsScope === "logistics"
          ? "?for=logistics"
          : isOfficeScope
            ? "?scope=office"
            : "";
      const response = await fetch(`/api/operations${q}`);
      if (!response.ok) throw new Error("Failed to fetch operations");
      return response.json();
    },
    staleTime: 60000,
  });

  const officeOperationNames: Record<number, string> = {
    15: "PULIZIA UFFICI/ALTRO",
    38: "PULIZIA UFFICI/ALTRO STRAORDINARIA",
  };
  const defaultOperationNames: Record<number, string> = {
    1: "FERMATA",
    2: "PARTENZA",
    3: "PULIZIA STRAORDINARIA",
    4: "RIPASSO",
  };

  const selectableOperations = (operationsData?.active_operations || []).filter(
    (op) => isOfficeScope || op.enable_wass !== false
  );

  const operationNames: Record<number, string> = operationsData?.active_operations?.reduce(
    (acc, op) => ({ ...acc, [op.id]: op.name }),
    isOfficeScope ? ({ ...officeOperationNames } as Record<number, string>) : defaultOperationNames
  ) || (isOfficeScope
    ? { ...officeOperationNames }
    : defaultOperationNames);

  const normalizeOperationName = (name: string | null | undefined) =>
    (name || "").toLowerCase().trim();

  const CORE_WASS_OPERATION_IDS = new Set([1, 2, 3, 4, 37]);
  const CORE_WASS_OPERATION_NAMES = new Set([
    "fermata",
    "partenza",
    "pulizia straordinaria",
    "ripasso",
    "continuazione ps",
  ]);

  const getOperationNameFromTask = (taskObj: any) => {
    const opId = taskObj?.operation_id;
    if (opId == null) return "";
    return operationNames[opId] || "";
  };

  const isOfficeOtherOperation = (taskObj: any) =>
    normalizeOperationName(getOperationNameFromTask(taskObj)) === "pulizia uffici/altro";

  const isOfficeStraordinariaOperation = (taskObj: any) =>
    ["pulizia uffici straordinaria", "pulizia uffici/altro straordinaria"].includes(
      normalizeOperationName(getOperationNameFromTask(taskObj))
    );

  const isRipassoOperation = (taskObj: any) => {
    const opId = Number(taskObj?.operation_id);
    if (opId === 4) return true;
    const n = normalizeOperationName(getOperationNameFromTask(taskObj));
    return n.includes("ripasso");
  };

  const getInterventionLabel = (taskObj: any): string => {
    const explicitName = String(
      taskObj?.operation_name ??
      taskObj?.operationName ??
      taskObj?.operation_label ??
      ""
    ).trim();
    if (explicitName) return explicitName;

    const fromOperationMap = String(getOperationNameFromTask(taskObj) || "").trim();
    if (fromOperationMap) return fromOperationMap;

    const opId = Number(taskObj?.operation_id);
    if (Number.isFinite(opId)) return `Intervento ${opId}`;

    return "Intervento extra";
  };

  const getExternalInterventionBadgeLabel = (
    taskObj: any,
    isStraordinariaTask: boolean,
    isPremiumTask: boolean
  ): string | null => {
    if (isStraordinariaTask || isPremiumTask) return null;

    const normalizedName = normalizeOperationName(
      String(
        taskObj?.operation_name ??
        taskObj?.operationName ??
        taskObj?.operation_label ??
        getOperationNameFromTask(taskObj) ??
        ""
      )
    );
    const opId = Number(taskObj?.operation_id);
    const hasExternalOperationId = Number.isFinite(opId) && !CORE_WASS_OPERATION_IDS.has(opId);
    const hasExternalOperationName =
      normalizedName.length > 0 && !CORE_WASS_OPERATION_NAMES.has(normalizedName);

    if (!hasExternalOperationId && !hasExternalOperationName) return null;

    return getInterventionLabel(taskObj).toUpperCase();
  };

  const [isMapFiltered, setIsMapFiltered] = useState(false);
  const comparisonSelection = useComparisonSelection();
  
  // Estrai locked e locked_reason dal task per dependency stabili
  const taskLocked = (task as any).locked ?? false;
  const taskLockedReason = (task as any).locked_reason ?? '';
  const isFinished = Boolean((task as any).is_finished ?? (task as any).isFinished);
  const preAssignedMode = resolvePreAssignedModeFromTask(task);
  const isPreAssigned = preAssignedMode === "readonly" || preAssignedMode === "normal";
  const isPreAssignedReadonly = preAssignedMode === "readonly";
  const isTaskReadOnly = isReadOnly || isPreAssignedReadonly || isFinished;
  // Check-in, check-out, pax-in, tipologia intervento e durata pulizia sono dati
  // housekeeping: dalla logistica si possono solo leggere.
  const isHousekeepingFieldsReadOnly = isTaskReadOnly || operationsScope === "logistics";
  
  // Stato per blocco task (card cliccata). Il dialog usa dialogIsLocked, perché
  // con le frecce displayTask cambia mentre `task` resta quello originale.
  const [isLocked, setIsLocked] = useState(taskLocked);
  const [lockedReason, setLockedReason] = useState(taskLockedReason);
  const [dialogIsLocked, setDialogIsLocked] = useState(taskLocked);
  const [dialogLockedReason, setDialogLockedReason] = useState(taskLockedReason);
  const [dialogLockTaskKey, setDialogLockTaskKey] = useState("");
  const [isEditingReason, setIsEditingReason] = useState(false);

  // Sincronizza isLocked quando il task della card cambia (es. dopo ricaricamento containers)
  useEffect(() => {
    setIsLocked(taskLocked);
    setLockedReason(taskLockedReason);
  }, [taskLocked, taskLockedReason, task.id]);

  // Usa il context multi-select dalla prop (solo per container, non timeline)
  const isMultiSelectMode = multiSelectContext?.isMultiSelectMode ?? false;
  const isSelected = multiSelectContext?.isTaskSelected(String(task.id)) ?? false; // Pass String ID
  const selectionOrder = multiSelectContext?.getTaskOrder(String(task.id)); // Pass String ID

  // Sincronizza con il filtro mappa per evidenziazione
  useEffect(() => {
    const markerId = getTaskMapMarkerId(task);
    if (comparisonSelection) {
      setIsMapFiltered(comparisonSelection.taskId === markerId);
      return;
    }
    const checkMapFilter = setInterval(() => {
      const currentFilteredTaskId = (window as any).mapFilteredTaskId;
      const shouldBeFiltered = currentFilteredTaskId === markerId;
      setIsMapFiltered((current) => (current === shouldBeFiltered ? current : shouldBeFiltered));
    }, 100);

    return () => clearInterval(checkMapFilter);
  }, [task, comparisonSelection, comparisonSelection?.taskId]);

  // Gestisce il click sulla card: se multi-select toggle selezione, altrimenti apri modale
  const handleCardClick = (e: React.MouseEvent) => {
    e.stopPropagation();

    // Selezione multipla: nei container oppure in timeline, mai insieme.
    if (isMultiSelectMode && multiSelectContext) {
      multiSelectContext.toggleTask(
        String(task.id),
        isInTimeline ? String(cleanerId ?? "") : currentContainer,
      );
      return;
    }

    // Gestione doppio click per mostrare task sulla mappa
    if (clickTimer) {
      // Doppio click rilevato
      clearTimeout(clickTimer);
      setClickTimer(null);

      // Toggle filtro mappa per questa task (attiva/disattiva animazione)
      // Per task collaborativi usa ID composto "taskId:cleanerId" per identificare il marker specifico
      const markerId = getTaskMapMarkerId(task);
      if (comparisonSelection) {
        comparisonSelection.toggleTask(markerId);
        return;
      }

      const currentFilteredTaskId = (window as any).mapFilteredTaskId;
      if (currentFilteredTaskId === markerId) {
        // Spegni animazione
        (window as any).mapFilteredTaskId = null;
      } else {
        // Accendi animazione
        (window as any).mapFilteredTaskId = markerId;
        openTimelineMapPanel();
      }
    } else {
      // Primo click: avvia timer
      const timer = setTimeout(() => {
        // Singolo click: apri modale
        setIsModalOpen(true);
        setClickTimer(null);
      }, 250);

      setClickTimer(timer);
    }
  };

  const [currentTaskId, setCurrentTaskId] = useState(getTaskNavigationKey(task, index));
  const [assignmentTimes, setAssignmentTimes] = useState<{ start_time?: string; end_time?: string; travel_time?: number }>({});
  const [logisticsDriverBadge, setLogisticsDriverBadge] = useState<string | null>(null);
  const [resolvedLogisticsDriverTaskKey, setResolvedLogisticsDriverTaskKey] = useState<string>("");
  const [logisticsHousekeepingCleanerLabel, setLogisticsHousekeepingCleanerLabel] = useState<string | null>(null);
  const [logisticsHousekeepingCleanerId, setLogisticsHousekeepingCleanerId] = useState<number | null>(null);
  const [logisticsHousekeepingSequence, setLogisticsHousekeepingSequence] = useState<number | null>(null);
  const [logisticsHousekeepingStartTime, setLogisticsHousekeepingStartTime] = useState<string | null>(null);
  const [logisticsHousekeepingEndTime, setLogisticsHousekeepingEndTime] = useState<string | null>(null);
  const [logisticsHousekeepingTravelTime, setLogisticsHousekeepingTravelTime] = useState<number | null>(null);
  const [logisticsTimelineSequence, setLogisticsTimelineSequence] = useState<number | null>(null);
  const [logisticsTimelineStartTime, setLogisticsTimelineStartTime] = useState<string | null>(null);
  const [logisticsTimelineEndTime, setLogisticsTimelineEndTime] = useState<string | null>(null);
  const [logisticsTimelineTravelTime, setLogisticsTimelineTravelTime] = useState<number | null>(null);
  const [logisticsHousekeepingNotes, setLogisticsHousekeepingNotes] = useState<string | null>(null);
  const [customerNotesByTaskKey, setCustomerNotesByTaskKey] = useState<Record<string, string>>({});
  const [logisticsStructureBeds, setLogisticsStructureBeds] = useState<{
    single_beds: number | null;
    double_beds: number | null;
    single_sofabeds: number | null;
    double_sofabeds: number | null;
  } | null>(null);
  const [logisticsStructureAlertKeys, setLogisticsStructureAlertKeys] = useState<number | null>(null);
  const [resolvedHousekeepingTaskKey, setResolvedHousekeepingTaskKey] = useState<string>("");
  /** Evita reset API ad ogni re-render se la chiave task è la stessa (displayTask spesso nuovo per riferimento). */
  const lastLogisticsDriverFetchTaskKeyRef = useRef<string>("");
  const lastHousekeepingDetailsFetchTaskKeyRef = useRef<string>("");
  const lastCollaboratorsTaskIdRef = useRef<number | null>(null);
  const displayTaskRef = useRef<any>(task);
  const dialogTaskKeyRef = useRef("");
  const dialogIsLockedRef = useRef(taskLocked);
  const dialogLockedReasonRef = useRef(taskLockedReason);
  const initializedEditFieldsTaskKeyRef = useRef<string>("");
  const taskDetailsInnerRef = useRef<HTMLDivElement>(null);
  const [taskDetailsFit, setTaskDetailsFit] = useState({
    scale: 1,
    width: undefined as number | undefined,
    height: undefined as number | undefined,
    designWidth: undefined as number | undefined,
  });
  const isLogisticsTimelineDetails = operationsScope === "logistics" && isInTimeline;
  /** Timeline logistica (sempre) o HK in DnD: card 15' + solo codice ADAM */
  const showCompactAdamTimelineUi =
    isInTimeline &&
    (operationsScope === "logistics" || compactAdamTimelineUi);
  const isHousekeepingDetails = operationsScope === "housekeeping";
  const isHousekeepingTimelineDetails = operationsScope === "housekeeping" && isInTimeline;
  const isLogisticsDetails = operationsScope === "logistics";
  // Dialog completo in tutte le pagine non-office (timeline + containers).
  const isTimelineDetailsDialog = !isOfficeScope;
  const { toast } = useToast();
  const copyDialogValue = async (raw: string) => {
    if (!isCopyableTaskValue(raw)) return;
    const copied = await copyTextToClipboard(raw);
    if (copied) showCopiedNotice();
    else toast({ title: "Copia non riuscita", variant: "destructive" });
  };
  const noteQueryClient = useQueryClient();
  const [noteMenu, setNoteMenu] = useState<{ x: number; y: number } | null>(null);
  const [noteMenuBusy, setNoteMenuBusy] = useState(false);

  const isLockReadOnly = (lockTask: any) =>
    isReadOnly ||
    resolvePreAssignedModeFromTask(lockTask) === "readonly" ||
    Boolean(lockTask.is_finished ?? lockTask.isFinished);

  /** Salva il blocco di un task: usata dal tasto blocca e dal tasto destro → Task doppi. Lancia un errore se non riesce. */
  const saveTaskLock = async (lockTask: any, locked: boolean, reason: string) => {
    const response = await fetch("/api/lock-task", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withMutationScope({
        task_id: lockTask.task_id || lockTask.id,
        logistic_code: lockTask.name ?? lockTask.logistic_code,
        locked,
        locked_reason: reason,
        date: effectiveWorkDate,
      }, operationsScope)),
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({} as { message?: string }));
      throw new Error(errData.message || "Impossibile modificare lo stato del blocco");
    }
  };

  // Handler per toggle blocco task (opera sulla task attualmente mostrata nel dialog)
  const handleToggleLock = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const lockTask = displayTaskRef.current ?? task;
    if (isLockReadOnly(lockTask)) return;

    const newLocked = !dialogIsLockedRef.current;
    const newReason = newLocked ? dialogLockedReasonRef.current : "";

    try {
      await saveTaskLock(lockTask, newLocked, newReason);

      setDialogIsLocked(newLocked);
      setDialogLockTaskKey(dialogTaskKeyRef.current || getTaskKey(lockTask));
      dialogIsLockedRef.current = newLocked;
      if (!newLocked) {
        setDialogLockedReason("");
        dialogLockedReasonRef.current = "";
        setIsEditingReason(false);
      }
      if (getTaskKey(lockTask) === getTaskKey(task)) {
        setIsLocked(newLocked);
        if (!newLocked) {
          setLockedReason("");
        }
      }
      toast({
        title: newLocked ? "Task bloccata" : "Task sbloccata",
        description: newLocked
          ? "La task non può essere assegnata o trascinata"
          : "La task è ora disponibile",
      });
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error) {
      console.error("Errore nel blocco task:", error);
      toast({
        title: "Errore",
        description: error instanceof Error ? error.message : "Impossibile modificare lo stato del blocco",
        variant: "destructive",
      });
    }
  };

  const handleSaveLockedReason = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const lockTask = displayTaskRef.current ?? task;
    const lockTaskReadOnly =
      isReadOnly ||
      resolvePreAssignedModeFromTask(lockTask) === "readonly" ||
      Boolean((lockTask as any).is_finished ?? (lockTask as any).isFinished);
    if (lockTaskReadOnly) return;

    const selectedWorkDate = effectiveWorkDate;
    const taskId = (lockTask as any).task_id || lockTask.id;

    try {
      const response = await fetch("/api/lock-task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          task_id: taskId,
          logistic_code: lockTask.name ?? (lockTask as any).logistic_code,
          locked: dialogIsLockedRef.current,
          locked_reason: dialogLockedReasonRef.current,
          date: selectedWorkDate,
        }, operationsScope)),
      });

      if (response.ok) {
        setIsEditingReason(false);
        toast({
          title: "Motivo salvato",
          description: "Il motivo del blocco è stato aggiornato",
        });
      }
    } catch (error) {
      console.error("Errore nel salvataggio motivo:", error);
    }
  };

  // Handler per aggiungere collaboratori a task esistente in timeline
  const handleCollaboratorSelection = async (selectedCleanerIds: number[]) => {
    if (selectedCleanerIds.length === 0) return;
    
    const workDate = effectiveWorkDate;
    const taskId = (task as any).task_id || task.id;
    
    setIsCollaboratorLoading(true);
    
    try {
      // Aggiungi collaboratori a task esistente in timeline
      for (const cleanerId of selectedCleanerIds) {
        const response = await fetch(`/api/tasks/${taskId}/collaborators/add`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: workDate,
            cleanerId: cleanerId,
          }),
        });
        
        const data = await response.json();
        
        if (response.status === 409) {
          toast({
            title: "Collisione oraria",
            description: data.message || "Il collaboratore ha già task che si sovrappongono",
            variant: "destructive",
          });
          continue;
        }
        
        if (!response.ok) {
          throw new Error(data.error || "Errore nell'aggiunta collaboratore");
        }
      }
      
      toast({
        title: "Collaboratori aggiunti",
        description: `${selectedCleanerIds.length} cleaner(s) aggiunti alla task`,
      });
      
      setIsCleanerSelectorOpen(false);
      
      // IMPORTANTE: Prima ricarica i selected_cleaners (per includere auto-convocati)
      if ((window as any).loadSelectedCleaners) {
        await (window as any).loadSelectedCleaners();
      }
      
      // Poi ricarica timeline e containers
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
      
    } catch (error: any) {
      console.error('Errore nella gestione collaboratori:', error);
      toast({
        title: "Errore",
        description: error.message || "Impossibile completare l'operazione",
        variant: "destructive",
      });
    } finally {
      setIsCollaboratorLoading(false);
    }
  };

  // Apri il dialog per aggiungere collaboratori (solo timeline)
  const openAddCollaboratorDialog = () => {
    setIsCleanerSelectorOpen(true);
  };

  // Stati per editing - ora un set di campi invece di uno solo
  const [editingFields, setEditingFields] = useState<Set<'duration' | 'checkout' | 'checkin' | 'paxin' | 'operation'>>(new Set());
  const [editedCheckoutDate, setEditedCheckoutDate] = useState("");
  const [editedCheckoutTime, setEditedCheckoutTime] = useState("");
  const [editedCheckinDate, setEditedCheckinDate] = useState("");
  const [editedCheckinTime, setEditedCheckinTime] = useState("");
  const [editedDuration, setEditedDuration] = useState("");
  const [editedPaxIn, setEditedPaxIn] = useState("");
  const [editedOperationId, setEditedOperationId] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Stato per il dialog Modifica Pax-In (stesso stile di Alias/Start Time in Dettagli Cleaner)
  const [paxInDialogOpen, setPaxInDialogOpen] = useState(false);
  const [editingPaxInInDialog, setEditingPaxInInDialog] = useState("");
  const [isSavingPaxIn, setIsSavingPaxIn] = useState(false);
  const [customerNoteDialogOpen, setCustomerNoteDialogOpen] = useState(false);
  const [logisticsKindPickerOpen, setLogisticsKindPickerOpen] = useState(false);
  const [isSavingLogisticsKind, setIsSavingLogisticsKind] = useState(false);
  const [logisticsKindOverridesByTaskId, setLogisticsKindOverridesByTaskId] = useState<
    Record<
      string,
      {
        kind: LogisticsTaskKind | null;
        source: "manual";
      }
    >
  >({});
  const [editingCustomerNoteInDialog, setEditingCustomerNoteInDialog] = useState("");
  const [isSavingCustomerNote, setIsSavingCustomerNote] = useState(false);

  // Dialog Check-out (data + orario)
  const [checkoutDialogOpen, setCheckoutDialogOpen] = useState(false);
  const [checkoutDatePickerOpen, setCheckoutDatePickerOpen] = useState(false);
  const [editingCheckoutDateInDialog, setEditingCheckoutDateInDialog] = useState("");
  const [editingCheckoutTimeInDialog, setEditingCheckoutTimeInDialog] = useState("");
  const [isSavingCheckout, setIsSavingCheckout] = useState(false);

  // Dialog Check-in (data + orario)
  const [checkinDialogOpen, setCheckinDialogOpen] = useState(false);
  const [checkinDatePickerOpen, setCheckinDatePickerOpen] = useState(false);
  const [editingCheckinDateInDialog, setEditingCheckinDateInDialog] = useState("");
  const [editingCheckinTimeInDialog, setEditingCheckinTimeInDialog] = useState("");
  const [isSavingCheckin, setIsSavingCheckin] = useState(false);

  const [durationDialogOpen, setDurationDialogOpen] = useState(false);
  const [editingDurationHours, setEditingDurationHours] = useState("");
  const [editingDurationMinutes, setEditingDurationMinutes] = useState("");
  const [isSavingDuration, setIsSavingDuration] = useState(false);
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [editingScheduleStart, setEditingScheduleStart] = useState("");
  const [editingScheduleEnd, setEditingScheduleEnd] = useState("");
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);

  // Dialog Tipologia intervento
  const [operationDialogOpen, setOperationDialogOpen] = useState(false);
  const [editingOperationIdInDialog, setEditingOperationIdInDialog] = useState("");
  const [isSavingOperation, setIsSavingOperation] = useState(false);
  
  // Stato per il dialog di selezione collaboratori
  const [isCleanerSelectorOpen, setIsCleanerSelectorOpen] = useState(false);
  const [isCollaboratorLoading, setIsCollaboratorLoading] = useState(false);
  
  // Stato per i collaboratori caricati
  const [taskCollaborators, setTaskCollaborators] = useState<any[]>([]);
  const [isLoadingCollabs, setIsLoadingCollabs] = useState(false);
  // Durata nominale del task vs lavoro distribuito fra i collaboratori
  const [collaborationTotals, setCollaborationTotals] = useState<{
    baseCleaningTime: number;
    assignedTotalMinutes: number;
    hasManualSplit: boolean;
  } | null>(null);
  const [collaboratorsVersion, setCollaboratorsVersion] = useState(0);

  // Dialog per sbilanciare la quota di un singolo collaboratore
  const [shareDialogCleaner, setShareDialogCleaner] = useState<any | null>(null);
  const [editingShareHours, setEditingShareHours] = useState("");
  const [editingShareMinutes, setEditingShareMinutes] = useState("");
  const [isSavingShare, setIsSavingShare] = useState(false);

  const taskWithPendingEdits = task;

  // Determina le task navigabili in base al contesto
  const getNavigableTasks = (): Task[] => {
    if (isInTimeline) {
      const taskAssignedCleaner = (task as any).assignedCleaner;
      const allHaveAssigned = allTasks.every(t => (t as any).assignedCleaner != null);
      return allHaveAssigned
        ? allTasks.filter(t => (t as any).assignedCleaner === taskAssignedCleaner)
        : allTasks; // fallback, le tasks che arrivano da TimelineView sono già del cleaner corrente
    } else {
      return allTasks.filter(t => t.priority === task.priority);
    }
  };

  // CRITICAL: Memoizza navigableTasks per evitare ricalcoli che causano mismatch
  const navigableTasks = React.useMemo(() => {
    const tasks = allTasks.filter(t => {
      const sameCleaner = (t as any).assignedCleaner === (task as any).assignedCleaner;
      // NON escludere task senza assignedCleaner: basta che sia lo stesso cleaner della corrente
      return sameCleaner;
    });
    // Mappa con una chiave consistente e univoca anche in presenza di task_id duplicati
    return tasks.map((t, idx) => ({
      ...t,
      __key: getTaskNavigationKey(t, idx),
      __taskKey: getTaskKey(t),
    }));
  }, [allTasks, task]);

  // Trova l'indice effettivo della task nel cleaner
  const showTaskTriade = triadeEnabled && operationsScope !== "logistics";
  const cardTriade = useTaskTriade(task, showTaskTriade);
  const { currentIndex, effectiveCurrentId, currentTaskInNavigable, displayTask, canGoPrev, canGoNext } = React.useMemo(() => {
    const normalizedCurrentId = currentTaskId ? String(currentTaskId) : null;
    const normalizedTaskId = getTaskNavigationKey(task, index);
    const normalizedPlainTaskId = getTaskKey(task);
    const currentPlainTaskId = normalizedCurrentId?.split("::")[0] || "";

    let currIdx = navigableTasks.findIndex((t) => (t as any).__key === (normalizedCurrentId || normalizedTaskId));

    if (currIdx === -1 && currentPlainTaskId) {
      currIdx = navigableTasks.findIndex((t) => (t as any).__taskKey === currentPlainTaskId);
    }
    if (currIdx === -1) {
      currIdx = navigableTasks.findIndex((t) => (t as any).__key === normalizedTaskId);
    }
    if (currIdx === -1) {
      currIdx = navigableTasks.findIndex((t) => (t as any).__taskKey === normalizedPlainTaskId);
    }

    // Se ancora non trovato, usa 0 come fallback
    const safeIdx = currIdx >= 0 ? currIdx : 0;
    const effId = currIdx >= 0 ? (navigableTasks[currIdx] as any).__key : normalizedTaskId;
    const curr = navigableTasks[safeIdx];
    const disp = curr || task;

    const prev = safeIdx > 0;
    const next = safeIdx < navigableTasks.length - 1;

    return {
      currentIndex: safeIdx,
      effectiveCurrentId: effId,
      currentTaskInNavigable: curr,
      displayTask: disp,
      canGoPrev: prev,
      canGoNext: next
    };
  }, [navigableTasks, currentTaskId, task, index]);
  const noteCode = String((task as any).logistic_code ?? (task as any).name ?? "").trim();
  const dialogNoteCode = String((displayTask as any).logistic_code ?? (displayTask as any).name ?? noteCode).trim();
  const noteHits = React.useMemo(() => noteOperativeHits(noteDoc.data, noteCode), [noteDoc.data, noteCode]);
  const hasSuspendedNotes = noteHits.some((hit) => hit.categoryId === 0);
  const hasOperativeNotes = noteHits.some((hit) => hit.categoryId !== 0);
  const noteCardMarker =
    hasOperativeNotes && hasSuspendedNotes
      ? "both"
      : hasSuspendedNotes
        ? "suspended"
        : hasOperativeNotes
          ? "operative"
          : null;
  const noteMarkerTitle =
    noteCardMarker === "suspended"
      ? "Apri le note sospese"
      : noteCardMarker === "both"
        ? "Apri le note operative e sospese"
        : "Apri le note operative";
  const dialogNoteHits = React.useMemo(
    () => noteOperativeHits(noteDoc.data, dialogNoteCode),
    [noteDoc.data, dialogNoteCode],
  );
  const noteQuickCategories = React.useMemo<NoteQuickCategory[]>(() => {
    return (noteDoc.data?.categories ?? []).flatMap((category) => {
      const id = Number(category.id);
      if (!Number.isInteger(id) || id <= 0) return [];
      const choice = (category.fields ?? []).find((field) => field.kind === "choice");
      return [{
        id,
        name: category.name,
        dayOnly: category.dayOnly === true,
        options: (choice?.options ?? []).map((option) => ({ id: option.id, label: option.label })),
      }];
    });
  }, [noteDoc.data]);
  /** Blocca il task cliccato come farebbe il tasto blocca. Ritorna il motivo se non è stato possibile. */
  const lockDuplicateTask = async (): Promise<string | null> => {
    if (isLocked) return null;
    if (isLockReadOnly(task)) return "il task è in sola lettura";
    try {
      await saveTaskLock(task, true, "Task doppi");
      setIsLocked(true);
      setLockedReason("Task doppi");
      return null;
    } catch (error) {
      console.error("Errore nel blocco task doppio:", error);
      return error instanceof Error ? error.message : "errore nel blocco";
    }
  };
  const pickNoteCategory = async (categoryId: number, optionId: number | null) => {
    if (!effectiveWorkDate || !noteCode || noteMenuBusy) return;
    const categoryName = noteQuickCategories.find((category) => category.id === categoryId)?.name ?? "";
    if (!/dopp|duplic/i.test(categoryName)) {
      await insertNoteOperative(categoryId, optionId);
      return;
    }
    // Due operazioni indipendenti: se una fallisce, l'altra resta valida.
    setNoteMenuBusy(true);
    const lockError = await lockDuplicateTask();
    await insertNoteOperative(categoryId, optionId);
    if (lockError) {
      toast({ title: `${noteCode} non bloccato`, description: lockError, variant: "destructive" });
    } else if ((window as any).reloadAllTasks) {
      await (window as any).reloadAllTasks();
    }
  };
  const insertNoteOperative = async (categoryId: number, optionId: number | null) => {
    setNoteMenuBusy(true);
    try {
      const response = await fetch("/api/handover/quick-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-wass-username": getStoredUser()?.username ?? "" },
        body: JSON.stringify({
          date: effectiveWorkDate,
          categoryId,
          optionId,
          code: noteCode,
          street: String((task as any).address ?? "").trim() || null,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "Impossibile aggiungere il task");
      window.dispatchEvent(new CustomEvent("wass-cancelled-task-locks", {
        detail: {
          date: effectiveWorkDate,
          lockedTaskIds: Array.isArray(body?.lockedTaskIds) ? body.lockedTaskIds : [],
          releasedTaskIds: Array.isArray(body?.releasedTaskIds) ? body.releasedTaskIds : [],
          lockedReasons: body?.lockedReasons && typeof body.lockedReasons === "object" ? body.lockedReasons : {},
        },
      }));
      window.dispatchEvent(new CustomEvent("wass-handover-changed", {
        detail: {
          date: effectiveWorkDate,
          categoryId,
          entryId: typeof body?.entryId === "number" ? body.entryId : undefined,
          customerName: typeof body?.customerName === "string" ? body.customerName : "",
          values: body?.values && typeof body.values === "object" ? body.values : {},
        },
      }));
      await noteQueryClient.invalidateQueries({ queryKey: ["/api/handover", "peek", effectiveWorkDate] });
      setNoteMenu(null);
      toast({ title: "Note operative", description: `${noteCode} aggiunto` });
    } catch (error) {
      toast({
        title: "Note operative",
        description: error instanceof Error ? error.message : "Impossibile aggiungere il task",
        variant: "destructive",
      });
    } finally {
      setNoteMenuBusy(false);
    }
  };
  const dialogTriade = useTaskTriade(displayTask, showTaskTriade);
  const taskTriadeId = Number((task as any).task_id ?? (task as any).id);
  const taskTriadeWeight = triadeWeightOf(
    cardTriade === undefined ? undefined : cardTriade.triade,
    Number.isFinite(taskTriadeId) ? dayTaskTriade.overrides[taskTriadeId] ?? null : null,
  );
  const cleanerTriadeWeight = cleanerTriade === undefined
    ? null
    : triadeWeightOf(
        cleanerTriade,
        cleanerId != null ? dayCleanerTriade.overrides[Number(cleanerId)] ?? null : null,
      );
  const triadeLevelsReady = cardTriade !== undefined && dayTaskTriade.ready && dayCleanerTriade.ready;
  const formatoreCleaner = cleanerRole === "Formatore";
  const triadeMismatch =
    showTriadeWarning &&
    !formatoreCleaner &&
    triadeLevelsReady &&
    taskTriadeWeight != null &&
    cleanerTriadeWeight != null &&
    taskTriadeWeight > cleanerTriadeWeight;
  const triadeBorderIgnored = useTriadeMismatchIgnored(effectiveWorkDate);
  const triadeMismatchText = triadeMismatch
    ? triadeMismatchMessage(dayTaskTriade.levels, taskTriadeWeight, cleanerTriadeWeight)
    : null;

  const dialogTaskKey = getTaskKey(displayTask) || getTaskKey(task);
  const dialogTaskIdRaw =
    (displayTask as any).task_id ??
    (displayTask as any).id ??
    (task as any).task_id ??
    (task as any).id;
  const dialogTaskId = Number(dialogTaskIdRaw);
  const dialogLogisticCodeRaw =
    (displayTask as any).logistic_code ??
    (displayTask as any).name ??
    (task as any).logistic_code ??
    (task as any).name ??
    "";
  const dialogStructureIdRaw =
    (displayTask as any).structure_id ??
    (displayTask as any).structureId ??
    (task as any).structure_id ??
    (task as any).structureId ??
    "";
  const dialogLastWorkedCleanerId = (() => {
    if (operationsScope === "logistics") {
      const logisticsCleanerId = Number(logisticsHousekeepingCleanerId);
      return Number.isFinite(logisticsCleanerId) && logisticsCleanerId > 0 ? logisticsCleanerId : null;
    }
    const fromProp = Number(cleanerId);
    if (Number.isFinite(fromProp) && fromProp > 0) return fromProp;
    const fromTask = Number(
      (displayTask as any).cleaner_id ??
        (displayTask as any).cleanerId ??
        (task as any).cleaner_id ??
        (task as any).cleanerId,
    );
    return Number.isFinite(fromTask) && fromTask > 0 ? fromTask : null;
  })();
  const lastInterventionQuery = useQuery<{ lastIntervention: string | null; lastWorkedDate: string | null }>({
    queryKey: [
      "/api/structure-last-intervention",
      String(dialogLogisticCodeRaw ?? ""),
      String(dialogStructureIdRaw ?? ""),
      Number.isFinite(dialogTaskId) ? dialogTaskId : "",
      effectiveWorkDate,
      dialogLastWorkedCleanerId ?? "",
    ],
    enabled:
      isModalOpen &&
      Boolean(String(dialogLogisticCodeRaw ?? "").trim() || String(dialogStructureIdRaw ?? "").trim()),
    staleTime: 60_000,
    queryFn: async () => {
      const params = new URLSearchParams();
      const logisticCode = String(dialogLogisticCodeRaw ?? "").trim();
      const structureId = String(dialogStructureIdRaw ?? "").trim();
      if (logisticCode) params.set("logisticCode", logisticCode);
      if (structureId) params.set("structureId", structureId);
      if (Number.isFinite(dialogTaskId) && dialogTaskId > 0) params.set("excludeTaskId", String(dialogTaskId));
      if (effectiveWorkDate) params.set("beforeDate", effectiveWorkDate);
      if (dialogLastWorkedCleanerId != null) params.set("cleanerId", String(dialogLastWorkedCleanerId));
      const response = await fetch(`/api/structure-last-intervention?${params.toString()}`);
      if (!response.ok) throw new Error("ultimo intervento");
      return response.json();
    },
  });
  const lastInterventionDisplay = (() => {
    if (lastInterventionQuery.isLoading) return { label: "…", written: "" };
    return formatDialogRelativeDate(String(lastInterventionQuery.data?.lastIntervention ?? ""), effectiveWorkDate) ?? {
      label: "—",
      written: "",
    };
  })();
  // Avviso "15 giorni o più dall'ultimo intervento": solo container housekeeping, mai in timeline.
  const staleAlertOn = operationsScope === "housekeeping" && !isInTimeline;
  const dayLastInterventions = useDayLastInterventions(effectiveWorkDate, staleAlertOn);
  const isStaleCard = staleAlertOn && isStaleIntervention(dayLastInterventions?.[noteCode], effectiveWorkDate);
  const staleCardOpened = useStaleInterventionOpened(
    effectiveWorkDate,
    String((task as any).task_id ?? (task as any).id ?? ""),
  );
  const isStaleDialogTask =
    staleAlertOn && isStaleIntervention(lastInterventionQuery.data?.lastIntervention, effectiveWorkDate);
  useEffect(() => {
    // Vale anche per i task raggiunti con le frecce dentro il dialog.
    if (isModalOpen && isStaleDialogTask) markStaleInterventionOpened(effectiveWorkDate, String(dialogTaskIdRaw ?? ""));
  }, [isModalOpen, isStaleDialogTask, effectiveWorkDate, dialogTaskIdRaw]);
  const lastWorkedDisplay = (() => {
    if (dialogLastWorkedCleanerId == null) return { label: "—", written: "" };
    if (lastInterventionQuery.isLoading) return { label: "…", written: "" };
    return formatDialogRelativeDate(String(lastInterventionQuery.data?.lastWorkedDate ?? ""), effectiveWorkDate) ?? {
      label: "—",
      written: "",
    };
  })();

  const displayTaskLocked = isTaskLocked(displayTask);
  const displayTaskLockedReason = String(
    (displayTask as any).locked_reason ?? (displayTask as any).lockedReason ?? ""
  );
  const displayTaskReadOnly =
    isReadOnly ||
    resolvePreAssignedModeFromTask(displayTask) === "readonly" ||
    Boolean((displayTask as any).is_finished ?? (displayTask as any).isFinished);
  const displayPreAssignedReadonly = resolvePreAssignedModeFromTask(displayTask) === "readonly";
  // I pre-assegnati readonly restano chiusi sugli altri campi. Check-in e check-out
  // si possono comunque scrivere: restano orari interni WASS e non vanno su ADAM.
  const canEditCheckinCheckout =
    operationsScope !== "logistics" &&
    !isReadOnly &&
    !Boolean((displayTask as any).is_finished ?? (displayTask as any).isFinished);
  // Eccezione: un task readonly con durata 0 si può comunque valorizzare.
  // Resta chiuso se la giornata è bloccata o la task è già finita.
  const canEditZeroDurationOnReadonly =
    operationsScope !== "logistics" &&
    getStoredCleaningMinutes(displayTask) <= 0 &&
    !isReadOnly &&
    resolvePreAssignedModeFromTask(displayTask) === "readonly" &&
    !Boolean((displayTask as any).is_finished ?? (displayTask as any).isFinished);
  const canEditDuration =
    operationsScope !== "logistics" && (!displayTaskReadOnly || canEditZeroDurationOnReadonly);
  const canEditSchedule =
    operationsScope !== "logistics" &&
    isInTimeline &&
    !isReadOnly &&
    !Boolean((displayTask as any).is_finished ?? (displayTask as any).isFinished);
  const scheduleFloor = React.useMemo(() => {
    if (!isInTimeline) return { minStartMinutes: null, minEndMinutes: null };
    const taskId = String((displayTask as any).task_id ?? (displayTask as any).id ?? "");
    const index = allTasks.findIndex((candidate) =>
      String((candidate as any).task_id ?? (candidate as any).id ?? "") === taskId
    );
    const previous = index > 0 ? allTasks[index - 1] : null;
    const cleaning = Number((displayTask as any).cleaning_time ?? (displayTask as any).cleaningTime);
    const start = scheduleClockToMinutes((displayTask as any).start_time ?? (displayTask as any).startTime);
    const end = scheduleClockToMinutes((displayTask as any).end_time ?? (displayTask as any).endTime);
    const span = start != null && end != null && end > start ? end - start : 0;
    const travel = Number((displayTask as any).travel_time ?? (displayTask as any).travelTime ?? 0);
    return taskScheduleFloor({
      checkoutMinutes: scheduleClockToMinutes(
        (displayTask as any).checkout_time ?? (displayTask as any).checkoutTime
      ),
      previousEndMinutes: previous
        ? scheduleClockToMinutes((previous as any).end_time ?? (previous as any).endTime)
        : null,
      travelMinutes: Number.isFinite(travel) ? travel : 0,
      durationMinutes: Number.isFinite(cleaning) && cleaning > 0 ? cleaning : span > 0 ? span : 1,
    });
  }, [allTasks, displayTask, isInTimeline]);
  const shownDialogLocked =
    dialogLockTaskKey === dialogTaskKey ? dialogIsLocked : displayTaskLocked;
  const shownDialogLockedReason =
    dialogLockTaskKey === dialogTaskKey ? dialogLockedReason : displayTaskLockedReason;

  displayTaskRef.current = displayTask;
  dialogTaskKeyRef.current = dialogTaskKey;
  dialogIsLockedRef.current = shownDialogLocked;
  dialogLockedReasonRef.current = shownDialogLockedReason;

  useEffect(() => {
    if (!isModalOpen) {
      setDialogLockTaskKey("");
      setIsEditingReason(false);
    }
  }, [isModalOpen]);

  // Carica i dettagli della collaborazione per la task attualmente mostrata nel dialog.
  useEffect(() => {
    let cancelled = false;

    const fetchCollaborators = async () => {
      if (!isModalOpen) {
        if (!cancelled) {
          lastCollaboratorsTaskIdRef.current = null;
          setTaskCollaborators([]);
          setIsLoadingCollabs(false);
        }
        return;
      }

      if (!Number.isFinite(dialogTaskId)) {
        if (!cancelled) {
          lastCollaboratorsTaskIdRef.current = null;
          setTaskCollaborators([]);
          setIsLoadingCollabs(false);
        }
        return;
      }

      if (!cancelled) {
        const taskChanged = lastCollaboratorsTaskIdRef.current !== dialogTaskId;
        lastCollaboratorsTaskIdRef.current = dialogTaskId;
        setIsLoadingCollabs(true);
        if (taskChanged) {
          setTaskCollaborators([]);
        }
      }

      try {
        const workDate = effectiveWorkDate;
        const response = await fetch(`/api/tasks/${dialogTaskId}/collaborators?date=${workDate}`);
        const data = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (data.success) {
          setTaskCollaborators(Array.isArray(data.collaborators) ? data.collaborators : []);
          setCollaborationTotals({
            baseCleaningTime: Number(data.baseCleaningTime) || 0,
            assignedTotalMinutes: Number(data.assignedTotalMinutes) || 0,
            hasManualSplit: data.hasManualSplit === true,
          });
        } else {
          setTaskCollaborators([]);
          setCollaborationTotals(null);
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Errore caricamento collaboratori:", error);
          setTaskCollaborators([]);
          setCollaborationTotals(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingCollabs(false);
        }
      }
    };

    void fetchCollaborators();
    return () => {
      cancelled = true;
    };
  }, [isModalOpen, dialogTaskId, effectiveWorkDate, collaboratorsVersion]);

  console.log('🔍 Stato navigazione:', {
    currentTaskId,
    effectiveCurrentId,
    navigableTasksCount: navigableTasks.length,
    currentIndex: currentIndex,
    canGoPrev: canGoPrev,
    canGoNext: canGoNext
  });

  const handlePrevTask = () => {
    if (canGoPrev && currentIndex > 0) {
      const prevTask = navigableTasks[currentIndex - 1];
      setCurrentTaskId((prevTask as any).__key);
    }
  };

  const handleNextTask = () => {
    if (canGoNext && currentIndex < navigableTasks.length - 1) {
      const nextTask = navigableTasks[currentIndex + 1];
      setCurrentTaskId((nextTask as any).__key);
    }
  };

  // Reset editingFields quando il modal si chiude o quando diventa readonly
  useEffect(() => {
    if (!isModalOpen || isTaskReadOnly) {
      setEditingFields(new Set());
    }
  }, [isModalOpen, isTaskReadOnly]);

  // All'apertura del modal, allinea la task corrente a quella cliccata.
  // Non riallineare quando `task` si aggiorna (es. cambio tipologia): altrimenti
  // frecce e dialog restano bloccati sulla card originale.
  const wasModalOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isModalOpen && !wasModalOpenRef.current;
    wasModalOpenRef.current = isModalOpen;
    if (justOpened) {
      setCurrentTaskId(getTaskNavigationKey(task, index));
    }
  }, [isModalOpen, task, index]);

  // Helper per toggleare un campo in editing
  const toggleEditingField = (field: 'duration' | 'checkout' | 'checkin' | 'paxin' | 'operation') => {
    setEditingFields(prev => {
      const newSet = new Set(prev);
      if (newSet.has(field)) {
        newSet.delete(field);
      } else {
        newSet.add(field);
      }
      return newSet;
    });
  };

  // Inizializza i campi quando il modale si apre o quando displayTask cambia
  // MA NON se l'utente sta già modificando campi o se è readonly
  useEffect(() => {
    if (isModalOpen && editingFields.size === 0 && !isTaskReadOnly) {
      const shouldInit =
        initializedEditFieldsTaskKeyRef.current !== dialogTaskKey ||
        initializedEditFieldsTaskKeyRef.current === "";
      if (!shouldInit) {
        return;
      }
      initializedEditFieldsTaskKeyRef.current = dialogTaskKey;
      console.log('🔓 Modale aperto per task:', {
        taskId: task.id,
        allTasksCount: allTasks?.length || 0,
        allTasksIds: allTasks?.map(t => getTaskKey(t)) || [],
        isInTimeline,
        currentContainer
      });

      // Inizializza campi editabili con i valori attuali della task visualizzata (normalizzati)
      setEditedCheckoutDate(normalizeDate((displayTask as any).checkout_date));
      setEditedCheckoutTime(normalizeTime((displayTask as any).checkout_time));
      setEditedCheckinDate(normalizeDate((displayTask as any).checkin_date));
      setEditedCheckinTime(normalizeTime((displayTask as any).checkin_time));

      // Converti duration da "1.30" a "90" minuti
      const duration = displayTask.duration || "0.0";
      const [hours, mins] = duration.split('.').map(Number);
      const totalMinutes = (hours || 0) * 60 + (mins || 0);
      setEditedDuration(totalMinutes.toString());

      // Inizializza pax-in
      setEditedPaxIn(String((displayTask as any).pax_in || 0));

      // Inizializza operation_id
      setEditedOperationId(String((displayTask as any).operation_id || ""));
    }
  }, [isModalOpen, dialogTaskKey, editingFields.size, isTaskReadOnly]);

  useEffect(() => {
    if (!isModalOpen) {
      initializedEditFieldsTaskKeyRef.current = "";
    }
  }, [isModalOpen]);

  // DEBUG: verifica se displayTask è corretto
  useEffect(() => {
    const effectiveTaskKey = String(effectiveCurrentId || "").split("::")[0] || "";
    if (getTaskKey(displayTask) !== effectiveTaskKey) {
      console.warn('⚠️ MISMATCH: displayTask.id !== effectiveCurrentId', {
        displayTaskId: getTaskKey(displayTask),
        effectiveCurrentId: effectiveCurrentId,
        displayTaskName: (displayTask as any).logistic_code || displayTask.name,
        allTasksIds: allTasks.map(t => getTaskKey(t))
      });
    }
  }, [displayTask, effectiveCurrentId, allTasks]);

  // DEBUG: Log per verificare i flag della task durante navigazione
  useEffect(() => {
    if (isModalOpen) {
      console.log(`Task ${(displayTask as any).logistic_code || displayTask.name}:`, {
        premium: displayTask.premium,
        straordinaria: displayTask.straordinaria,
        currentTaskId: effectiveCurrentId
      });
    }
  }, [effectiveCurrentId, isModalOpen, displayTask]);

  // Evita autofocus automatico quando si apre il dialog dettagli.
  useEffect(() => {
    if (!isModalOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      const active = document.activeElement as HTMLElement | null;
      active?.blur();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isModalOpen]);

  // Dialog dettagli: niente scroll — rimpicciolisce l'intero contenuto per stare nella viewport.
  useLayoutEffect(() => {
    if (!isModalOpen) {
      setTaskDetailsFit({
        scale: 1,
        width: undefined,
        height: undefined,
        designWidth: undefined,
      });
      return;
    }

    let cancelled = false;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      measure();
    });
    let observedEl: HTMLElement | null = null;

    const viewportSize = () => {
      const vv = window.visualViewport;
      return {
        width: vv?.width ?? window.innerWidth,
        height: vv?.height ?? window.innerHeight,
      };
    };

    let measuring = false;

    const measure = () => {
      if (cancelled || measuring) return;
      const inner = taskDetailsInnerRef.current;
      if (!inner) return;
      if (observedEl !== inner) {
        if (observedEl) ro.unobserve(observedEl);
        ro.observe(inner);
        observedEl = inner;
      }

      measuring = true;
      const prevZoom = inner.style.zoom;
      inner.style.zoom = "1";
      const contentH = Math.max(inner.scrollHeight, inner.offsetHeight, 1);
      inner.style.zoom = prevZoom;
      measuring = false;

      const { width: viewportW, height: viewportH } = viewportSize();
      const margin = 32;
      const availW = Math.max(1, viewportW - margin);
      const availH = Math.max(1, viewportH - margin);
      const designWidth = isTimelineDetailsDialog
        ? Math.min(viewportW * 0.96, 1280)
        : Math.min(viewportW * 0.96, 576);
      const scale = Math.min(1, availW / designWidth, availH / contentH);
      setTaskDetailsFit((prev) => {
        const width = Math.min(availW, Math.floor(designWidth * scale));
        const height = Math.min(availH, Math.floor(contentH * scale));
        const nextScale = Math.round(scale * 1000) / 1000;
        if (
          prev.scale === nextScale &&
          prev.width === width &&
          prev.height === height &&
          prev.designWidth === designWidth
        ) {
          return prev;
        }
        return { scale: nextScale, width, height, designWidth };
      });
    };

    const waitForInner = () => {
      if (cancelled) return;
      if (!taskDetailsInnerRef.current) {
        rafId = window.requestAnimationFrame(waitForInner);
        return;
      }
      measure();
    };

    waitForInner();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [
    isModalOpen,
    isTimelineDetailsDialog,
    dialogTaskKey,
    logisticsHousekeepingNotes,
    customerNotesByTaskKey,
    taskCollaborators,
  ]);

  // Normalizza confirmed_operation da boolean/number/string a boolean sicuro
  const rawConfirmed = (task as any).confirmed_operation;
  const originalConfirmed = 
    typeof rawConfirmed === "boolean"
      ? rawConfirmed
      : typeof rawConfirmed === "number"
        ? rawConfirmed !== 0
        : typeof rawConfirmed === "string"
          ? ["true", "1", "yes"].includes(rawConfirmed.toLowerCase().trim())
          : false;
  
  const isConfirmedOperation = originalConfirmed;

  // Determina il tipo della CARD dai flag dell'oggetto *task* (non quelli della navigazione nel modale)

  const HOUSEKEEPING_STRIPE_CLASS: Record<HousekeepingTypeTier, string> = {
    straordinaria: "bg-red-500",
    premium: "bg-yellow-500",
    standard: "bg-green-500",
    altro: "bg-gray-400",
  };

  const HOUSEKEEPING_BADGE_CLASS: Record<HousekeepingTypeTier, string> = {
    straordinaria: "bg-red-500/20 text-red-700 dark:text-red-300 border-red-500",
    premium:
      "bg-yellow-500/30 text-yellow-800 dark:bg-yellow-500/40 dark:text-yellow-200 border-yellow-600 dark:border-yellow-400",
    standard:
      "bg-green-500/30 text-green-800 dark:bg-green-500/40 dark:text-green-200 border-green-600 dark:border-green-400",
    altro: "bg-gray-500/20 text-gray-700 dark:text-gray-300 border-gray-500 dark:border-gray-400",
  };

  const HOUSEKEEPING_CORNER_BADGE_CLASS: Record<HousekeepingTypeTier, string> = {
    straordinaria: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300 border-red-500",
    premium:
      "bg-yellow-100 text-yellow-800 dark:bg-yellow-950 dark:text-yellow-200 border-yellow-600 dark:border-yellow-400",
    standard:
      "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200 border-green-600 dark:border-green-400",
    altro: "bg-gray-100 text-gray-700 dark:bg-gray-900 dark:text-gray-300 border-gray-400 dark:border-gray-500",
  };

  const cardHousekeepingTier = getHousekeepingTypeTier(task, operationNames);

  // Il modale invece usa displayTask (vedi più sotto)

  const getTaskTypeStyle = (isStraord: boolean, isPrem: boolean) => {
    if (isStraord) {
      return { label: "STRAORDINARIA" };
    }
    if (isPrem) {
      return { label: "PREMIUM" };
    }
    return { label: "STANDARD" };
  };

  const cardTaskAny = task as any;
  const cardTaskIdKey = String(cardTaskAny.task_id ?? cardTaskAny.id ?? "");
  const cardLogisticsKindOverride = logisticsKindOverridesByTaskId[cardTaskIdKey];
  const cardLogisticsTaskKind =
    operationsScope === "logistics"
      ? resolveLogisticsTaskKind({
          logisticsTaskKind: cardLogisticsKindOverride
            ? cardLogisticsKindOverride.kind
            : cardTaskAny.logistics_task_kind,
          logisticsTaskKindSource: cardLogisticsKindOverride
            ? cardLogisticsKindOverride.source
            : cardTaskAny.logistics_task_kind_source,
          cleanerId: cardTaskAny.cleaner_id ?? null,
          cleanerSequence: cardTaskAny.cleaner_sequence ?? null,
          premium: task.premium,
          paxIn: cardTaskAny.pax_in,
        })
      : null;

  const categoryStripeClass = isFinished
    ? "bg-gray-300 dark:bg-gray-500"
    : operationsScope === "logistics"
      ? logisticsKindStripeClass(cardLogisticsTaskKind)
      : HOUSEKEEPING_STRIPE_CLASS[cardHousekeepingTier];

  const cardLogisticsSequenceRaw =
    operationsScope === "logistics"
      ? cardTaskAny.sequence ??
        cardTaskAny.logistics_sequence ??
        cardTaskAny.logisticsSequence
      : null;
  const cardLogisticsSequenceNum = Number(cardLogisticsSequenceRaw);
  const cardLogisticsSequence =
    operationsScope === "logistics" &&
    Number.isFinite(cardLogisticsSequenceNum) &&
    cardLogisticsSequenceNum > 0
      ? cardLogisticsSequenceNum
      : operationsScope === "logistics" && isInTimeline
        ? index + 1
        : null;
  const cardLogisticsSequenceLabel =
    cardLogisticsSequence != null ? String(cardLogisticsSequence) : null;

  const logisticsExecutionStatus: LogisticsTaskExecutionStatus | null =
    operationsScope === "logistics"
      ? ((cardTaskAny.logistics_execution_status as
          | LogisticsTaskExecutionStatus
          | undefined) ??
        resolveLogisticsTaskExecutionStatus({
          lg_real_start: cardTaskAny.lg_real_start ?? cardTaskAny.lgRealStart,
          lg_real_end: cardTaskAny.lg_real_end ?? cardTaskAny.lgRealEnd,
          lg_paused: cardTaskAny.lg_paused ?? cardTaskAny.lgPaused,
        }))
      : null;
  const logisticsExecutionSurfaceClass =
    operationsScope === "logistics" && isInTimeline
      ? logisticsExecutionStatusSurfaceClass(logisticsExecutionStatus, "strong")
      : undefined;

  const housekeepingExecutionStatus: HousekeepingTaskExecutionStatus | null =
    operationsScope !== "logistics"
      ? ((cardTaskAny.housekeeping_execution_status as
          | HousekeepingTaskExecutionStatus
          | undefined) ??
        resolveHousekeepingTaskExecutionStatus({
          startwork: cardTaskAny.startwork ?? cardTaskAny.startWork,
          cleaned: cardTaskAny.cleaned,
        }))
      : null;
  const housekeepingCleaningMinutes = resolveHousekeepingCleaningMinutes(cardTaskAny);
  const executionColorsEnabled =
    showExecutionStatusColors ??
    (typeof window !== "undefined" && "showHkExecutionStatusColors" in window
      ? Boolean((window as any).showHkExecutionStatusColors)
      : true);
  const housekeepingWorkProgress = resolveHousekeepingWorkProgress({
    status: housekeepingExecutionStatus,
    startworkAt: cardTaskAny.startwork_at ?? cardTaskAny.startworkAt,
    cleaningMinutes: housekeepingCleaningMinutes,
    nowMs: housekeepingNowMs,
  });
  // Il dialog naviga con le frecce su displayTask: la barra deve seguire quella, non la card cliccata.
  const dialogTaskAny = displayTask as any;
  const dialogHousekeepingExecutionStatus: HousekeepingTaskExecutionStatus | null =
    operationsScope !== "logistics"
      ? ((dialogTaskAny.housekeeping_execution_status as
          | HousekeepingTaskExecutionStatus
          | undefined) ??
        resolveHousekeepingTaskExecutionStatus({
          startwork: dialogTaskAny.startwork ?? dialogTaskAny.startWork,
          cleaned: dialogTaskAny.cleaned,
        }))
      : null;
  const dialogHousekeepingCleaningMinutes =
    resolveHousekeepingCleaningMinutes(dialogTaskAny);
  const dialogHousekeepingWorkProgress = resolveHousekeepingWorkProgress({
    status: dialogHousekeepingExecutionStatus,
    startworkAt: dialogTaskAny.startwork_at ?? dialogTaskAny.startworkAt,
    cleaningMinutes: dialogHousekeepingCleaningMinutes,
    nowMs: housekeepingNowMs,
  });
  const housekeepingExecutionSurfaceClassName = (() => {
    if (!executionColorsEnabled) return undefined;
    if (operationsScope === "logistics" || !isInTimeline) return undefined;
    if (housekeepingExecutionStatus === "completed") {
      return housekeepingExecutionStatusSurfaceClass("completed", "strong");
    }
    if (housekeepingExecutionStatus !== "in_progress") return undefined;
    if (housekeepingWorkProgress?.overdue) {
      return HOUSEKEEPING_TIME_ELAPSED_SURFACE_CLASS;
    }
    if (housekeepingWorkProgress) {
      return HOUSEKEEPING_PROGRESS_SURFACE_CLASS;
    }
    return housekeepingExecutionStatusSurfaceClass("in_progress", "strong");
  })();

  // Nei container: sfondo pagina per contrasto con la colonna; in timeline resta custom-blue-light.
  // Logistica in timeline: colori da stato Adam (lg_real_*), senza opacity che riduce leggibilità.
  // Housekeeping in timeline: colori da startwork / cleaned ADAM.
  // Task finished / locked (blocco manuale): grigio. I pre-assegnati ADAM readonly NON sono locked:
  // restano sulla superficie normale e si distinguono dal lucchetto arancione.
  const isLockedTask = isLocked && !isPreAssignedReadonly;
  const cardSurfaceClass = logisticsExecutionSurfaceClass
    ? logisticsExecutionSurfaceClass
    : housekeepingExecutionSurfaceClassName
      ? housekeepingExecutionSurfaceClassName
      : isFinished
        ? "bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 opacity-70"
        : isLockedTask
          ? "bg-gray-300 dark:bg-gray-700 border-gray-500 dark:border-gray-500 opacity-80 text-muted-foreground"
          : !isInTimeline
            ? "bg-background border-border shadow-sm"
            : "bg-custom-blue-light border-border/60";

  useEffect(() => {
    const cardNeedsTick =
      housekeepingExecutionStatus === "in_progress" &&
      housekeepingCleaningMinutes > 0 &&
      isInTimeline;
    const dialogNeedsTick =
      isModalOpen &&
      dialogHousekeepingExecutionStatus === "in_progress" &&
      dialogHousekeepingCleaningMinutes > 0;
    const shouldTick =
      operationsScope !== "logistics" && (cardNeedsTick || dialogNeedsTick);
    if (!shouldTick) return;
    setHousekeepingNowMs(Date.now());
    const id = window.setInterval(() => setHousekeepingNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [
    operationsScope,
    housekeepingExecutionStatus,
    housekeepingCleaningMinutes,
    dialogHousekeepingExecutionStatus,
    dialogHousekeepingCleaningMinutes,
    isInTimeline,
    isModalOpen,
  ]);

  const displayAssignmentStart =
    (displayTask as any).start_time ?? (displayTask as any).startTime;
  const displayAssignmentEnd =
    (displayTask as any).end_time ?? (displayTask as any).endTime;
  const displayAssignmentTravel =
    (displayTask as any).travel_time ?? (displayTask as any).travelTime;

  useEffect(() => {
    setAssignmentTimes((prev) => {
      if (
        prev.start_time === displayAssignmentStart &&
        prev.end_time === displayAssignmentEnd &&
        prev.travel_time === displayAssignmentTravel
      ) {
        return prev;
      }
      return {
        start_time: displayAssignmentStart,
        end_time: displayAssignmentEnd,
        travel_time: displayAssignmentTravel,
      };
    });
  }, [dialogTaskKey, displayAssignmentStart, displayAssignmentEnd, displayAssignmentTravel]);

  useEffect(() => {
    let cancelled = false;

    const loadLogisticsDriverBadge = async () => {
      if (!isTimelineDetailsDialog || !isModalOpen) {
        if (!cancelled) {
          lastLogisticsDriverFetchTaskKeyRef.current = "";
          setResolvedLogisticsDriverTaskKey("");
          setLogisticsDriverBadge(null);
          setLogisticsTimelineSequence(null);
          setLogisticsTimelineStartTime(null);
          setLogisticsTimelineEndTime(null);
          setLogisticsTimelineTravelTime(null);
          setLogisticsHousekeepingNotes(null);
          setLogisticsStructureBeds(null);
          setLogisticsStructureAlertKeys(null);
        }
        return;
      }

      const detailsTaskKey = dialogTaskKey;
      if (!Number.isFinite(dialogTaskId)) {
        if (!cancelled) {
          lastLogisticsDriverFetchTaskKeyRef.current = detailsTaskKey;
          setResolvedLogisticsDriverTaskKey(detailsTaskKey);
          setLogisticsDriverBadge(null);
          setLogisticsTimelineSequence(null);
          setLogisticsTimelineStartTime(null);
          setLogisticsTimelineEndTime(null);
          setLogisticsTimelineTravelTime(null);
          setLogisticsHousekeepingNotes(null);
          setLogisticsStructureBeds(null);
          setLogisticsStructureAlertKeys(null);
        }
        return;
      }

      const dateStr = effectiveWorkDate;

      try {
        if (!cancelled) {
          const taskKeyChanged = lastLogisticsDriverFetchTaskKeyRef.current !== detailsTaskKey;
          lastLogisticsDriverFetchTaskKeyRef.current = detailsTaskKey;
          if (taskKeyChanged) {
            setLogisticsDriverBadge(null);
            setLogisticsTimelineSequence(null);
            setLogisticsTimelineStartTime(null);
            setLogisticsTimelineEndTime(null);
            setLogisticsTimelineTravelTime(null);
            setLogisticsHousekeepingNotes(null);
            setLogisticsStructureBeds(null);
            setLogisticsStructureAlertKeys(null);
          }
        }

        const res = await fetch(
          `/api/logistics-task-driver-details?date=${encodeURIComponent(dateStr)}&taskId=${encodeURIComponent(String(dialogTaskId))}&driverId=${encodeURIComponent(String(cleanerId ?? ""))}&structureId=${encodeURIComponent(String(dialogStructureIdRaw))}`,
          { cache: "no-store" }
        );
        if (cancelled) return;

        const json = res.ok ? await res.json().catch(() => ({})) : {};
        const badge = String(json?.driverBadge ?? "").trim();
        const logisticsSeqNum = Number(json?.sequence);
        const logisticsStartText = String(json?.startTime ?? "").trim();
        const logisticsEndText = String(json?.endTime ?? "").trim();
        const logisticsTravelNum = Number(json?.travelTime);
        const housekeepingNotesText = String(json?.housekeepingNotes ?? "").trim();
        const bedsRaw = json?.structureBeds;
        const alertKeysRaw = Number(json?.structureAlertKeys);
        setResolvedLogisticsDriverTaskKey(detailsTaskKey);
        setLogisticsDriverBadge(badge || null);
        setLogisticsTimelineSequence(Number.isFinite(logisticsSeqNum) ? logisticsSeqNum : null);
        setLogisticsTimelineStartTime(logisticsStartText || null);
        setLogisticsTimelineEndTime(logisticsEndText || null);
        setLogisticsTimelineTravelTime(Number.isFinite(logisticsTravelNum) ? logisticsTravelNum : null);
        setLogisticsHousekeepingNotes(housekeepingNotesText || null);
        setLogisticsStructureBeds(
          bedsRaw && typeof bedsRaw === "object"
            ? {
                single_beds: Number.isFinite(Number(bedsRaw.single_beds)) ? Number(bedsRaw.single_beds) : null,
                double_beds: Number.isFinite(Number(bedsRaw.double_beds)) ? Number(bedsRaw.double_beds) : null,
                single_sofabeds: Number.isFinite(Number(bedsRaw.single_sofabeds)) ? Number(bedsRaw.single_sofabeds) : null,
                double_sofabeds: Number.isFinite(Number(bedsRaw.double_sofabeds)) ? Number(bedsRaw.double_sofabeds) : null,
              }
            : null
        );
        setLogisticsStructureAlertKeys(Number.isFinite(alertKeysRaw) ? alertKeysRaw : null);
      } catch {
        if (!cancelled) {
          setResolvedLogisticsDriverTaskKey(detailsTaskKey);
          setLogisticsDriverBadge(null);
          setLogisticsTimelineSequence(null);
          setLogisticsTimelineStartTime(null);
          setLogisticsTimelineEndTime(null);
          setLogisticsTimelineTravelTime(null);
          setLogisticsHousekeepingNotes(null);
          setLogisticsStructureBeds(null);
          setLogisticsStructureAlertKeys(null);
        }
      }
    };

    void loadLogisticsDriverBadge();
    return () => {
      cancelled = true;
    };
  }, [isTimelineDetailsDialog, isModalOpen, cleanerId, dialogTaskId, dialogTaskKey, dialogStructureIdRaw, effectiveWorkDate]);

  useEffect(() => {
    let cancelled = false;

    const loadHousekeepingCleanerLabel = async () => {
      if (!isTimelineDetailsDialog || !isModalOpen) {
        if (!cancelled) {
          lastHousekeepingDetailsFetchTaskKeyRef.current = "";
          setResolvedHousekeepingTaskKey("");
          setLogisticsHousekeepingCleanerLabel(null);
          setLogisticsHousekeepingCleanerId(null);
          setLogisticsHousekeepingSequence(null);
          setLogisticsHousekeepingStartTime(null);
          setLogisticsHousekeepingEndTime(null);
          setLogisticsHousekeepingTravelTime(null);
        }
        return;
      }

      const detailsTaskKey = dialogTaskKey;
      const hasTaskId = String(dialogTaskIdRaw ?? "").trim().length > 0;
      const hasLogisticCode = String(dialogLogisticCodeRaw ?? "").trim().length > 0;

      if (!hasTaskId && !hasLogisticCode) {
        if (!cancelled) {
          lastHousekeepingDetailsFetchTaskKeyRef.current = detailsTaskKey;
          setResolvedHousekeepingTaskKey(detailsTaskKey);
          setLogisticsHousekeepingCleanerLabel(null);
          setLogisticsHousekeepingCleanerId(null);
          setLogisticsHousekeepingSequence(null);
          setLogisticsHousekeepingStartTime(null);
          setLogisticsHousekeepingEndTime(null);
          setLogisticsHousekeepingTravelTime(null);
        }
        return;
      }

      const dateStr = effectiveWorkDate;

      if (!cancelled) {
        const taskKeyChanged = lastHousekeepingDetailsFetchTaskKeyRef.current !== detailsTaskKey;
        lastHousekeepingDetailsFetchTaskKeyRef.current = detailsTaskKey;
        if (taskKeyChanged) {
          setLogisticsHousekeepingCleanerLabel(null);
          setLogisticsHousekeepingCleanerId(null);
          setLogisticsHousekeepingSequence(null);
          setLogisticsHousekeepingStartTime(null);
          setLogisticsHousekeepingEndTime(null);
          setLogisticsHousekeepingTravelTime(null);
        }
      }

      try {
        const res = await fetch(
          `/api/logistics-task-housekeeping-cleaner?date=${encodeURIComponent(dateStr)}&taskId=${encodeURIComponent(String(dialogTaskIdRaw ?? ""))}&logisticCode=${encodeURIComponent(String(dialogLogisticCodeRaw ?? ""))}`,
          { cache: "no-store" }
        );
        const json = res.ok ? await res.json().catch(() => ({})) : {};
        if (cancelled) return;

        const label = String(json?.cleanerLabel ?? "").trim();
        setResolvedHousekeepingTaskKey(detailsTaskKey);
        setLogisticsHousekeepingCleanerLabel(label || null);
        const rawCleanerId = json?.cleanerId;
        const cleanerIdNum =
          rawCleanerId === null || rawCleanerId === undefined || rawCleanerId === ""
            ? NaN
            : Number(rawCleanerId);
        setLogisticsHousekeepingCleanerId(Number.isFinite(cleanerIdNum) ? cleanerIdNum : null);
        const rawSeq = json?.sequence;
        const sequenceNum =
          rawSeq === null || rawSeq === undefined || rawSeq === "" ? NaN : Number(rawSeq);
        setLogisticsHousekeepingSequence(Number.isFinite(sequenceNum) ? sequenceNum : null);
        const startTimeText = String(json?.startTime ?? "").trim();
        const endTimeText = String(json?.endTime ?? "").trim();
        const rawTravel = json?.travelTime;
        const travelNum = rawTravel === null || rawTravel === undefined || rawTravel === "" ? NaN : Number(rawTravel);
        setLogisticsHousekeepingStartTime(startTimeText || null);
        setLogisticsHousekeepingEndTime(endTimeText || null);
        setLogisticsHousekeepingTravelTime(Number.isFinite(travelNum) ? travelNum : null);
      } catch {
        if (!cancelled) {
          setResolvedHousekeepingTaskKey(detailsTaskKey);
          setLogisticsHousekeepingCleanerLabel(null);
          setLogisticsHousekeepingCleanerId(null);
          setLogisticsHousekeepingSequence(null);
          setLogisticsHousekeepingStartTime(null);
          setLogisticsHousekeepingEndTime(null);
          setLogisticsHousekeepingTravelTime(null);
        }
      }
    };

    void loadHousekeepingCleanerLabel();
    return () => {
      cancelled = true;
    };
  }, [isTimelineDetailsDialog, isModalOpen, dialogTaskKey, dialogTaskIdRaw, dialogLogisticCodeRaw, effectiveWorkDate]);

  // Supporto navigazione con frecce da tastiera
  useEffect(() => {
    if (!isModalOpen) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && canGoPrev) {
        handlePrevTask();
      }
      if (e.key === "ArrowRight" && canGoNext) {
        handleNextTask();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isModalOpen, canGoPrev, canGoNext, currentIndex, navigableTasks]);

  const handleSaveChanges = async () => {
    try {
      setIsSaving(true);

      // Validazione: checkout - se hai ora, devi avere anche data
      if (editingFields.has('checkout')) {
        const hasCheckoutDate = !!editedCheckoutDate;
        const hasCheckoutTime = !!editedCheckoutTime;
        // Non puoi avere ora senza data, ma puoi avere data senza ora
        if (hasCheckoutTime && !hasCheckoutDate) {
          toast({
            title: "Errore di validazione",
            description: "Check-out: se inserisci l'orario, devi inserire anche la data",
            variant: "destructive",
          });
          setIsSaving(false);
          return;
        }
      }

      // Validazione: checkin - se hai ora, devi avere anche data
      if (editingFields.has('checkin')) {
        const hasCheckinDate = !!editedCheckinDate;
        const hasCheckinTime = !!editedCheckinTime;
        // Non puoi avere ora senza data, ma puoi avere data senza ora
        if (hasCheckinTime && !hasCheckinDate) {
          toast({
            title: "Errore di validazione",
            description: "Check-in: se inserisci l'orario, devi inserire anche la data",
            variant: "destructive",
          });
          setIsSaving(false);
          return;
        }
      }

      // Validazione: il check-in non può essere precedente al check-out (solo se entrambi sono riempiti)
      if (editedCheckoutDate && editedCheckoutTime && editedCheckinDate && editedCheckinTime) {
        const checkoutDateTime = new Date(`${editedCheckoutDate}T${editedCheckoutTime}:00`);
        const checkinDateTime = new Date(`${editedCheckinDate}T${editedCheckinTime}:00`);

        if (checkinDateTime < checkoutDateTime) {
          toast({
            title: "Errore di validazione",
            description: "Il check-in non può essere precedente al check-out",
            variant: "destructive",
          });
          setIsSaving(false);
          return;
        }
      }

      // Validazione: durata pulizia deve essere > 0
      if (editingFields.has('duration') && parseInt(editedDuration) <= 0) {
        toast({
          title: "Errore di validazione",
          description: "La durata della pulizia deve essere maggiore di 0 minuti",
          variant: "destructive",
        });
        setIsSaving(false);
        return;
      }

      // Validazione: pax-in deve essere >= 0
      if (editingFields.has('paxin') && parseInt(editedPaxIn) < 0) {
        toast({
          title: "Errore di validazione",
          description: "Il numero di ospiti non può essere negativo",
          variant: "destructive",
        });
        setIsSaving(false);
        return;
      }

      const operationIdValue = editedOperationId === "none"
        ? null
        : (parseInt(editedOperationId) || null);

      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
      const detailsPayload: Record<string, unknown> = {
        taskId: (displayTask as any).task_id || displayTask.id,
        logisticCode: displayTask.name,
        date: workDate,
        modified_by: currentUser.username || 'unknown',
      };
      if (editingFields.has('checkout')) {
        detailsPayload.checkoutDate = editedCheckoutDate || null;
        detailsPayload.checkoutTime = editedCheckoutTime || null;
      }
      if (editingFields.has('checkin')) {
        detailsPayload.checkinDate = editedCheckinDate || null;
        detailsPayload.checkinTime = editedCheckinTime || null;
      }
      if (editingFields.has('paxin')) {
        detailsPayload.paxIn = parseInt(editedPaxIn);
      }
      if (editingFields.has('operation')) {
        detailsPayload.operationId = operationIdValue;
      }
      if (editingFields.has('duration')) {
        detailsPayload.cleaningTime = parseInt(editedDuration);
        detailsPayload.cleaningTimeModified = true;
      }

      const response = await fetch('/api/update-task-details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withMutationScope(detailsPayload, operationsScope)),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Errore nel salvataggio');
      }

      toast({
        title: "Modifiche salvate",
        description: editingFields.has('duration') && editingFields.size === 1
          ? "Durata salvata solo su WASS."
          : "I campi della task sono stati salvati su ADAM.",
      });

      setEditingFields(new Set());
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }

    } catch (error: any) {
      console.error("Errore nella preparazione:", error);
      toast({
        title: "Errore",
        description: error.message || "Impossibile preparare le modifiche",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenPaxInDialog = () => {
    setEditingPaxInInDialog(String((displayTask as any).pax_in ?? 0));
    setPaxInDialogOpen(true);
  };

  const handleOpenCustomerNoteDialog = () => {
    setEditingCustomerNoteInDialog(customerNoteDisplayText);
    setCustomerNoteDialogOpen(true);
  };

  const handleSaveCustomerNote = async () => {
    setIsSavingCustomerNote(true);
    try {
      const normalized = editingCustomerNoteInDialog.trim();
      const taskIdRaw =
        (displayTask as any).task_id ??
        (displayTask as any).id ??
        (task as any).task_id ??
        (task as any).id;
      const numericTaskId = Number(taskIdRaw);
      if (!Number.isFinite(numericTaskId)) {
        throw new Error("Task ID non valido");
      }
      const logisticCodeRaw =
        (displayTask as any).logistic_code ??
        (displayTask as any).name ??
        (task as any).logistic_code ??
        (task as any).name ??
        null;
      const dateStr = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: numericTaskId,
          logisticCode: logisticCodeRaw,
          customerNote: normalized,
          date: dateStr,
          modified_by: currentUser.username || "unknown",
        }, operationsScope)),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData?.error || "Impossibile salvare la nota del cliente");
      }
      setCustomerNotesByTaskKey((prev) => ({ ...prev, [currentDetailsTaskKey]: normalized }));
      setLogisticsHousekeepingNotes(normalized);
      toast({
        title: "Note del cliente aggiornate",
        description: "Nota salvata su ADAM.",
      });
      setCustomerNoteDialogOpen(false);
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error?.message || "Impossibile salvare le note del cliente",
        variant: "destructive",
      });
    } finally {
      setIsSavingCustomerNote(false);
    }
  };

  const handleSavePaxIn = async () => {
    const value = parseInt(editingPaxInInDialog, 10);
    if (isNaN(value) || value < 0) {
      toast({
        title: "Errore di validazione",
        description: "Il numero di ospiti (Pax-In) deve essere un numero ≥ 0",
        variant: "destructive",
      });
      return;
    }
    setIsSavingPaxIn(true);
    try {
      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: (displayTask as any).task_id || displayTask.id,
          logisticCode: displayTask.name,
          paxIn: value,
          date: workDate,
          modified_by: currentUser.username || "unknown",
        }, operationsScope)),
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Errore nel salvataggio");
      }
      toast({
        title: "Pax-In aggiornato",
        description: "Valore salvato su ADAM.",
      });
      setPaxInDialogOpen(false);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare Pax-In",
        variant: "destructive",
      });
    } finally {
      setIsSavingPaxIn(false);
    }
  };

  const handleOpenScheduleDialog = () => {
    const start = normalizeScheduleClock(
      (displayTask as any).start_time ?? (displayTask as any).startTime
    );
    const end = normalizeScheduleClock(
      (displayTask as any).end_time ?? (displayTask as any).endTime
    );
    setEditingScheduleStart(start || "");
    setEditingScheduleEnd(end || "");
    setScheduleDialogOpen(true);
  };

  const saveReadonlySchedule = async (
    clearManualSchedule: boolean,
    override?: { start: string; end: string }
  ) => {
    const scheduleStart = override?.start ?? editingScheduleStart;
    const scheduleEnd = override?.end ?? editingScheduleEnd;
    if (!clearManualSchedule) {
      const startMinutes = scheduleClockToMinutes(scheduleStart);
      const endMinutes = scheduleClockToMinutes(scheduleEnd);
      if (startMinutes == null || endMinutes == null || endMinutes <= startMinutes) {
        toast({
          title: "Errore di validazione",
          description: "Inserisci uno start time e un end time validi, con la fine dopo l'inizio",
          variant: "destructive",
        });
        return;
      }
      if (scheduleFloor.minStartMinutes != null && startMinutes < scheduleFloor.minStartMinutes) {
        toast({
          title: "Errore di validazione",
          description: `Lo start time non può essere prima delle ${minutesToScheduleClock(scheduleFloor.minStartMinutes)}`,
          variant: "destructive",
        });
        return;
      }
      if (scheduleFloor.minEndMinutes != null && endMinutes < scheduleFloor.minEndMinutes) {
        toast({
          title: "Errore di validazione",
          description: `L'end time non può essere prima delle ${minutesToScheduleClock(scheduleFloor.minEndMinutes)}`,
          variant: "destructive",
        });
        return;
      }
    }
    setIsSavingSchedule(true);
    try {
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: (displayTask as any).task_id || displayTask.id,
          logisticCode: displayTask.name,
          date: effectiveWorkDate,
          modified_by: currentUser.username || "unknown",
          ...(clearManualSchedule
            ? { clearManualSchedule: true }
            : { scheduleStart, scheduleEnd }),
        }, operationsScope)),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || "Errore nel salvataggio");
      }
      toast({
        title: clearManualSchedule ? "Orario ADAM ripristinato" : "Orario aggiornato",
        description: clearManualSchedule
          ? "La sincronizzazione ADAM può aggiornare di nuovo questo orario."
          : "La barra in timeline si sposta su questo orario e i tempi di spostamento del giro vengono ricalcolati. Non viene inviato ad ADAM.",
      });
      setScheduleDialogOpen(false);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare l'orario",
        variant: "destructive",
      });
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const handleOpenDurationDialog = () => {
    const parts = minutesToHourMinuteFields(getTotalCleaningMinutes(displayTask) || 0);
    setEditingDurationHours(parts.hours);
    setEditingDurationMinutes(parts.minutes);
    setDurationDialogOpen(true);
  };

  const handleSaveDuration = async () => {
    const value = hourMinuteFieldsToMinutes(editingDurationHours, editingDurationMinutes);
    if (value == null || value <= 0) {
      toast({
        title: "Errore di validazione",
        description: "Inserisci ore e minuti validi. I minuti vanno da 0 a 59 e la durata deve essere maggiore di zero.",
        variant: "destructive",
      });
      return;
    }
    setIsSavingDuration(true);
    try {
      const durationCollaboratorCount = getCollaboratorCount(displayTask);
      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: (displayTask as any).task_id || displayTask.id,
          logisticCode: displayTask.name,
          cleaningTime: value,
          cleaningTimeModified: true,
          date: workDate,
          modified_by: currentUser.username || "unknown",
        }, operationsScope)),
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Errore nel salvataggio");
      }

      toast({
        title: "Durata pulizia aggiornata",
        description:
          durationCollaboratorCount > 1
            ? `${formatCleaningHours(value)} ore in totale, ${formatCleaningHours(
                splitCleaningTimeAcrossCollaborators(value, durationCollaboratorCount)
              )} per ciascuno dei ${durationCollaboratorCount} cleaner. Non viene inviata ad ADAM.`
            : "Valore salvato solo su WASS. Non viene inviato ad ADAM.",
      });
      setDurationDialogOpen(false);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare la durata pulizia",
        variant: "destructive",
      });
    } finally {
      setIsSavingDuration(false);
    }
  };

  const handleOpenShareDialog = (collaborator: any) => {
    const parts = minutesToHourMinuteFields(Number(collaborator?.cleaningTime) || 0);
    setShareDialogCleaner(collaborator);
    setEditingShareHours(parts.hours);
    setEditingShareMinutes(parts.minutes);
  };

  const handleSaveCollaboratorShare = async () => {
    const value = hourMinuteFieldsToMinutes(editingShareHours, editingShareMinutes);
    if (value == null || value <= 0) {
      toast({
        title: "Errore di validazione",
        description: "Inserisci ore e minuti validi. I minuti vanno da 0 a 59 e la durata deve essere maggiore di zero.",
        variant: "destructive",
      });
      return;
    }
    setIsSavingShare(true);
    try {
      const response = await fetch(
        `/api/tasks/${dialogTaskId}/collaborators/cleaning-time`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(withMutationScope({
            date: effectiveWorkDate,
            cleanerId: Number(shareDialogCleaner?.id),
            cleaningTime: value,
          }, operationsScope)),
        }
      );
      const result = await response.json().catch(() => ({} as any));
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Errore nel salvataggio");
      }
      toast({
        title: "Durata collaboratore aggiornata",
        description: `${shareDialogCleaner?.alias || "Cleaner"}: ${formatCleaningHours(value)} ore. Totale distribuito ${formatCleaningHours(result.assignedTotalMinutes)} ore.`,
      });
      setShareDialogCleaner(null);
      setCollaboratorsVersion((v) => v + 1);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare la durata del collaboratore",
        variant: "destructive",
      });
    } finally {
      setIsSavingShare(false);
    }
  };

  const handleOpenCheckoutDialog = () => {
    setEditingCheckoutDateInDialog(normalizeDate((displayTask as any).checkout_date));
    setEditingCheckoutTimeInDialog(normalizeTime((displayTask as any).checkout_time));
    setCheckoutDialogOpen(true);
  };

  const handleSaveCheckout = async () => {
    const date = editingCheckoutDateInDialog.trim() || null;
    const time = editingCheckoutTimeInDialog.trim() || null;
    if (time && !date) {
      toast({
        title: "Errore di validazione",
        description: "Se inserisci l'orario, devi inserire anche la data.",
        variant: "destructive",
      });
      return;
    }
    setIsSavingCheckout(true);
    try {
      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: (displayTask as any).task_id || displayTask.id,
          logisticCode: displayTask.name,
          checkoutDate: date,
          checkoutTime: time,
          date: workDate,
          modified_by: currentUser.username || "unknown",
        }, operationsScope)),
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Errore nel salvataggio");
      }
      toast({
        title: "Check-out aggiornato",
        description: displayPreAssignedReadonly
          ? "Orario interno salvato su WASS. Non viene mandato su ADAM."
          : "Data e orario salvati su ADAM.",
      });
      setCheckoutDialogOpen(false);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare Check-out",
        variant: "destructive",
      });
    } finally {
      setIsSavingCheckout(false);
    }
  };

  const handleOpenCheckinDialog = () => {
    setEditingCheckinDateInDialog(normalizeDate((displayTask as any).checkin_date));
    setEditingCheckinTimeInDialog(normalizeTime((displayTask as any).checkin_time));
    setCheckinDialogOpen(true);
  };

  const handleSaveCheckin = async () => {
    const date = editingCheckinDateInDialog.trim() || null;
    const time = editingCheckinTimeInDialog.trim() || null;
    if (time && !date) {
      toast({
        title: "Errore di validazione",
        description: "Se inserisci l'orario, devi inserire anche la data.",
        variant: "destructive",
      });
      return;
    }
    const checkoutDate = (displayTask as any).checkout_date ?? null;
    const checkoutTime = (displayTask as any).checkout_time ?? null;
    if (date && time && checkoutDate && checkoutTime) {
      const checkinDt = new Date(`${date}T${time}:00`);
      const checkoutDt = new Date(`${checkoutDate}T${checkoutTime}:00`);
      if (checkinDt < checkoutDt) {
        toast({
          title: "Errore di validazione",
          description: "Il check-in non può essere precedente al check-out.",
          variant: "destructive",
        });
        return;
      }
    }
    setIsSavingCheckin(true);
    try {
      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: (displayTask as any).task_id || displayTask.id,
          logisticCode: displayTask.name,
          checkinDate: date,
          checkinTime: time,
          date: workDate,
          modified_by: currentUser.username || "unknown",
        }, operationsScope)),
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Errore nel salvataggio");
      }
      toast({
        title: "Check-in aggiornato",
        description: displayPreAssignedReadonly
          ? "Orario interno salvato su WASS. Non viene mandato su ADAM."
          : "Data e orario salvati su ADAM.",
      });
      setCheckinDialogOpen(false);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare Check-in",
        variant: "destructive",
      });
    } finally {
      setIsSavingCheckin(false);
    }
  };

  const handleOpenOperationDialog = () => {
    const opId = (displayTask as any).operation_id;
    setEditingOperationIdInDialog(opId != null ? String(opId) : "none");
    setOperationDialogOpen(true);
  };

  const handleSaveOperation = async () => {
    const operationIdValue = editingOperationIdInDialog === "none"
      ? null
      : (parseInt(editingOperationIdInDialog, 10) || null);
    setIsSavingOperation(true);
    try {
      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-task-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withMutationScope({
          taskId: (displayTask as any).task_id || displayTask.id,
          logisticCode: displayTask.name,
          operationId: operationIdValue,
          date: workDate,
          modified_by: currentUser.username || "unknown",
        }, operationsScope)),
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Errore nel salvataggio");
      }
      toast({
        title: "Tipologia intervento aggiornata",
        description: "Modifica salvata su ADAM.",
      });
      setOperationDialogOpen(false);
      if ((window as any).reloadAllTasks) {
        await (window as any).reloadAllTasks();
      }
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare la tipologia intervento",
        variant: "destructive",
      });
    } finally {
      setIsSavingOperation(false);
    }
  };

  const handleSelectLogisticsKind = async (kind: LogisticsTaskKind | null) => {
    if (!Number.isFinite(dialogTaskId)) {
      toast({
        title: "Errore",
        description: "Task non valida",
        variant: "destructive",
      });
      return;
    }

    setIsSavingLogisticsKind(true);
    try {
      const workDate = effectiveWorkDate;
      const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
      const response = await fetch("/api/update-logistics-task-kind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: workDate,
          taskId: dialogTaskId,
          kind,
          modified_by: currentUser.username || "unknown",
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Errore nel salvataggio");
      }

      setLogisticsKindOverridesByTaskId((prev) => ({
        ...prev,
        [displayTaskIdKey]: {
          kind,
          source: "manual",
        },
      }));
      setLogisticsKindPickerOpen(false);
      toast({
        title: kind ? "Tipologia logistica salvata" : "Tipologia logistica rimossa",
        description: kind ? LOGISTICS_KIND_BADGE_LABEL[kind] : "Task senza tipologia",
      });
      onLogisticsTimelineMutated?.();
    } catch (error: any) {
      toast({
        title: "Errore",
        description: error.message || "Impossibile salvare la tipologia logistica",
        variant: "destructive",
      });
    } finally {
      setIsSavingLogisticsKind(false);
    }
  };

  // Calcola la larghezza in base alla durata
  const calculateWidth = (duration: string | undefined, forTimeline: boolean) => {
    const safeDuration = (forTimeline ? timelineBarDurationLabel(task) : null) || duration || "0.0";
    const parts = safeDuration.split(".");
    const hours = parseInt(parts[0] || "0");
    const minutes = parts[1] ? parseInt(parts[1]) : 0;
    const totalMinutes = hours * 60 + minutes;

    // Se 0 minuti, usa fallback di 60 minuti
    const effectiveMinutes = totalMinutes === 0 ? 60 : totalMinutes;

    if (forTimeline) {
      if (timelinePxPerMinute > 0) {
        const widthPx = effectiveMinutes * timelinePxPerMinute;
        return `${Math.max(widthPx, minTimelineTaskWidthPx)}px`;
      }

      // Usa la larghezza della timeline in pixel (passata da timeline-view via props)
      const timelineWidth = timelineWidthPx || 0;
      const slotsCount = (window as any).globalTimeSlotsCount || 10;
      const globalMinutes = Number((window as any).globalTimelineMinutes);
      const virtualMinutes =
        Number.isFinite(globalMinutes) && globalMinutes > 0
          ? globalMinutes
          : slotsCount * 60;

      if (timelineWidth > 0) {
        let widthPx = (effectiveMinutes / virtualMinutes) * timelineWidth;
        if (operationsScope === "logistics") {
          widthPx *= 1.08;
        }
        return `${widthPx}px`;
      } else {
        // Fallback a percentuale se larghezza non disponibile
        let widthPercentage = (effectiveMinutes / virtualMinutes) * 100;
        if (operationsScope === "logistics") {
          widthPercentage *= 1.08;
        }
        return `${widthPercentage}%`;
      }
    } else {
      // Per le colonne di priorità:
      // Se la task è < 60 minuti, usa sempre 60 minuti (larghezza di 1 ora)
      const displayMinutes = effectiveMinutes < 60 ? 60 : effectiveMinutes;
      const halfHours = Math.ceil(displayMinutes / 30);
      // Larghezza per mezz'ora + base fissa che riserva lo spazio della colonna
      // orari (check-in/out posizionati in absolute a destra), così il customer
      // reference non ci finisce sotto.
      const baseWidth = halfHours * 54 + 56;
      return `${baseWidth}px`;
    }
  };

  // LOGISTICS (sempre) / HK durante DnD: in timeline ogni task vale 15 minuti (solo UI)
  const pinnedScheduleLabel = (() => {
    const span = manualScheduleSpanMinutes(task);
    return span != null ? formatScheduleDurationLabel(span) : null;
  })();
  const effectiveDurationForUi = showCompactAdamTimelineUi
    ? "0.15"
    : (pinnedScheduleLabel || timelineBarDurationLabel(task) || task.duration || "0.0");

  const effectiveDurationMinutesForUi = (() => {
    const durationStr = String(effectiveDurationForUi ?? "0.0");
    const [hStr, mStr] = durationStr.split(".");
    const hours = Number(hStr || 0);
    const mins = Number(mStr || 0);
    const total = (Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(mins) ? mins : 0);
    return total === 0 ? 60 : total;
  })();

  // Timeline HK: task < 1h → nascondi check-in/out e codice cliente sulla card (visibili in tooltip)
  const isShortHousekeepingTimelineTask =
    isInTimeline &&
    operationsScope === "housekeeping" &&
    effectiveDurationMinutesForUi < 60;

  const shouldShowCheckInOutArrows = !isShortHousekeepingTimelineTask;
  const shouldShowTooltipTimes = isShortHousekeepingTimelineTask;
  const shouldShowTooltipCustomerRef = isShortHousekeepingTimelineTask;
  const cardTooltipAptCode = String((displayTask as any).apt_code ?? "").trim();
  const cardTooltipPrimary = cardTooltipAptCode || "CODICE NON DISPONIBILE";
  const cardTooltipClientAlias = String(displayTask.alias ?? "").trim();
  const cardTooltipAddressLine =
    operationsScope === "logistics" && isInTimeline && cardTooltipClientAlias
      ? `${cardTooltipPrimary} - ${cardTooltipClientAlias}`
      : cardTooltipPrimary;

  // Verifica violazioni temporali (considerando le date!)
  // Card timeline: sempre la task che rappresenta (task), non quella nel dialog (displayTask).
  const logisticsViolationInput =
    operationsScope === "logistics" && isInTimeline
      ? pickLogisticsViolationFields((task as Record<string, unknown>) ?? null)
      : null;

  const { timelineViolationMessages, timelineViolationShortLabels } = (() => {
    const empty = { timelineViolationMessages: [] as string[], timelineViolationShortLabels: [] as string[] };
    if (!isInTimeline) return empty;
    const taskObj = task as any;

    if (operationsScope === "logistics") {
      const selectedWorkDate = effectiveWorkDate;
      if (!selectedWorkDate || !logisticsViolationInput) return empty;
      return {
        timelineViolationMessages: getLogisticsTimelineViolationMessages(
          logisticsViolationInput,
          selectedWorkDate
        ),
        timelineViolationShortLabels: getLogisticsTimelineViolationShortLabels(
          logisticsViolationInput,
          selectedWorkDate
        ),
      };
    }

    const hkInput = {
      startTime: taskObj.start_time || taskObj.startTime,
      endTime: taskObj.end_time || taskObj.endTime,
      checkoutTime: taskObj.checkout_time,
      checkinTime: taskObj.checkin_time,
      checkoutDate: taskObj.checkout_date,
      checkinDate: taskObj.checkin_date,
    };
    return {
      timelineViolationMessages: getHousekeepingTimelineViolationMessages(hkInput),
      timelineViolationShortLabels: getHousekeepingTimelineViolationShortLabels(hkInput),
    };
  })();
  const isOverdue = timelineViolationMessages.length > 0;
  const timelineViolationVisible =
    isOverdue &&
    isInTimeline &&
    !hasHousekeepingExecutionStatusColor(housekeepingExecutionStatus) &&
    !(operationsScope === "logistics" && hasLogisticsExecutionStatusColor(logisticsExecutionStatus));
  const showTriadeBorder = triadeMismatch && !triadeBorderIgnored && !timelineViolationVisible;

  // Dialog dettagli: ricalcola le violazioni sulla task attualmente mostrata (frecce prev/next).
  const dialogTimelineViolationMessages = (() => {
    if (!isInTimeline || !isModalOpen) return [] as string[];
    const dialogTaskObj = displayTask as any;

    if (operationsScope === "logistics") {
      const selectedWorkDate = effectiveWorkDate;
      if (!selectedWorkDate) return [];
      return getLogisticsTimelineViolationMessages(
        pickLogisticsViolationFields((displayTask as Record<string, unknown>) ?? null),
        selectedWorkDate
      );
    }

    return getHousekeepingTimelineViolationMessages({
      startTime:
        assignmentTimes.start_time || dialogTaskObj.start_time || dialogTaskObj.startTime,
      endTime: assignmentTimes.end_time || dialogTaskObj.end_time || dialogTaskObj.endTime,
      checkoutTime: dialogTaskObj.checkout_time,
      checkinTime: dialogTaskObj.checkin_time,
      checkoutDate: dialogTaskObj.checkout_date,
      checkinDate: dialogTaskObj.checkin_date,
    });
  })();
  const dialogTriadeWeight = triadeWeightOf(
    dialogTriade === undefined ? undefined : dialogTriade.triade,
    Number.isFinite(dialogTaskId) ? dayTaskTriade.overrides[dialogTaskId] ?? null : null,
  );
  const dialogTriadeIgnored = triadeBorderIgnored;
  const dialogTriadeMismatchText =
    showTriadeWarning &&
    !formatoreCleaner &&
    isModalOpen &&
    dialogTriade !== undefined &&
    dayTaskTriade.ready &&
    dayCleanerTriade.ready &&
    dialogTriadeWeight != null &&
    cleanerTriadeWeight != null &&
    dialogTriadeWeight > cleanerTriadeWeight
      ? triadeMismatchMessage(dayTaskTriade.levels, dialogTriadeWeight, cleanerTriadeWeight)
      : null;
  const missingLogisticsKindMessage =
    operationsScope === "logistics" &&
    !isInTimeline &&
    cardLogisticsTaskKind == null &&
    !isFinished &&
    !isLockedTask
      ? "Manca la tipologia logistica (delivery, pick-up o entrambi). Impostala prima di assegnare."
      : null;

  const checkoutOffDayLabel = offDayDateLabel(
    (taskWithPendingEdits as any).checkout_date,
    effectiveWorkDate
  );
  const checkinOffDayLabel = offDayDateLabel(
    (taskWithPendingEdits as any).checkin_date,
    effectiveWorkDate
  );

  const checkoutTime = (taskWithPendingEdits as any).checkout_time as string | undefined;
  const checkinTime = (taskWithPendingEdits as any).checkin_time as string | undefined;

  const hasCheckout = Boolean(checkoutTime);
  const hasCheckinRow = Boolean(checkinTime) || Boolean(checkinOffDayLabel);
  const rowsCount = (hasCheckout ? 1 : 0) + (hasCheckinRow ? 1 : 0);

  const hasSingleRow = rowsCount === 1;
  const hasCustomerRef = Boolean((task as any).customer_reference);

  // regola tua: se c’è customer_reference e c’è UN SOLO ORARIO -> in basso a destra
  const forceBottomRightSingleRow = hasSingleRow && hasCustomerRef;

  // classi posizione
  const timesPositionClass = forceBottomRightSingleRow
    ? "bottom-0.5 top-auto"
    : hasSingleRow
      ? "top-1/2 -translate-y-1/2"
      : "top-[5px]";

  const currentDetailsTaskKey = getTaskKey(displayTask) || getTaskKey(task);
  const taskAny = task as any;
  const logisticsAdamCode = String(
    taskAny.logistic_code ?? task.name ?? taskAny.logisticCode ?? taskAny.task_id ?? task.id ?? ""
  ).trim();
  const displayTaskAny = displayTask as any;
  const displayTaskIdKey = String(displayTaskAny.task_id ?? displayTaskAny.id ?? "");
  const displayLogisticsKindOverride = logisticsKindOverridesByTaskId[displayTaskIdKey];
  const modalTaskAny = isModalOpen ? displayTaskAny : taskAny;
  const bedsInfo =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey ? logisticsStructureBeds : null;
  const effectiveStructureAlertKeys =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey ? logisticsStructureAlertKeys : null;
  const bedsSummaryParts: string[] = [];
  const singleSofabeds = Number(bedsInfo?.single_sofabeds ?? 0);
  const doubleSofabeds = Number(bedsInfo?.double_sofabeds ?? 0);
  if (Number.isFinite(singleSofabeds) && singleSofabeds > 0) {
    bedsSummaryParts.push(
      `${singleSofabeds} ${singleSofabeds === 1 ? "divano letto singolo" : "divani letto singoli"}`
    );
  }
  if (Number.isFinite(doubleSofabeds) && doubleSofabeds > 0) {
    bedsSummaryParts.push(
      `${doubleSofabeds} ${doubleSofabeds === 1 ? "divano letto matrimoniale" : "divani letto matrimoniali"}`
    );
  }
  const bedsSummaryText = bedsSummaryParts.join(" • ");
  const parseTravelMinutes = (value: unknown): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  };
  const resolvedLogisticsStartTime =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey ? logisticsTimelineStartTime : null;
  const resolvedLogisticsEndTime =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey ? logisticsTimelineEndTime : null;
  const resolvedLogisticsTravelTime =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey ? logisticsTimelineTravelTime : null;

  const logisticsTravelTimeRaw =
    resolvedLogisticsTravelTime ??
    modalTaskAny.logistics_travel_time ??
    modalTaskAny.logisticsTravelTime ??
    modalTaskAny.driver_travel_time ??
    modalTaskAny.driverTravelTime ??
    (isLogisticsTimelineDetails ? (modalTaskAny.travel_time ?? modalTaskAny.travelTime) : null) ??
    taskAny.logistics_travel_time ??
    taskAny.logisticsTravelTime ??
    taskAny.driver_travel_time ??
    taskAny.driverTravelTime ??
    (isLogisticsTimelineDetails ? (taskAny.travel_time ?? taskAny.travelTime) : null) ??
    displayTaskAny.logistics_travel_time ??
    displayTaskAny.logisticsTravelTime ??
    displayTaskAny.driver_travel_time ??
    displayTaskAny.driverTravelTime ??
    (isLogisticsTimelineDetails ? (displayTaskAny.travel_time ?? displayTaskAny.travelTime) : null) ??
    null;
  const logisticsTravelMinutes = parseTravelMinutes(logisticsTravelTimeRaw);

  // "Schedulato alle" nel box logistica deve usare solo dati logistici dedicati.
  // Evita fallback su driver_start_time (orario turno) e su start_time housekeeping.
  const logisticsScheduledAtRaw =
    resolvedLogisticsStartTime ??
    modalTaskAny.logistics_start_time ??
    modalTaskAny.logisticsStartTime ??
    modalTaskAny.logistics_scheduled_time ??
    modalTaskAny.logisticsScheduledTime ??
    (isLogisticsTimelineDetails ? (modalTaskAny.start_time ?? modalTaskAny.startTime) : null) ??
    taskAny.logistics_start_time ??
    taskAny.logisticsStartTime ??
    taskAny.logistics_scheduled_time ??
    taskAny.logisticsScheduledTime ??
    (isLogisticsTimelineDetails ? (taskAny.start_time ?? taskAny.startTime) : null) ??
    displayTaskAny.logistics_start_time ??
    displayTaskAny.logisticsStartTime ??
    displayTaskAny.logistics_scheduled_time ??
    displayTaskAny.logisticsScheduledTime ??
    (isLogisticsTimelineDetails ? (displayTaskAny.start_time ?? displayTaskAny.startTime) : null) ??
    null;
  const logisticsScheduledAt = String(logisticsScheduledAtRaw ?? "").trim();
  // "Schedulato entro le" = fine slot logistica (start + 15 min). Solo end_time task, non turno driver.
  const logisticsScheduledUntilRaw =
    resolvedLogisticsEndTime ??
    modalTaskAny.logistics_end_time ??
    modalTaskAny.logisticsEndTime ??
    (isLogisticsTimelineDetails ? (modalTaskAny.end_time ?? modalTaskAny.endTime) : null) ??
    taskAny.logistics_end_time ??
    taskAny.logisticsEndTime ??
    (isLogisticsTimelineDetails ? (taskAny.end_time ?? taskAny.endTime) : null) ??
    displayTaskAny.logistics_end_time ??
    displayTaskAny.logisticsEndTime ??
    (isLogisticsTimelineDetails ? (displayTaskAny.end_time ?? displayTaskAny.endTime) : null) ??
    null;
  const logisticsScheduledUntil = String(logisticsScheduledUntilRaw ?? "").trim();
  const fallbackTimelineSequence =
    (isLogisticsTimelineDetails
      ? (taskAny.sequence ??
        taskAny.logistics_sequence ??
        taskAny.logisticsSequence ??
        displayTaskAny.sequence ??
        displayTaskAny.logistics_sequence ??
        displayTaskAny.logisticsSequence)
      : null) ?? null;
  const effectiveLogisticsSequence = Number(logisticsTimelineSequence ?? fallbackTimelineSequence);
  const isSingleKeyStructure = Number(effectiveStructureAlertKeys) === 1;
  const housekeepingDetailsResolved = resolvedHousekeepingTaskKey === currentDetailsTaskKey;
  const housekeepingKindCleanerId = housekeepingDetailsResolved
    ? logisticsHousekeepingCleanerId
    : (displayTaskAny.cleaner_id ?? null);
  const housekeepingKindCleanerSequence = housekeepingDetailsResolved
    ? logisticsHousekeepingSequence
    : (displayTaskAny.cleaner_sequence ?? null);
  const effectiveLogisticsTaskKind =
    isLogisticsDetails || isHousekeepingTimelineDetails
      ? resolveLogisticsTaskKind({
        cleanerId: housekeepingKindCleanerId,
        cleanerSequence: housekeepingKindCleanerSequence,
        premium: displayTask.premium,
        paxIn: displayTaskAny.pax_in,
        logisticsTaskKind: displayLogisticsKindOverride
          ? displayLogisticsKindOverride.kind
          : displayTaskAny.logistics_task_kind,
        logisticsTaskKindSource: displayLogisticsKindOverride
          ? displayLogisticsKindOverride.source
          : displayTaskAny.logistics_task_kind_source,
      })
    : null;

  const dialogDisplayIsPremium = Boolean(displayTask.premium);
  const dialogDisplayIsStraordinaria =
    Boolean(displayTask.straordinaria) ||
    isContinuazioneStraordinariaTask(displayTask) ||
    isOfficeStraordinariaOperation(displayTask);
  const dialogExternalBadgeLabel = getExternalInterventionBadgeLabel(
    displayTask,
    dialogDisplayIsStraordinaria,
    dialogDisplayIsPremium
  );
  const dialogHousekeepingTypeLabel = dialogExternalBadgeLabel
    ? dialogExternalBadgeLabel
    : isOfficeStraordinariaOperation(displayTask)
      ? "PULIZIA UFFICI STRAORDINARIA"
      : isOfficeOtherOperation(displayTask)
        ? "PULIZIA UFFICI"
        : isContinuazioneStraordinariaTask(displayTask)
          ? "CONTINUAZIONE PS"
          : getTaskTypeStyle(dialogDisplayIsStraordinaria, dialogDisplayIsPremium).label;
  const dialogHousekeepingTier = getHousekeepingTypeTier(displayTask, operationNames);
  const dialogHousekeepingTypeBadge = (
    <Badge
      variant="outline"
      className={cn(
        "text-xs shrink-0 px-2 py-0.5 rounded border font-medium",
        HOUSEKEEPING_BADGE_CLASS[dialogHousekeepingTier]
      )}
    >
      {dialogHousekeepingTypeLabel}
    </Badge>
  );
  const dialogHousekeepingCornerTypeBadge = (
    <Badge
      variant="outline"
      className={cn(
        "text-xs shrink-0 px-2 py-0.5 rounded border font-medium",
        HOUSEKEEPING_CORNER_BADGE_CLASS[dialogHousekeepingTier]
      )}
    >
      {dialogHousekeepingTypeLabel}
    </Badge>
  );
  const canEditLogisticsKind = isLogisticsDetails && !isTaskReadOnly;
  const dialogLogisticsKindBadgeCorner =
    effectiveLogisticsTaskKind != null ? (
      <LogisticsKindBadge
        kind={effectiveLogisticsTaskKind}
        onClick={canEditLogisticsKind ? () => setLogisticsKindPickerOpen(true) : undefined}
        disabled={isSavingLogisticsKind}
      />
    ) : canEditLogisticsKind ? (
      <LogisticsKindAddBadge
        onClick={() => setLogisticsKindPickerOpen(true)}
        disabled={isSavingLogisticsKind}
      />
    ) : null;

  const logisticsAlertParts: string[] = [];
  if (isSingleKeyStructure) {
    logisticsAlertParts.push("Consegnare chiave al cleaner.");
  }
  if (effectiveLogisticsTaskKind === "pick-up") {
    logisticsAlertParts.push("Solo pick-up dello sporco, no borsone.");
  } else if (effectiveLogisticsTaskKind === "delivery") {
    logisticsAlertParts.push("Delivery di dotazione o materiale al cleaner.");
  } else if (effectiveLogisticsTaskKind === "delivery/pick-up") {
    logisticsAlertParts.push("Delivery del borsone e pick-up dello sporco al checkout.");
  }
  const alertText = logisticsAlertParts.join(" ");
  const notesText =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey
      ? String(logisticsHousekeepingNotes ?? "").trim()
      : "";
  const overriddenCustomerNote = customerNotesByTaskKey[currentDetailsTaskKey];
  const customerNoteText = overriddenCustomerNote !== undefined ? overriddenCustomerNote : notesText;
  const customerNoteDisplayText = customerNoteText
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/&nbsp;/gi, " ")
    .trim();
  const logisticsHousekeepingAlias =
    taskAny.cleaner_alias ??
    taskAny.assigned_cleaner_alias ??
    displayTaskAny.cleaner_alias ??
    displayTaskAny.assigned_cleaner_alias ??
    "";
  const syncTimelineRowStaffLabel = String(timelineRowStaffDisplayLabel ?? "").trim();
  const effectiveDriverBadge =
    resolvedLogisticsDriverTaskKey === currentDetailsTaskKey ? logisticsDriverBadge : null;
  const effectiveHousekeepingLabel =
    resolvedHousekeepingTaskKey === currentDetailsTaskKey
      ? logisticsHousekeepingCleanerLabel
      : null;
  const effectiveHousekeepingSequence =
    resolvedHousekeepingTaskKey === currentDetailsTaskKey
      ? logisticsHousekeepingSequence
      : null;
  const effectiveHousekeepingStartTime =
    resolvedHousekeepingTaskKey === currentDetailsTaskKey
      ? logisticsHousekeepingStartTime
      : null;
  const effectiveHousekeepingEndTime =
    resolvedHousekeepingTaskKey === currentDetailsTaskKey
      ? logisticsHousekeepingEndTime
      : null;
  const effectiveHousekeepingTravelTime =
    resolvedHousekeepingTaskKey === currentDetailsTaskKey
      ? logisticsHousekeepingTravelTime
      : null;

  const isContainerDetails = !isInTimeline && !isOfficeScope;
  const effectiveHousekeepingLabelText = String(effectiveHousekeepingLabel ?? "").trim();
  const logisticsHousekeepingAliasText = String(logisticsHousekeepingAlias || "").trim();
  // Su timeline housekeeping `timelineRowStaffDisplayLabel` è il cleaner: non va mai come "Autista - Veicolo".
  const logisticsDriverDisplayValue =
    String(effectiveDriverBadge ?? "").trim() ||
    (isLogisticsTimelineDetails ? syncTimelineRowStaffLabel : "") ||
    "non assegnato";
  const logisticsSequenceDisplayValue = String(
    logisticsTimelineSequence ?? fallbackTimelineSequence ?? "—"
  );
  const logisticsTravelDisplayValue =
    logisticsTravelMinutes !== null
      ? `${logisticsTravelMinutes} minuti`
      : "non assegnato";
  const logisticsScheduledDisplayValue = logisticsScheduledAt || "non assegnato";
  const logisticsScheduledUntilDisplayValue = logisticsScheduledUntil || "non assegnato";
  const logisticsAlertDisplayValue = alertText || "—";
  const logisticsBedsDisplayValue = bedsSummaryText || "—";
  const hasCollaboration = Number((displayTask as any).collaborator_count || 0) > 1;
  const displayPriorityRaw = String((displayTask as any).priority ?? "").toLowerCase();
  const isDisplayPriorityEarlyOut = ["early_out", "early-out", "earlyout", "eo"].includes(displayPriorityRaw);
  const isDisplayPriorityHigh = [
    "high_priority",
    "high-priority",
    "highpriority",
    "high",
    "hp",
  ].includes(displayPriorityRaw);
  const primaryCollaboratorLabel = (() => {
    const primary = taskCollaborators.find((c: any) => Boolean(c?.isPrimary));
    if (!primary) return "";
    return String(primary.alias ?? primary.name ?? (primary.id != null ? `Cleaner ${primary.id}` : "")).trim();
  })();
  // Le quote per-cleaner esistono solo per le task housekeeping in timeline.
  const hasCollaborationShares =
    taskCollaborators.length > 0 &&
    (collaborationTotals?.assignedTotalMinutes ?? 0) > 0;
  const collaboratorLabels = taskCollaborators
    .map((c: any) => String(c?.alias ?? c?.name ?? (c?.id != null ? `Cleaner ${c.id}` : "")).trim())
    .filter((label: string) => label.length > 0);
  const allCollaboratorsLabel = collaboratorLabels.join(", ");
  const isLogisticsScope = operationsScope === "logistics";
  const wassTimelineSequence = Number((displayTask as any).sequence ?? (task as any).sequence);
  const cleanerDetailsAssignedTo = (() => {
    if (isLogisticsScope) {
      if (allCollaboratorsLabel) return allCollaboratorsLabel;
      return effectiveHousekeepingLabelText || logisticsHousekeepingAliasText || "non assegnato";
    }
    if (hasCollaboration && primaryCollaboratorLabel) return primaryCollaboratorLabel;
    return syncTimelineRowStaffLabel || primaryCollaboratorLabel || "non assegnato";
  })();
  const cleanerDetailsSequenceValue = (() => {
    if (isLogisticsScope) {
      return effectiveHousekeepingSequence != null && Number.isFinite(effectiveHousekeepingSequence)
        ? String(effectiveHousekeepingSequence)
        : "non assegnato";
    }
    return Number.isFinite(wassTimelineSequence) && wassTimelineSequence > 0
      ? String(wassTimelineSequence)
      : "non assegnato";
  })();
  const housekeepingTravelDisplayValue =
    isLogisticsScope
      ? effectiveHousekeepingTravelTime != null && Number.isFinite(effectiveHousekeepingTravelTime)
        ? `${effectiveHousekeepingTravelTime} minuti`
        : assignmentTimes.travel_time !== undefined && assignmentTimes.travel_time !== null
          ? `${assignmentTimes.travel_time} minuti`
          : "non assegnato"
      : displayAssignmentTravel !== undefined && displayAssignmentTravel !== null
        ? `${displayAssignmentTravel} minuti`
        : assignmentTimes.travel_time !== undefined
          ? `${assignmentTimes.travel_time} minuti`
          : "non assegnato";
  const housekeepingStartDisplayValue =
    isLogisticsScope
      ? formatClockLabel(String(effectiveHousekeepingStartTime ?? "").trim() || "non assegnato")
      : formatClockLabel(
          String(displayAssignmentStart ?? assignmentTimes.start_time ?? "non assegnato")
        );
  const housekeepingEndDisplayValue =
    isLogisticsScope
      ? formatClockLabel(String(effectiveHousekeepingEndTime ?? "").trim() || "non assegnato")
      : formatClockLabel(
          String(displayAssignmentEnd ?? assignmentTimes.end_time ?? "non assegnato")
        );

  const alignLogisticsHousekeepingRows = false;

  const housekeepingTimelineDetailRows = () => (
    <>
            {/* Prima riga: Codice ADAM | Cliente */}
            <div className="grid grid-cols-2 gap-3 items-start">
              <div className="self-start">
                <p className="text-sm font-semibold text-muted-foreground">Codice ADAM</p>
                <Input
                  value={String(displayTask.name ?? "")}
                  readOnly
                  className={copyableInputClass}
                  tabIndex={-1}
                  title="Clicca per copiare"
                  onFocus={(e) => e.currentTarget.blur()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyDialogValue(String(displayTask.name ?? ""));
                  }}
                />
              </div>
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Cliente</p>
                <div className="flex h-9 items-center gap-1.5">
                  <span className="min-w-0 truncate text-sm text-foreground">
                    {String(displayTask.customer_name ?? "non migrato")}
                  </span>
                  {showTaskTriade && parseCleanerTriade(dialogTriade?.customerTriade) ? (
                    <TaskTriadMark triade={dialogTriade?.customerTriade} size="md" />
                  ) : null}
                </div>
              </div>
            </div>

            {/* Seconda riga: Indirizzo | Codice Appartamento | Durata pulizia */}
            <div className="grid grid-cols-2 gap-3 items-start">
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Indirizzo</p>
                <Input
                  value={String(displayTask.address?.toUpperCase() ?? "NON MIGRATO")}
                  readOnly
                  className={copyableInputClass}
                  tabIndex={-1}
                  title="Clicca per copiare"
                  onFocus={(e) => e.currentTarget.blur()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyDialogValue(String(displayTask.address?.toUpperCase() ?? ""));
                  }}
                />
              </div>
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Codice Appartamento</p>
                <Input
                  value={String((displayTask as any).apt_code ?? "").trim() || "NON MIGRATO"}
                  readOnly
                  className={copyableInputClass}
                  tabIndex={-1}
                  title="Clicca per copiare"
                  onFocus={(e) => e.currentTarget.blur()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyDialogValue(String((displayTask as any).apt_code ?? ""));
                  }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 items-start">
              <StructureAccessKeyTypeField
                logisticCode={String(
                  (displayTask as any).logistic_code ?? displayTask.name ?? ""
                )}
              />
              <div className="self-start">
                <p className={cn("text-sm font-semibold text-muted-foreground flex items-center gap-1", !isLogisticsTimelineDetails && "mb-1")}>
                  Durata pulizia
                  {canEditDuration && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                </p>
                <Input
                  readOnly
                  value={`${formatCleaningHours(getDisplayedCleaningMinutes(displayTask))} ore`}
                  className={valueFieldClass(
                    canEditDuration,
                    hasManualCleaningTime(displayTask) || usesPresetBaseDuration(displayTask)
                  )}
                  tabIndex={canEditDuration ? 0 : -1}
                  onFocus={(e) => {
                    if (!canEditDuration) e.currentTarget.blur();
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canEditDuration) handleOpenDurationDialog();
                  }}
                />
              </div>
            </div>

            {operationsScope !== "logistics" && dialogHousekeepingWorkProgress && (
              <HousekeepingWorkProgressLine
                progress={dialogHousekeepingWorkProgress}
                startworkAt={dialogTaskAny.startwork_at ?? dialogTaskAny.startworkAt}
              />
            )}

            {/* Terza riga: Check-out - Check-in (click apre dialog come Pax-In) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className={cn("text-sm font-semibold text-muted-foreground flex items-center gap-1", !isLogisticsTimelineDetails && "mb-1")}>
                  Check-out
                  {canEditCheckinCheckout && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                </p>
                <Input
                  readOnly
                  value={
                    (displayTask as any).checkout_date
                      ? `${new Date((displayTask as any).checkout_date).toLocaleDateString("it-IT", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                        })}${
                          (displayTask as any).checkout_time
                            ? ` - ${(displayTask as any).checkout_time}`
                            : " - orario non migrato"
                        }`
                      : "non migrato"
                  }
                  className={valueFieldClass(
                    canEditCheckinCheckout,
                    hasManualCheckout(displayTask)
                  )}
                  tabIndex={canEditCheckinCheckout ? 0 : -1}
                  onFocus={(e) => {
                    if (!canEditCheckinCheckout) e.currentTarget.blur();
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canEditCheckinCheckout) handleOpenCheckoutDialog();
                  }}
                />
              </div>

              <div>
                <p className={cn("text-sm font-semibold text-muted-foreground flex items-center gap-1", !isLogisticsTimelineDetails && "mb-1")}>
                  Check-in
                  {canEditCheckinCheckout && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                </p>
                <Input
                  readOnly
                  value={
                    (displayTask as any).checkin_date
                      ? `${new Date((displayTask as any).checkin_date).toLocaleDateString("it-IT", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                        })}${
                          (displayTask as any).checkin_time
                            ? ` - ${(displayTask as any).checkin_time}`
                            : " - orario non migrato"
                        }`
                      : "non migrato"
                  }
                  className={valueFieldClass(
                    canEditCheckinCheckout,
                    hasManualCheckin(displayTask)
                  )}
                  tabIndex={canEditCheckinCheckout ? 0 : -1}
                  onFocus={(e) => {
                    if (!canEditCheckinCheckout) e.currentTarget.blur();
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canEditCheckinCheckout) handleOpenCheckinDialog();
                  }}
                />
              </div>
            </div>

            {/* Quarta riga: Tipologia appartamento - Tipologia intervento */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Tipologia appartamento</p>
                <Input value={String((displayTask as any).type_apt ?? "non migrato")} readOnly className={displayInputClass} tabIndex={-1} onFocus={(e) => e.currentTarget.blur()} />
              </div>

              <div>
                <p className="text-sm font-semibold text-muted-foreground mb-1 flex items-center gap-1">
                  Tipologia intervento
                  {!isHousekeepingFieldsReadOnly && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                </p>
                <Input
                  readOnly
                  value={(() => {
                    if (!isConfirmedOperation) return "non migrato";
                    if ((displayTask as any).operation_id) return getInterventionLabel(displayTask);
                    return "-";
                  })()}
                  className={valueFieldClass(
                    !isHousekeepingFieldsReadOnly,
                    hasManualOperation(displayTask)
                  )}
                  tabIndex={isHousekeepingFieldsReadOnly ? -1 : 0}
                  onFocus={(e) => {
                    if (isHousekeepingFieldsReadOnly) e.currentTarget.blur();
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isHousekeepingFieldsReadOnly) handleOpenOperationDialog();
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {showTaskTriade ? (
              <div>
                <p className="text-sm font-semibold text-muted-foreground mb-1 flex items-center gap-1">
                  Livello Triade
                  {!isHousekeepingFieldsReadOnly && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                </p>
                <div className="flex min-h-10 items-center">
                  <DayTriadLevel
                    workDate={effectiveWorkDate}
                    taskId={dialogTaskId}
                    original={dialogTriade === undefined ? undefined : dialogTriade.triade ?? null}
                    enabled={showTaskTriade}
                    editable={!isHousekeepingFieldsReadOnly}
                    size="lg"
                    unknown="text"
                  />
                </div>
              </div>
              ) : null}
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Ultimo intervento</p>
                <Input
                  value={lastInterventionDisplay.label}
                  readOnly
                  className={cn(copyableInputClass, isStaleDialogTask && "stale-intervention-field-blink")}
                  tabIndex={-1}
                  title={lastInterventionDisplay.written ? `Clicca per copiare · ${lastInterventionDisplay.written}` : "Clicca per copiare"}
                  onFocus={(e) => e.currentTarget.blur()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (lastInterventionDisplay.label !== "…" && lastInterventionDisplay.label !== "—") {
                      void copyDialogValue(lastInterventionDisplay.written || lastInterventionDisplay.label);
                    }
                  }}
                />
              </div>
            </div>

            {/* Quinta riga: Pax-In - Pax-Out */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm font-semibold text-muted-foreground mb-1 flex items-center gap-1">
                  Pax-In
                  {!isHousekeepingFieldsReadOnly && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                </p>
                <Input
                  readOnly
                  value={String((displayTask as any).pax_in ?? "non migrato")}
                  className={valueFieldClass(
                    !isHousekeepingFieldsReadOnly,
                    hasManualPax(displayTask)
                  )}
                  tabIndex={isHousekeepingFieldsReadOnly ? -1 : 0}
                  onFocus={(e) => {
                    if (isHousekeepingFieldsReadOnly) e.currentTarget.blur();
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isHousekeepingFieldsReadOnly) handleOpenPaxInDialog();
                  }}
                />
              </div>

              <div>
                <p className="text-sm font-semibold text-muted-foreground">Pax-Out</p>
                <Input value={String((displayTask as any).pax_out ?? "non migrato")} readOnly className={displayInputClass} tabIndex={-1} onFocus={(e) => e.currentTarget.blur()} />
              </div>
            </div>

            {/* Sesta riga: Travel Time - Start Time - End Time (Start/End nella colonna destra) */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Travel Time</p>
                <Input
                  value={housekeepingTravelDisplayValue}
                  readOnly
                  className={displayInputClass}
                  tabIndex={-1}
                  onFocus={(e) => e.currentTarget.blur()}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm font-semibold text-muted-foreground mb-1 flex items-center gap-1">
                    Start Time
                    {canEditSchedule && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                  </p>
                  <Input
                    readOnly
                    value={housekeepingStartDisplayValue}
                    className={valueFieldClass(
                      canEditSchedule,
                      hasManualSchedule(displayTask) ||
                        String((displayTask as any).manual_start_time ?? "").trim() !== "" ||
                        usesPresetBaseDuration(displayTask)
                    )}
                    tabIndex={canEditSchedule ? 0 : -1}
                    onFocus={(e) => {
                      if (!canEditSchedule) e.currentTarget.blur();
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (canEditSchedule) handleOpenScheduleDialog();
                    }}
                  />
                </div>

                <div>
                  <p className="text-sm font-semibold text-muted-foreground mb-1 flex items-center gap-1">
                    End Time
                    {canEditSchedule && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
                  </p>
                  <Input
                    readOnly
                    value={housekeepingEndDisplayValue}
                    className={valueFieldClass(
                      canEditSchedule,
                      hasManualSchedule(displayTask) || usesPresetBaseDuration(displayTask)
                    )}
                    tabIndex={canEditSchedule ? 0 : -1}
                    onFocus={(e) => {
                      if (!canEditSchedule) e.currentTarget.blur();
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (canEditSchedule) handleOpenScheduleDialog();
                    }}
                  />
                </div>
              </div>
            </div>
    </>
  );

  const logisticsTimelineDetailFields = () => (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-start min-h-[56px]">
        <div>
          <p className="text-sm font-semibold text-muted-foreground">Autista - Veicolo</p>
          <p className="mt-[8px] text-sm font-normal min-w-0 max-w-full whitespace-normal break-words">
            {logisticsDriverDisplayValue}
          </p>
        </div>
        <div className="shrink-0 min-w-[56px]">
          <p className="text-sm font-semibold text-muted-foreground">Sequenza</p>
          <p className="mt-[8px] text-sm font-semibold text-center whitespace-nowrap">
            {logisticsSequenceDisplayValue}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 min-h-[56px]">
        <div className="text-center">
          <p className="text-sm font-semibold text-muted-foreground">Travel Time</p>
          <Input
            value={logisticsTravelDisplayValue}
            readOnly
            className={cn(displayInputClass, "text-center")}
            tabIndex={-1}
            onFocus={(e) => e.currentTarget.blur()}
          />
        </div>
        <div className="text-center">
          <p className="text-sm font-semibold text-muted-foreground">Start Time</p>
          <Input
            value={logisticsScheduledDisplayValue}
            readOnly
            className={cn(displayInputClass, "text-center")}
            tabIndex={-1}
            onFocus={(e) => e.currentTarget.blur()}
          />
        </div>
        <div className="text-center">
          <p className="text-sm font-semibold text-muted-foreground">End Time</p>
          <Input
            value={logisticsScheduledUntilDisplayValue}
            readOnly
            className={cn(displayInputClass, "text-center")}
            tabIndex={-1}
            onFocus={(e) => e.currentTarget.blur()}
          />
        </div>
      </div>

      <div className="grid min-h-[56px] grid-cols-1 gap-2">
        <div className="-mt-0.5">
          <p className="text-sm font-semibold text-muted-foreground">Messaggi di allerta</p>
          <Input
            value={logisticsAlertDisplayValue}
            readOnly
            className={displayInputClass}
            tabIndex={-1}
            onFocus={(e) => e.currentTarget.blur()}
          />
        </div>

        <div className="-mt-0.5">
          {/** In containers la nota cliente resta solo lettura; in timeline e' modificabile. */}
          {(() => {
            const canEditCustomerNote = !isTaskReadOnly && isInTimeline;
            return (
              <>
          <p className="text-sm font-semibold text-muted-foreground flex items-center gap-1">
            Note del cliente
            {canEditCustomerNote && <Pencil className="w-3 h-3 text-muted-foreground/60" />}
          </p>
          <CustomerNotePreview
            text={customerNoteDisplayText}
            className={cn(
              "min-h-9 w-full rounded-md border-transparent px-0 py-1 text-sm text-foreground shadow-none whitespace-pre-wrap break-words",
              canEditCustomerNote
                ? "cursor-pointer hover:bg-muted/50"
                : "select-none",
              hasManualCustomerNote(displayTask) && manualValueClass
            )}
            onEdit={canEditCustomerNote ? handleOpenCustomerNoteDialog : undefined}
          />
              </>
            );
          })()}
        </div>
      </div>

      <div className="min-h-[56px]">
        <p className="text-sm font-semibold text-muted-foreground">Divani letto</p>
        <div
          className="min-h-9 w-full rounded-md border-transparent bg-transparent px-0 py-1 text-sm text-foreground shadow-none select-none whitespace-normal break-words"
          tabIndex={-1}
        >
          {logisticsBedsDisplayValue}
        </div>
      </div>
    </>
  );

  const renderTaskCardContent = ({
    isDragging,
    dragHandleProps,
    draggableProps,
    draggableStyle,
    innerRef,
  }: {
    isDragging: boolean;
    dragHandleProps?:
      | (React.HTMLAttributes<HTMLDivElement> &
          React.RefAttributes<HTMLDivElement>)
      | null;
    draggableProps?: React.HTMLAttributes<HTMLDivElement>;
    draggableStyle?: React.CSSProperties;
    innerRef?: React.Ref<HTMLDivElement>;
  }) => {
    const cardWidth =
      typeof dragOverlayWidthPx === "number" && dragOverlayWidthPx > 0
        ? `${dragOverlayWidthPx}px`
        : calculateWidth(effectiveDurationForUi, isInTimeline);

    return (
            <div
              ref={innerRef}
              {...draggableProps}
              style={{
                ...draggableStyle,
                zIndex: isDragging ? 9999 : 'auto',
              }}
              className={isInTimeline ? "flex items-center" : ""}
            >
          {/* Task card con drag handle */}
          <div
            {...(dragHandleProps ?? undefined)}
            data-viewer-allow=""
            className="focus-visible:outline-none"
          >
            {/* Task card effettiva */}
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div
                    className={cn(
                      cardSurfaceClass,
                      "rounded-md border transition-colors duration-200",
                      showCompactAdamTimelineUi ? "px-1 py-0" : "flex items-center px-2 py-1",
                      isSelected && isMultiSelectMode && "z-[1] ring-2 ring-sky-500 ring-inset",
                      isOverdue && timelineViolationVisible && "task-violation-outline",
                      latestExecution && "task-latest-execution-outline",
                      showTriadeBorder && "task-triade-mismatch-outline",
                      isStaleCard &&
                        !isMapFiltered &&
                        !isHighlighted &&
                        (staleCardOpened || isDragging || (isSelected && isMultiSelectMode)
                          ? "task-stale-intervention-outline"
                          : "task-stale-intervention-blink"),
                      isInTimeline &&
                        executionColorsEnabled &&
                        housekeepingWorkProgress &&
                        !housekeepingWorkProgress.overdue &&
                        "isolation-isolate",
                      !isDragging && isMapFiltered && "task-border-map-filtered",
                      !isDragging && !isMapFiltered && isHighlighted && "task-border-search-highlighted",
                      "cursor-pointer flex-shrink-0 relative group"
                    )}
                    style={{
                      width: cardWidth,
                      minWidth: cardWidth,
                      maxWidth: cardWidth,
                      height: isInTimeline ? "40px" : undefined,
                      minHeight: "40px",
                      maxHeight: isInTimeline ? "40px" : undefined,
                      overflow: isInTimeline ? "visible" : undefined,
                      zIndex:
                        isDragging
                          ? 9999
                          : showCompactAdamTimelineUi
                            ? 20
                            : isMapFiltered
                              ? 10
                              : 'auto',
                    }}
                    data-dnd-task-card-surface="true"
                    data-viewer-allow=""
                    data-testid={`task-card-${getTaskKey(task)}`}
                    onClick={(e) => {
                      if (!isDragging) {
                        handleCardClick(e);
                      }
                    }}
                    onContextMenu={(event) => {
                      // La giornata operativa iniziata blocca i movimenti, non l'inserimento rapido nelle note.
                      if (!noteOperativeOn || noteOperativeReadOnly || isDragging || !noteCode) return;
                      event.preventDefault();
                      event.stopPropagation();
                      setNoteMenu({ x: event.clientX, y: event.clientY });
                    }}
                  >
                    {timelineViolationVisible && <SequenceSummaryViolationIndicator />}
                    {showTriadeBorder && <SequenceSummaryViolationIndicator tone="yellow" />}
                    {noteCardMarker && operationsScope !== "logistics" ? (
                      <button
                        type="button"
                        data-viewer-allow=""
                        title={noteMarkerTitle}
                        aria-label={noteMarkerTitle}
                        className={cn(
                          "absolute -right-1.5 -top-1.5 z-[39] flex h-4 w-4 items-center justify-center rounded-full border-2 text-white shadow-md",
                          isPreAssignedReadonly
                            ? "border-amber-700 bg-amber-600"
                            : "border-purple-700 bg-purple-600",
                        )}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          requestOpenNoteOperative(effectiveWorkDate);
                        }}
                      >
                        {noteCardMarker === "suspended" ? (
                          <Cloud className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
                        ) : (
                          <ClipboardList className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
                        )}
                      </button>
                    ) : null}
                    {isInTimeline &&
                      executionColorsEnabled &&
                      housekeepingWorkProgress &&
                      !housekeepingWorkProgress.overdue && (
                        <div
                          className="pointer-events-none absolute inset-0 z-0 isolate overflow-hidden rounded-[inherit]"
                          aria-hidden="true"
                        >
                          <div
                            className={cn("h-full", HOUSEKEEPING_PROGRESS_ADVANCED_CLASS)}
                            style={{ width: `${housekeepingWorkProgress.percent}%` }}
                          />
                        </div>
                      )}
                    <div
                      className={`absolute left-[2px] top-[2px] bottom-[2px] z-[1] w-1.5 rounded-sm ${categoryStripeClass}`}
                      aria-hidden="true"
                    />
                    {isMultiSelectMode && (
                      <div className="absolute -top-1.5 -left-1 z-[35]">
                        <div
                          className={[
                            "w-4 h-4 rounded-full flex items-center justify-center",
                            "text-[10px] font-bold leading-none border-2 transition-all duration-150",
                            isSelected
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100",
                            isSelected
                            ? "bg-sky-600 text-white border-sky-700 shadow-md"
                            : "bg-transparent text-sky-600 border-sky-600"
                          ].join(" ")}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            multiSelectContext?.toggleTask(
                              String(task.id),
                              isInTimeline ? String(cleanerId ?? "") : currentContainer,
                            );
                          }}
                          role="checkbox"
                          aria-checked={isSelected}
                        >
                          {isSelected ? selectionOrder : ""}
                        </div>
                      </div>
                    )}

                    {operationsScope === "logistics" && cardLogisticsSequenceLabel && (
                      noteCardMarker ? (
                        <button
                          type="button"
                          data-viewer-allow=""
                          aria-label={`Sequenza ${cardLogisticsSequenceLabel}. ${noteMarkerTitle}`}
                          className="absolute -right-1.5 -top-1.5 z-[39] flex rounded-full"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            requestOpenNoteOperative(effectiveWorkDate);
                          }}
                        >
                          <LogisticsSequenceBadge
                            sequence={cardLogisticsSequenceLabel}
                            title={`Sequenza ${cardLogisticsSequenceLabel} · ${noteMarkerTitle}`}
                            className="text-purple-600 dark:text-purple-400"
                          />
                        </button>
                      ) : (
                        <LogisticsSequenceBadge
                          sequence={cardLogisticsSequenceLabel}
                          className="absolute -top-1.5 -right-1.5 z-[36]"
                        />
                      )
                    )}
                    {operationsScope === "logistics" &&
                      isInTimeline &&
                      logisticsExecutionStatus === "paused" && (
                        <LogisticsExecutionPausedIcon
                          size="timeline"
                          className="absolute bottom-0.5 right-0.5 z-[40]"
                        />
                      )}
                    {showCompactAdamTimelineUi ? (
                      <div className="relative z-[2] isolate flex h-full w-full items-center justify-center mix-blend-normal">
                        {showTaskTriade && (
                          <DayTriadLevel
                            workDate={effectiveWorkDate}
                            taskId={Number((task as any).task_id ?? (task as any).id)}
                            original={cardTriade === undefined ? undefined : cardTriade.triade ?? null}
                            enabled={showTaskTriade}
                            size="sm"
                            appearance="real"
                            className="absolute left-1 top-1/2 z-[3] -translate-y-1/2"
                          />
                        )}
                        <LogisticsAdamCodeLabel
                          code={logisticsAdamCode}
                          lightOnColor={Boolean(
                            logisticsExecutionSurfaceClass || housekeepingExecutionSurfaceClassName
                          )}
                        />
                      </div>
                    ) : (
                      <>
                    {missingLogisticsKindMessage && effectiveLogisticsTaskKind == null && !isSelected ? (
                      <div className="absolute -top-1 -right-1 z-10">
                        <div
                          className="flex h-[14px] w-[14px] items-center justify-center rounded-full border border-yellow-600 bg-yellow-500 text-white shadow-sm"
                          title="Manca tipologia logistica"
                        >
                          <HelpCircle className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </div>
                      </div>
                    ) : (
                      !isConfirmedOperation &&
                      !isSelected && (
                        <div className="absolute -top-1.5 -right-1.5 z-10">
                          <div className="w-4 h-4 rounded-full flex items-center justify-center bg-gray-900/75 text-white border-2 border-gray-700/80 shadow-md backdrop-blur-sm">
                            <HelpCircle className="w-3 h-3" strokeWidth={2.5} />
                          </div>
                        </div>
                      )
                    )}
                    {(isPreAssigned || isLocked) && (
                      <div className="absolute -top-1.5 -right-1.5 z-[38]">
                        <div
                          className={[
                            "w-4 h-4 rounded-full flex items-center justify-center text-white border-2 shadow-md",
                            isPreAssignedReadonly
                              ? "bg-amber-600 border-amber-700"
                              : isLocked
                                ? "bg-gray-600 border-gray-700 dark:bg-gray-500 dark:border-gray-400"
                                : "bg-sky-500 border-sky-600",
                          ].join(" ")}
                          title={
                            isPreAssignedReadonly
                              ? "Task pre-assegnata da ADAM (tipologia non gestita da WASS)"
                              : isLocked
                                ? "Task bloccata"
                                : "Task pre-assegnata da ADAM"
                          }
                        >
                          {isPreAssignedReadonly || isLocked ? (
                            <Lock className="w-2.5 h-2.5" strokeWidth={2.5} />
                          ) : (
                            <LockOpen className="w-2.5 h-2.5" strokeWidth={2.5} />
                          )}
                        </div>
                      </div>
                    )}

                    <div className={cn(
                      "flex flex-col items-start justify-center flex-1 min-w-0 gap-0.5 pl-2 overflow-visible",
                      (logisticsExecutionSurfaceClass || housekeepingExecutionSurfaceClassName) && "relative z-[2] isolate mix-blend-normal",
                      "pr-1"
                    )}>
                      <div className="flex items-center gap-1 w-full min-w-0 overflow-visible">
                        <span
                          className={cn(
                            "font-extrabold text-[13px] leading-none shrink-0",
                            logisticsExecutionSurfaceClass || housekeepingExecutionSurfaceClassName
                              ? "task-execution-fg"
                              : "text-foreground"
                          )}
                          data-testid={`task-name-${getTaskKey(task)}`}
                        >
                          {task.name}
                        </span>
                        {showTaskTriade && (
                          <DayTriadLevel
                            workDate={effectiveWorkDate}
                            taskId={Number((task as any).task_id ?? (task as any).id)}
                            original={cardTriade === undefined ? undefined : cardTriade.triade ?? null}
                            enabled={showTaskTriade}
                            size="sm"
                            appearance="real"
                          />
                        )}
                        {(task as any).customer_reference && !isShortHousekeepingTimelineTask && (
                          <span className="text-red-600 dark:text-red-400 font-bold text-[11px] whitespace-nowrap">
                            ({(task as any).customer_reference})
                          </span>
                        )}
                        {(task as any).collaborator_count > 1 && (
                          <Badge className="bg-indigo-500 hover:bg-indigo-600 px-0.5 py-0 h-3.5 flex items-center shrink-0 text-white" title="Collaborazione">
                            <Users className="h-2.5 w-2.5 text-white" strokeWidth={2.5} aria-hidden />
                          </Badge>
                        )}
                      </div>
                      {task.alias && (
                        <span
                          className={cn(
                            "leading-none font-semibold text-[9px] whitespace-nowrap",
                            logisticsExecutionSurfaceClass || housekeepingExecutionSurfaceClassName
                              ? "task-execution-fg opacity-90"
                              : "text-foreground opacity-80"
                          )}
                        >
                          {task.alias}{(task as any).type_apt ? ` (${(task as any).type_apt})` : ''}
                        </span>
                      )}
                    </div>

                    {/* Check-in/out: in timeline restano absolute; nei container sticky sul bordo visibile (prima del chevron). */}
                    {shouldShowCheckInOutArrows &&
                      ((taskWithPendingEdits as any).checkout_time ||
                        (taskWithPendingEdits as any).checkin_time ||
                        checkoutOffDayLabel ||
                        checkinOffDayLabel) && (() => {
                        const hasCheckout = Boolean((taskWithPendingEdits as any).checkout_time);
                        const hasCheckin =
                          Boolean((taskWithPendingEdits as any).checkin_time) || Boolean(checkinOffDayLabel);

                        const linesCount = (hasCheckout ? 1 : 0) + (hasCheckin ? 1 : 0);
                        const isSingleLine = linesCount === 1;
                        const hasCustomerRef = Boolean((task as any).customer_reference);
                        const durationStr = String(effectiveDurationForUi ?? "0.0");
                        const [hStr, mStr] = durationStr.split(".");
                        const hours = Number(hStr || 0);
                        const mins = Number(mStr || 0);
                        const durationMinutes = hours * 60 + mins;
                        const isShortTask = durationMinutes < 90;
                        const shouldBottomRightSingleLine = isSingleLine && hasCustomerRef && isShortTask;

                        return (
                          <div
                            className={cn(
                              "z-40 flex min-h-[28px] flex-col items-end gap-0.5 whitespace-nowrap",
                              isInTimeline
                                ? cn(
                                    "absolute right-1",
                                    linesCount === 2 || !shouldBottomRightSingleLine
                                      ? "inset-y-0 justify-center"
                                      : "bottom-[5px] justify-end"
                                  )
                                : cn(
                                    "sticky right-1 ml-auto shrink-0",
                                    shouldBottomRightSingleLine ? "self-end mb-[5px]" : "self-center"
                                  )
                            )}
                          >
                            {hasCheckout && (
                              <div className="flex items-center gap-0.5 leading-none">
                                <span
                                  className={cn(
                                    "font-black leading-none",
                                    checkoutOffDayLabel
                                      ? "text-[11px] text-gray-500 dark:text-gray-400"
                                      : "text-[15px] text-[#257537]"
                                  )}
                                >
                                  ↑
                                </span>
                                <span
                                  className={cn(
                                    "text-[11px] leading-none font-bold",
                                    checkoutOffDayLabel
                                      ? "text-gray-500 dark:text-gray-400"
                                      : "text-[#137537]"
                                  )}
                                >
                                  {(taskWithPendingEdits as any).checkout_time}
                                  {checkoutOffDayLabel ? ` ${checkoutOffDayLabel}` : ""}
                                </span>
                              </div>
                            )}
                            {hasCheckin && (
                              <div className="flex items-center gap-0.5 leading-none">
                                <span
                                  className={cn(
                                    "font-black leading-none",
                                    checkinOffDayLabel
                                      ? "text-[11px] text-gray-500 dark:text-gray-400"
                                      : "text-[15px] text-red-600"
                                  )}
                                >
                                  ↓
                                </span>
                                <span
                                  className={cn(
                                    "text-[11px] leading-none font-bold",
                                    checkinOffDayLabel
                                      ? "text-gray-500 dark:text-gray-400"
                                      : "text-red-600"
                                  )}
                                >
                                  {(taskWithPendingEdits as any).checkin_time}
                                  {checkinOffDayLabel
                                    ? `${(taskWithPendingEdits as any).checkin_time ? " " : ""}${checkinOffDayLabel}`
                                    : ""}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      </>
                    )}
                  </div>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  className="z-[10000] max-w-sm text-base px-3 py-2 pointer-events-none"
                >
                  <div className="flex flex-col items-center gap-2">
                    {timelineViolationShortLabels.length > 0 && (
                      <p className="w-full text-center text-xs font-semibold text-red-600 dark:text-red-400">
                        {timelineViolationShortLabels.join(" · ")}
                      </p>
                    )}
                    {showTriadeBorder && triadeMismatchText && (
                      <p className="w-full text-center text-xs font-semibold text-amber-700 dark:text-amber-300">
                        {triadeMismatchText}
                      </p>
                    )}
                    {missingLogisticsKindMessage && effectiveLogisticsTaskKind == null && (
                      <p className="w-full text-center text-xs font-semibold text-amber-700 dark:text-amber-400">
                        Manca tipologia
                      </p>
                    )}
                    <p className="font-semibold">{cardTooltipAddressLine}</p>
                    {shouldShowTooltipCustomerRef && (task as any).customer_reference && (
                      <p className="text-sm font-bold text-red-500">
                        ({(task as any).customer_reference})
                      </p>
                    )}
                    {shouldShowTooltipTimes &&
                      ((taskWithPendingEdits as any).checkout_time ||
                        (taskWithPendingEdits as any).checkin_time ||
                        checkoutOffDayLabel ||
                        checkinOffDayLabel) && (
                      <div className="flex items-center gap-3 text-sm">
                        {(taskWithPendingEdits as any).checkout_time && (
                          <div
                            className={cn(
                              "flex items-center gap-1",
                              checkoutOffDayLabel && "text-gray-500 dark:text-gray-400"
                            )}
                          >
                            <span className={checkoutOffDayLabel ? "text-gray-500 dark:text-gray-400" : "text-green-500"}>↑</span>
                            <span>{(taskWithPendingEdits as any).checkout_time}</span>
                            {checkoutOffDayLabel && <span>{checkoutOffDayLabel}</span>}
                          </div>
                        )}
                        {((taskWithPendingEdits as any).checkin_time || checkinOffDayLabel) && (
                          <div
                            className={cn(
                              "flex items-center gap-1",
                              checkinOffDayLabel ? "text-gray-500 dark:text-gray-400" : "text-red-500"
                            )}
                          >
                            <span>↓</span>
                            {(taskWithPendingEdits as any).checkin_time && (
                              <span>{(taskWithPendingEdits as any).checkin_time}</span>
                            )}
                            {checkinOffDayLabel && <span>{checkinOffDayLabel}</span>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
              </div>
            </div>
          );
  };

  return (
    <>
      {renderTaskCardContent({
        isDragging: externalIsDragging,
        dragHandleProps: externalDragHandleProps,
      })}
      {noteMenu ? (
        <NoteOperativeQuickMenu
          x={noteMenu.x}
          y={noteMenu.y}
          categories={noteQuickCategories}
          busy={noteMenuBusy}
          onClose={() => {
            if (!noteMenuBusy) setNoteMenu(null);
          }}
          onPick={(categoryId, optionId) => {
            void pickNoteCategory(categoryId, optionId);
          }}
        />
      ) : null}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent
          className={cn(
            "!block min-h-0 overflow-hidden overscroll-none !p-0 !gap-0 max-h-[100dvh] max-w-[100vw]",
            "animate-none data-[state=open]:animate-none data-[state=closed]:animate-none",
            taskDetailsFit.width != null ? "w-auto max-w-none" : isTimelineDetailsDialog
              ? "w-[min(96vw,1280px)] max-w-[1280px]"
              : "sm:max-w-xl"
          )}
          style={
            taskDetailsFit.width != null && taskDetailsFit.height != null
              ? { width: taskDetailsFit.width, height: taskDetailsFit.height }
              : undefined
          }
          onOpenAutoFocus={(e) => e.preventDefault()}
          onWheel={(e) => e.stopPropagation()}
        >
          <div
            className="relative overflow-hidden"
            style={
              taskDetailsFit.width != null && taskDetailsFit.height != null
                ? { width: taskDetailsFit.width, height: taskDetailsFit.height }
                : undefined
            }
          >
          <div
            ref={taskDetailsInnerRef}
            className="grid max-w-none shrink-0 gap-4 p-6 origin-top-left"
            style={{
              width: taskDetailsFit.designWidth ?? (isTimelineDetailsDialog ? "min(96vw, 1280px)" : undefined),
              minWidth: taskDetailsFit.designWidth,
              // zoom (non transform) così il box layout coincide col visivo:
              // overflow:hidden non mangia i click su Blocca in fondo al dialog.
              zoom: taskDetailsFit.scale,
            }}
          >
          <DialogHeader>
            <div className="flex items-center justify-between w-full">
              <Button
                variant="ghost"
                size="icon"
                data-viewer-allow=""
                onClick={handlePrevTask}
                disabled={!canGoPrev}
                className={cn("h-8 w-8", !canGoPrev && "opacity-30 cursor-not-allowed")}
                type="button"
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>

              <DialogTitle className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2 text-center">
                Dettagli Task #{getTaskKey(displayTask)}
                {!isLogisticsDetails && !isHousekeepingDetails && dialogHousekeepingTypeBadge}
                {(displayTask as any).priority && (
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-xs shrink-0",
                      isDisplayPriorityEarlyOut
                        ? "bg-blue-500 text-white border-blue-700"
                        : isDisplayPriorityHigh
                          ? "bg-orange-500 text-white border-orange-700"
                          : "bg-gray-500 text-white border-gray-700"
                    )}
                  >
                    {isDisplayPriorityEarlyOut
                      ? "EO"
                      : isDisplayPriorityHigh
                        ? "HP"
                        : "LP"}
                  </Badge>
                )}
              </DialogTitle>

              <Button
                variant="ghost"
                size="icon"
                data-viewer-allow=""
                onClick={handleNextTask}
                disabled={!canGoNext}
                className={cn("h-8 w-8", !canGoNext && "opacity-30 cursor-not-allowed")}
                type="button"
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
          </DialogHeader>

          {dialogTriadeMismatchText && (
            <div className="flex items-start justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              <div>
                <p className="font-semibold">Livello triade</p>
                <p className="mt-1">{dialogTriadeMismatchText}</p>
              </div>
              {!dialogTriadeIgnored ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-viewer-allow=""
                  className="shrink-0 border-2 border-amber-700 bg-background text-amber-900 hover:bg-background hover:text-amber-900 dark:border-amber-400 dark:text-amber-200 dark:hover:text-amber-200"
                  onClick={() => ignoreTriadeMismatch(effectiveWorkDate)}
                >
                  Ignora
                </Button>
              ) : null}
            </div>
          )}
          {dialogTimelineViolationMessages.length > 0 && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              <p className="font-semibold">Violazioni:</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {dialogTimelineViolationMessages.map((message) => (
                  <li key={`${dialogTaskKey}-${message}`}>{message}</li>
                ))}
              </ul>
            </div>
          )}
          {missingLogisticsKindMessage && effectiveLogisticsTaskKind == null && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="font-semibold">Attenzione</p>
              <p className="mt-1">{missingLogisticsKindMessage}</p>
            </div>
          )}

          <div
            className={cn(
              "mt-3",
              isTimelineDetailsDialog &&
                "grid grid-cols-[minmax(0,3fr)_minmax(0,5fr)] gap-4 items-stretch"
            )}
          >
            {isTimelineDetailsDialog && (
              <div className="flex h-full min-h-0 flex-col gap-6 self-stretch">
                {isTimelineDetailsDialog && (
                  <div className="relative flex min-h-0 flex-1 flex-col rounded-md border border-border bg-muted/20 p-3">
                    <div className="absolute -top-3 left-3 inline-flex items-center gap-1.5 rounded-t-md rounded-b-sm border border-border bg-background px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-foreground shadow-sm">
                      <Truck className="h-3.5 w-3.5 shrink-0" />
                      <span>Dettagli Logistica</span>
                    </div>
                    {dialogLogisticsKindBadgeCorner && (
                      <div className={DIALOG_SECTION_CORNER_BADGE_WRAP_CLASS}>
                        {dialogLogisticsKindBadgeCorner}
                      </div>
                    )}

                    <div className="grid gap-3 pt-2">{logisticsTimelineDetailFields()}</div>
                    {dialogNoteHits.length > 0 ? (
                      <div className="mt-3 flex min-h-0 flex-1 flex-col border-t border-border/70 pt-3">
                        <NoteOperativeTaskPanel
                          hits={dialogNoteHits}
                          onOpen={() => requestOpenNoteOperative(effectiveWorkDate)}
                        />
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="relative rounded-md border border-border bg-muted/20 p-3 flex-none mt-auto">
                  <div className="absolute -top-3 left-3 inline-flex items-center gap-1.5 rounded-t-md rounded-b-sm border border-border bg-background px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-foreground shadow-sm">
                    <User className="h-3.5 w-3.5 shrink-0" />
                    <span>Dettagli Cleaner</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div>
                      <p className="text-sm font-semibold text-muted-foreground">Task assegnato a</p>
                      <Input
                        value={cleanerDetailsAssignedTo}
                        readOnly
                        className={displayInputClass}
                        tabIndex={-1}
                        onFocus={(e) => e.currentTarget.blur()}
                      />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-muted-foreground">Sequenza</p>
                      <Input
                        value={cleanerDetailsSequenceValue}
                        readOnly
                        className={displayInputClass}
                        tabIndex={-1}
                        onFocus={(e) => e.currentTarget.blur()}
                      />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-muted-foreground">Ultimo giorno lavorato</p>
                      <Input
                        value={lastWorkedDisplay.label}
                        readOnly
                        className={copyableInputClass}
                        tabIndex={-1}
                        title={lastWorkedDisplay.written ? `Clicca per copiare · ${lastWorkedDisplay.written}` : "Clicca per copiare"}
                        onFocus={(e) => e.currentTarget.blur()}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (lastWorkedDisplay.label !== "…" && lastWorkedDisplay.label !== "—") {
                            void copyDialogValue(lastWorkedDisplay.written || lastWorkedDisplay.label);
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div
              className={cn(
                isTimelineDetailsDialog
                  ? "relative min-h-0 min-w-0 rounded-md border border-border bg-muted/20 p-3 flex h-full flex-col self-stretch"
                  : "space-y-3"
              )}
            >
            {isTimelineDetailsDialog && (
              <div className="absolute -top-3 left-3 inline-flex items-center gap-1.5 rounded-t-md rounded-b-sm border border-border bg-background px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-foreground shadow-sm">
                <Building2 className="h-3.5 w-3.5 shrink-0" />
                <span>{isLogisticsDetails || isHousekeepingDetails ? "Dettagli Housekeeping" : "Dettagli Task"}</span>
              </div>
            )}
            {(isLogisticsDetails || isHousekeepingDetails) && (
              <div className={DIALOG_SECTION_CORNER_BADGE_WRAP_CLASS}>{dialogHousekeepingCornerTypeBadge}</div>
            )}
            <div
              className={cn(
                isTimelineDetailsDialog && "flex flex-1 flex-col min-h-0 gap-3 pt-2",
                !isTimelineDetailsDialog && "space-y-3"
              )}
            >
              {housekeepingTimelineDetailRows()}
              {!isTimelineDetailsDialog && dialogNoteHits.length > 0 ? (
                <NoteOperativeTaskPanel
                  hits={dialogNoteHits}
                  onOpen={() => requestOpenNoteOperative(effectiveWorkDate)}
                />
              ) : null}
              {isTimelineDetailsDialog && (
                <div className="flex-1 min-h-[1px] shrink-0" aria-hidden="true" />
              )}
            </div>

            {/* Settima riga: Gestione Collaboratori - visibile anche in logistics (senza pulsante aggiunta) */}
            {isInTimeline && (
              <div className="pt-3 border-t mt-3">
                <div
                  className={cn(
                    "flex items-center justify-between mb-2 rounded-md px-2 py-1 transition-colors",
                    hasCollaboration && "cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-900/20"
                  )}
                  role={hasCollaboration ? "button" : undefined}
                  tabIndex={hasCollaboration ? 0 : -1}
                  onClick={() => {
                    if (hasCollaboration) setIsCollaborationDetailsOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (!hasCollaboration) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setIsCollaborationDetailsOpen(true);
                    }
                  }}
                >
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded px-1 py-0.5"
                    )}
                  >
                    <Users className="w-4 h-4 text-indigo-600" />
                    <span className="text-sm font-semibold text-muted-foreground">
                      Collaboratori
                    </span>
                    {/* Lista collaboratori con alias con badge inline */}
                    {taskCollaborators.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 ml-1">
                        {taskCollaborators.map((collab) => (
                          <Badge 
                            key={collab.id} 
                            variant={collab.isPrimary ? "default" : "secondary"}
                            className={cn(
                              "text-[10px] px-1.5 py-0 h-5 flex items-center gap-1",
                              collab.isPrimary && "bg-blue-600 hover:bg-blue-700"
                            )}
                          >
                            {collab.alias || collab.name}
                            {collab.isPrimary && <span className="text-[9px] font-bold">(P)</span>}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {!isLogisticsTimelineDetails &&
                      (displayTask as any).collaborator_count > 1 &&
                      taskCollaborators.length === 0 && (
                      <Badge variant="secondary" className="text-xs">
                        {(displayTask as any).collaborator_count} cleaners
                      </Badge>
                      )}
                  </div>
                  {!isLogisticsTimelineDetails && (
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          openAddCollaboratorDialog();
                        }}
                        disabled={isTaskReadOnly}
                        className="flex items-center gap-1 border-2 border-indigo-300 dark:border-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-900/20"
                      >
                        <UserPlus className="w-3 h-3" />
                        Aggiungi collaboratore
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}


            {/* Ottava riga: Blocco Task - solo nei container */}
            {!isInTimeline && (
              <div className="pt-3 border-t mt-3">
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant={shownDialogLocked ? "destructive" : "outline"}
                    size="sm"
                    onClick={handleToggleLock}
                    disabled={displayTaskReadOnly}
                    className="flex items-center gap-2"
                    data-testid={`lock-task-btn-${dialogTaskKey}`}
                  >
                    {shownDialogLocked ? <Lock className="w-4 h-4" /> : <LockOpen className="w-4 h-4" />}
                    {shownDialogLocked ? "Sblocca" : "Blocca"}
                  </Button>
                  {shownDialogLocked && (
                    <div className="flex-1">
                      <Input
                        type="text"
                        value={shownDialogLockedReason}
                        onChange={(e) => {
                          const nextReason = e.target.value;
                          setDialogLockTaskKey(dialogTaskKey);
                          setDialogIsLocked(true);
                          setDialogLockedReason(nextReason);
                          dialogLockedReasonRef.current = nextReason;
                        }}
                        onBlur={() => handleSaveLockedReason({ stopPropagation: () => {} } as any)}
                        disabled={displayTaskReadOnly}
                        placeholder="Motivo del blocco..."
                        className="text-sm"
                        data-testid={`lock-reason-input-${dialogTaskKey}`}
                      />
                    </div>
                  )}
                </div>
                {shownDialogLocked && (
                  <p className="text-xs text-red-600 mt-1">
                    Questa task non può essere assegnata o trascinata
                  </p>
                )}
              </div>
            )}

            {/* Pulsante Salva Modifiche */}
            {editingFields.size > 0 && !isHousekeepingFieldsReadOnly && (
              <div className="pt-4 border-t mt-4 flex gap-2">
                <Button
                  onClick={handleSaveChanges}
                  disabled={isSaving}
                  className="flex-1"
                >
                  <Save className="w-4 h-4 mr-2" />
                  {isSaving ? "Salvataggio..." : "Salva Modifiche"}
                </Button>
                <Button
                  onClick={() => {
                    setEditingFields(new Set());
                    // Ripristina i valori originali
                    setEditedCheckoutDate((displayTask as any).checkout_date || "");
                    setEditedCheckoutTime((displayTask as any).checkout_time || "");
                    setEditedCheckinDate((displayTask as any).checkin_date || "");
                    setEditedCheckinTime((displayTask as any).checkin_time || "");
                    const duration = displayTask.duration || "0.0";
                    const [hours, mins] = duration.split('.').map(Number);
                    const totalMinutes = (hours || 0) * 60 + (mins || 0);
                    setEditedDuration(totalMinutes.toString());
                    setEditedPaxIn(String((displayTask as any).pax_in || 0));
                    setEditedOperationId(String((displayTask as any).operation_id || ""));
                  }}
                  variant="outline"
                >
                  Annulla
                </Button>
              </div>
            )}

            </div>

          </div>
          </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog a scomparsa: dettagli collaborazione */}
      <Dialog open={isCollaborationDetailsOpen} onOpenChange={setIsCollaborationDetailsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-600" />
              Dettagli collaborazione
            </DialogTitle>
            <DialogDescription>
              Informazioni della collaborazione per la task <strong>#{getTaskKey(displayTask)}</strong>.
            </DialogDescription>
          </DialogHeader>
          {hasCollaboration ? (
            <div className="text-sm text-muted-foreground mt-2 p-3 bg-indigo-50 dark:bg-indigo-900/20 rounded border border-indigo-300 dark:border-indigo-700">
              <div className="flex items-center gap-2 mb-2">
                <Users className="w-4 h-4 text-indigo-600" />
                <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                  Collaborazione ({(displayTask as any).collaborator_count} cleaners)
                </span>
              </div>
              <p>
                <strong>Durata originale:</strong>{" "}
                {formatCleaningHours(
                  collaborationTotals?.baseCleaningTime || getTotalCleaningMinutes(displayTask)
                )}{" "}
                ore
              </p>
              {hasCollaborationShares && (
                <p>
                  <strong>Durata distribuita:</strong>{" "}
                  {formatCleaningHours(collaborationTotals!.assignedTotalMinutes)} ore
                  {collaborationTotals!.assignedTotalMinutes !==
                    collaborationTotals!.baseCleaningTime && (
                    <span className="ml-1 text-xs">(somma delle quote)</span>
                  )}
                </p>
              )}

              {/* Quote dei singoli collaboratori: modificabili una per una */}
              {hasCollaborationShares && (
                <div className="mt-2 space-y-1">
                  {taskCollaborators.map((collab: any) => (
                    <div key={collab.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {collab.alias || `Cleaner ${collab.id}`}
                        {collab.isPrimary && (
                          <span className="ml-1 text-blue-600 font-semibold text-xs">(P)</span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={isHousekeepingFieldsReadOnly}
                        onClick={() => handleOpenShareDialog(collab)}
                        className={cn(
                          "flex items-center gap-1 rounded px-1 font-semibold",
                          isHousekeepingFieldsReadOnly
                            ? "cursor-default"
                            : "cursor-pointer hover:underline",
                          hasManualCleaningSplit(displayTask) && manualValueClass
                        )}
                      >
                        {formatCleaningHours(collab.cleaningTime)} ore
                        {!isHousekeepingFieldsReadOnly && <Pencil className="w-3 h-3 opacity-60" />}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {collaborationTotals?.hasManualSplit && (
                <p className="text-xs mt-2">
                  Quote sbilanciate a mano: non vengono più divise in parti uguali. Aggiungere o
                  togliere un collaboratore le riporta alla divisione equa.
                </p>
              )}
              {!collaborationTotals?.hasManualSplit && hasManualCleaningTime(displayTask) && (
                <p className="text-xs mt-2">
                  Durata impostata a mano in WASS: i refresh ADAM non la sovrascrivono.
                </p>
              )}
              {(displayTask as any).is_primary && (
                <p className="text-blue-600 font-semibold mt-1">Questo cleaner è il Primary</p>
              )}
              {!isTaskReadOnly && (
                <Button
                  variant="destructive"
                  size="sm"
                  className="mt-3 w-full flex items-center justify-center gap-2"
                  onClick={() => {
                    setIsCollaborationDetailsOpen(false);
                    setShowDissolveDialog(true);
                  }}
                  disabled={isDissolvingCollaboration}
                >
                  <Trash2 className="w-4 h-4" />
                  {isDissolvingCollaboration ? "Rimozione..." : "Rimuovi collaborazione"}
                </Button>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground mt-2">Nessuna collaborazione attiva per questa task.</p>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog quota del singolo collaboratore - solo WASS, non inviata ad ADAM */}
      <Dialog
        open={shareDialogCleaner != null}
        onOpenChange={(open) => !open && setShareDialogCleaner(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Durata di {shareDialogCleaner?.alias || "questo cleaner"}
            </DialogTitle>
            <DialogDescription>
              Quanto lavora questo collaboratore su questa task. Gli altri collaboratori non
              vengono toccati: la durata distribuita diventa la somma delle quote.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <HourMinuteDurationFields
              hours={editingShareHours}
              minutes={editingShareMinutes}
              onHoursChange={setEditingShareHours}
              onMinutesChange={setEditingShareMinutes}
              onSubmit={handleSaveCollaboratorShare}
            />
            <p className="text-xs text-indigo-600 dark:text-indigo-400">
              {(() => {
                const next = hourMinuteFieldsToMinutes(editingShareHours, editingShareMinutes);
                const others = taskCollaborators
                  .filter((c: any) => Number(c.id) !== Number(shareDialogCleaner?.id))
                  .reduce((sum: number, c: any) => sum + (Number(c.cleaningTime) || 0), 0);
                if (next == null || next <= 0) {
                  return "Gli altri collaboratori mantengono la loro quota attuale.";
                }
                return `Durata distribuita: ${formatCleaningHours(others + next)} ore in totale.`;
              })()}
            </p>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              onClick={() => setShareDialogCleaner(null)}
              disabled={isSavingShare}
            >
              Annulla
            </Button>
            <Button onClick={handleSaveCollaboratorShare} disabled={isSavingShare}>
              {isSavingShare ? "Salvataggio..." : "Salva"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={scheduleDialogOpen} onOpenChange={(open) => !open && setScheduleDialogOpen(false)}>
        <DialogContent className="sm:max-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica orario
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Puoi spostare l'orario in avanti. Non può iniziare prima del checkout o dell'arrivo dal task precedente. Resta su WASS e non viene inviato ad ADAM.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">Start Time</label>
              <Input
                type="time"
                value={editingScheduleStart}
                min={scheduleFloor.minStartMinutes == null ? undefined : minutesToScheduleClock(scheduleFloor.minStartMinutes)}
                onChange={(e) => setEditingScheduleStart(e.target.value)}
                className="w-full"
                autoFocus
              />
              {scheduleFloor.minStartMinutes != null && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Minimo {minutesToScheduleClock(scheduleFloor.minStartMinutes)}
                </p>
              )}
            </div>
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">End Time</label>
              <Input
                type="time"
                value={editingScheduleEnd}
                min={scheduleFloor.minEndMinutes == null ? undefined : minutesToScheduleClock(scheduleFloor.minEndMinutes)}
                onChange={(e) => setEditingScheduleEnd(e.target.value)}
                className="w-full"
              />
              {scheduleFloor.minEndMinutes != null && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Minimo {minutesToScheduleClock(scheduleFloor.minEndMinutes)}
                </p>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <div className="mr-auto flex flex-wrap gap-2">
              {hasManualSchedule(displayTask) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => saveReadonlySchedule(true)}
                  disabled={isSavingSchedule}
                  className="border-2 border-custom-blue"
                >
                  Ripristina orario calcolato
                </Button>
              )}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setScheduleDialogOpen(false)}
              disabled={isSavingSchedule}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => saveReadonlySchedule(false)}
              disabled={isSavingSchedule}
              className="border-2 border-custom-blue"
            >
              {isSavingSchedule ? (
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

      {/* Dialog Modifica Durata pulizia - solo WASS, non inviata ad ADAM */}
      <Dialog open={durationDialogOpen} onOpenChange={(open) => !open && setDurationDialogOpen(false)}>
        <DialogContent className="sm:max-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Durata pulizia
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Inserisci la durata dell'appartamento in ore e minuti. Il valore resta solo su WASS.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <HourMinuteDurationFields
              hours={editingDurationHours}
              minutes={editingDurationMinutes}
              onHoursChange={setEditingDurationHours}
              onMinutesChange={setEditingDurationMinutes}
              onSubmit={handleSaveDuration}
            />
            {hasCollaboration && (
              <p className="text-xs text-indigo-600 dark:text-indigo-400">
                {(() => {
                  const total = hourMinuteFieldsToMinutes(editingDurationHours, editingDurationMinutes);
                  const count = getCollaboratorCount(displayTask);
                  if (total == null || total <= 0) {
                    return `Durata divisa fra i ${count} cleaner in collaborazione. Non verrà più presa da ADAM.`;
                  }
                  const perCleaner = splitCleaningTimeAcrossCollaborators(total, count);
                  const resplitWarning = collaborationTotals?.hasManualSplit
                    ? " Le quote sbilanciate a mano tornano alla divisione equa."
                    : "";
                  return `${formatCleaningHours(total)} ore in totale → ${formatCleaningHours(perCleaner)} ore a testa su ${count} cleaner. Non verrà più presa da ADAM.${resplitWarning}`;
                })()}
              </p>
            )}
            {!hasCollaboration && hasManualCleaningTime(displayTask) && (
              <p className="text-xs text-muted-foreground">
                Durata già impostata in WASS: i refresh ADAM non la sovrascrivono.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDurationDialogOpen(false)}
              disabled={isSavingDuration}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveDuration}
              disabled={isSavingDuration}
              className="border-2 border-custom-blue"
            >
              {isSavingDuration ? (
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

      {/* Dialog Modifica Pax-In - stesso stile di Alias/Start Time in Dettagli Cleaner */}
      <Dialog open={paxInDialogOpen} onOpenChange={(open) => !open && setPaxInDialogOpen(false)}>
        <DialogContent className="sm:max-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Pax-In
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Inserisci il numero di ospiti (Pax-In).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">
                Nuovo Pax-In
              </label>
              <Input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={editingPaxInInDialog}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "");
                  setEditingPaxInInDialog(v);
                }}
                placeholder="0"
                className="w-full"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSavePaxIn();
                }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPaxInDialogOpen(false)}
              disabled={isSavingPaxIn}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSavePaxIn}
              disabled={isSavingPaxIn}
              className="border-2 border-custom-blue"
            >
              {isSavingPaxIn ? (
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

      <Dialog open={customerNoteDialogOpen} onOpenChange={(open) => !open && setCustomerNoteDialogOpen(false)}>
        <DialogContent className="sm:max-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Note del cliente
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Inserisci le note del cliente.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">
                Note del cliente
              </label>
              <Textarea
                value={editingCustomerNoteInDialog}
                onChange={(e) => setEditingCustomerNoteInDialog(e.target.value)}
                placeholder="Inserisci le note..."
                className="w-full min-h-[120px]"
                autoFocus
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCustomerNoteDialogOpen(false)}
              disabled={isSavingCustomerNote}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveCustomerNote}
              disabled={isSavingCustomerNote}
              className="border-2 border-custom-blue"
            >
              {isSavingCustomerNote ? (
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

      {/* Dialog Modifica Check-out - stesso stile di Pax-In */}
      <Dialog open={checkoutDialogOpen} onOpenChange={(open) => !open && setCheckoutDialogOpen(false)}>
        <DialogContent
          className="sm:max-w-md"
          onPointerDownOutside={preventDialogDismissForPortals}
          onInteractOutside={preventDialogDismissForPortals}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Check-out
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Inserisci data e orario di check-out.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">Data</label>
              <Popover open={checkoutDatePickerOpen} onOpenChange={setCheckoutDatePickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-start text-left font-normal"
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {editingCheckoutDateInDialog
                      ? format(editingCheckoutDateInDialog.length === 10 ? parseISO(editingCheckoutDateInDialog) : new Date(editingCheckoutDateInDialog), "EEEE d MMMM yyyy", { locale: it })
                      : "Seleziona data"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="z-[200] w-auto p-2" align="start">
                  <CalendarPicker
                    mode="single"
                    selected={editingCheckoutDateInDialog ? (editingCheckoutDateInDialog.length === 10 ? parseISO(editingCheckoutDateInDialog) : new Date(editingCheckoutDateInDialog)) : undefined}
                    onSelect={(d) => {
                      if (!d) return;
                      setEditingCheckoutDateInDialog(format(d, "yyyy-MM-dd"));
                      setCheckoutDatePickerOpen(false);
                    }}
                    locale={it}
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">Orario</label>
              <div className="flex gap-2">
                <Select
                  value={(editingCheckoutTimeInDialog || "00:00").split(":")[0]}
                  onValueChange={(hour) => {
                    const [, m] = (editingCheckoutTimeInDialog || "00:00").split(":");
                    setEditingCheckoutTimeInDialog(`${hour}:${m || "00"}`);
                  }}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder="Ora" />
                  </SelectTrigger>
                  <SelectContent side="bottom" className="max-h-60">
                    {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map((h) => (
                      <SelectItem key={h} value={h}>{h}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={(editingCheckoutTimeInDialog || "00:00").split(":")[1] || "00"}
                  onValueChange={(minute) => {
                    const [h] = (editingCheckoutTimeInDialog || "00:00").split(":");
                    setEditingCheckoutTimeInDialog(`${h || "00"}:${minute}`);
                  }}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder="Min" />
                  </SelectTrigger>
                  <SelectContent side="bottom" className="max-h-60">
                    {Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0")).map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCheckoutDialogOpen(false)}
              disabled={isSavingCheckout}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveCheckout}
              disabled={isSavingCheckout}
              className="border-2 border-custom-blue"
            >
              {isSavingCheckout ? (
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

      {/* Dialog Modifica Check-in - stesso stile di Pax-In */}
      <Dialog open={checkinDialogOpen} onOpenChange={(open) => !open && setCheckinDialogOpen(false)}>
        <DialogContent
          className="sm:max-w-md"
          onPointerDownOutside={preventDialogDismissForPortals}
          onInteractOutside={preventDialogDismissForPortals}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Check-in
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Inserisci data e orario di check-in.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">Data</label>
              <Popover open={checkinDatePickerOpen} onOpenChange={setCheckinDatePickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-start text-left font-normal"
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {editingCheckinDateInDialog
                      ? format(editingCheckinDateInDialog.length === 10 ? parseISO(editingCheckinDateInDialog) : new Date(editingCheckinDateInDialog), "EEEE d MMMM yyyy", { locale: it })
                      : "Seleziona data"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="z-[200] w-auto p-2" align="start">
                  <CalendarPicker
                    mode="single"
                    selected={editingCheckinDateInDialog ? (editingCheckinDateInDialog.length === 10 ? parseISO(editingCheckinDateInDialog) : new Date(editingCheckinDateInDialog)) : undefined}
                    onSelect={(d) => {
                      if (!d) return;
                      setEditingCheckinDateInDialog(format(d, "yyyy-MM-dd"));
                      setCheckinDatePickerOpen(false);
                    }}
                    locale={it}
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">Orario</label>
              <div className="flex gap-2">
                <Select
                  value={(editingCheckinTimeInDialog || "00:00").split(":")[0]}
                  onValueChange={(hour) => {
                    const [, m] = (editingCheckinTimeInDialog || "00:00").split(":");
                    setEditingCheckinTimeInDialog(`${hour}:${m || "00"}`);
                  }}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder="Ora" />
                  </SelectTrigger>
                  <SelectContent side="bottom" className="max-h-60">
                    {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map((h) => (
                      <SelectItem key={h} value={h}>{h}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={(editingCheckinTimeInDialog || "00:00").split(":")[1] || "00"}
                  onValueChange={(minute) => {
                    const [h] = (editingCheckinTimeInDialog || "00:00").split(":");
                    setEditingCheckinTimeInDialog(`${h || "00"}:${minute}`);
                  }}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder="Min" />
                  </SelectTrigger>
                  <SelectContent side="bottom" className="max-h-60">
                    {Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0")).map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCheckinDialogOpen(false)}
              disabled={isSavingCheckin}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveCheckin}
              disabled={isSavingCheckin}
              className="border-2 border-custom-blue"
            >
              {isSavingCheckin ? (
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

      {/* Dialog scelta / modifica tipologia logistica */}
      <LogisticsKindPickerDialog
        open={logisticsKindPickerOpen}
        onOpenChange={setLogisticsKindPickerOpen}
        taskLabel={`#${getTaskKey(displayTask)}`}
        onSelect={handleSelectLogisticsKind}
        isSaving={isSavingLogisticsKind}
        currentKind={effectiveLogisticsTaskKind}
      />

      {/* Dialog Modifica Tipologia intervento - stesso stile di Pax-In / Check-out / Check-in */}
      <Dialog open={operationDialogOpen} onOpenChange={(open) => !open && setOperationDialogOpen(false)}>
        <DialogContent
          className="sm:max-w-md"
          onPointerDownOutside={preventDialogDismissForPortals}
          onInteractOutside={preventDialogDismissForPortals}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="w-5 h-5 text-custom-blue" />
              Modifica Tipologia intervento
            </DialogTitle>
            <DialogDescription>
              Task <strong>#{getTaskKey(displayTask)}</strong> — Seleziona la tipologia di intervento.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <label className="text-sm font-semibold text-muted-foreground mb-2 block">
                Tipologia intervento
              </label>
              <Select
                value={editingOperationIdInDialog}
                onValueChange={setEditingOperationIdInDialog}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Seleziona operazione" />
                </SelectTrigger>
                <SelectContent side="bottom" className="max-h-44">
                  <SelectItem value="none">— Nessuna operazione —</SelectItem>
                  {selectableOperations.map((op) => (
                    <SelectItem key={op.id} value={String(op.id)}>
                      {op.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOperationDialogOpen(false)}
              disabled={isSavingOperation}
              className="border-2 border-custom-blue"
            >
              Annulla
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveOperation}
              disabled={isSavingOperation}
              className="border-2 border-custom-blue"
            >
              {isSavingOperation ? (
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

      {/* Dialog di conferma per dissoluzione collaborazione */}
      <AlertDialog open={showDissolveDialog} onOpenChange={setShowDissolveDialog}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <Trash2 className="w-5 h-5" />
              Conferma Rimozione Collaborazione
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                <p className="text-base text-foreground font-semibold mb-3">
                  La collaborazione verrà rimossa e la task tornerà nei containers con la durata originale.
                </p>
                <div className="bg-indigo-50 dark:bg-indigo-900/20 rounded p-3 mb-3 text-sm">
                  <p>
                    <strong>Durata al rientro:</strong>{" "}
                    {formatCleaningHours(
                      collaborationTotals?.baseCleaningTime ||
                        getTotalCleaningMinutes(displayTask)
                    )}{" "}
                    ore
                  </p>
                  {collaborationTotals?.hasManualSplit && (
                    <p className="text-xs">
                      Lo sbilanciamento delle quote va perso: la task torna con la sua durata
                      originale.
                    </p>
                  )}
                  <p><strong>Cleaners coinvolti:</strong> {(displayTask as any).collaborator_count || 0}</p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => setShowDissolveDialog(false)}
              className="border-2 border-indigo-300 dark:border-indigo-700"
              disabled={isDissolvingCollaboration}
            >
              Annulla
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                const workDate = effectiveWorkDate;
                const taskId = (displayTask as any).task_id || displayTask.id;
                
                setIsDissolvingCollaboration(true);
                
                try {
                  const response = await fetch(`/api/tasks/${taskId}/collaborators/dissolve`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ date: workDate })
                  });
                  
                  const result = await response.json();
                  
                  if (result.success) {
                    toast({
                      title: "Collaborazione rimossa",
                      description: `Task ${result.logisticCode} riportata in ${result.priority} con durata ${result.originalDuration} min`,
                    });
                    setShowDissolveDialog(false);
                    openTaskDialogId = `task:${String(taskId)}`;
                    window.dispatchEvent(new CustomEvent('refresh-assignments'));
                  } else {
                    toast({
                      title: "Errore",
                      description: result.error || "Impossibile rimuovere la collaborazione",
                      variant: "destructive"
                    });
                  }
                } catch (error: any) {
                  toast({
                    title: "Errore",
                    description: error.message || "Errore nella rimozione della collaborazione",
                    variant: "destructive"
                  });
                } finally {
                  setIsDissolvingCollaboration(false);
                }
              }}
              disabled={isDissolvingCollaboration}
              className="bg-background hover:bg-accent text-foreground border-2 border-indigo-300 dark:border-indigo-700 shadow-sm"
            >
              {isDissolvingCollaboration ? "Rimozione..." : "Conferma Rimozione"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog per selezione collaboratori */}
      <CleanerSelectorDialog
        isOpen={isCleanerSelectorOpen}
        onClose={() => setIsCleanerSelectorOpen(false)}
        onConfirm={handleCollaboratorSelection}
        excludeCleanerId={(displayTask as any).cleaner_id || (displayTask as any).assignedCleaner}
        excludeCleanerIds={taskCollaborators.map((c: any) => Number(c.id)).filter((id: number) => Number.isFinite(id))}
        workDate={effectiveWorkDate}
        title="Aggiungi Collaboratori"
        description="Seleziona uno o più cleaners da aggiungere come collaboratori a questa task"
        confirmLabel="Aggiungi"
        baseCleaningTime={(() => {
          const currentCount = (displayTask as any).collaborator_count || 1;
          let baseTime = (displayTask as any).base_cleaning_time;
          if (!baseTime) {
            const durationStr = displayTask.duration || "0.0";
            const [h, m] = durationStr.split('.').map(Number);
            baseTime = ((h || 0) * 60 + (m || 0)) * currentCount;
          }
          return baseTime;
        })()}
        existingCollaboratorCount={(displayTask as any).collaborator_count || 1}
        preselectedCleanerIds={[]}
        primaryCleanerId={
          (() => {
            const p = taskCollaborators.find((c: any) => Boolean(c?.isPrimary));
            return p ? Number(p.id) : null;
          })()
        }
        isLoading={isCollaboratorLoading}
      />
    </>
  );
}