import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { getStoredUser, getStoredUserRole, isLogisticaRole } from "@/lib/auth-role";
import { addDays, format, startOfDay } from "date-fns";
import { it } from "date-fns/locale";
import { Bold, CalendarIcon, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Clock, Cloud, Eraser, FileText, GripVertical, Italic, Loader2, Package, Pencil, Pin, PinOff, Plus, Star, Trash2, Underline, X } from "lucide-react";
import { NOTE_RICH_COLORS, noteRichTextFromPaste, noteRichTextHtml, noteRichTextIsEmpty, sanitizeNoteHtml, stripNoteRichText, type NoteRichColorId } from "@shared/note-rich-text";
import { HANDOVER_NOTICE_COLORS, parseHandoverNoticeColor, type HandoverNoticeColor } from "@shared/handover-notice-color";
import { useToast } from "@/hooks/use-toast";
import { usePassaggioConsegneEnabled } from "@/lib/passaggio-consegne-enabled";
import { noteOperativeOpenDate, useNoteOperativeOpenToken } from "@/lib/note-operative-open";
import {
  NOTE_OPERATIVE_DOCK_MAX_PX,
  NOTE_OPERATIVE_DOCK_MIN_HEIGHT_PX,
  NOTE_OPERATIVE_DOCK_MIN_PX,
  defaultNoteOperativeDockHeight,
  readNoteOperativeDockHeight,
  readNoteOperativeDockWidth,
  registerNoteOperativeDockHost,
  setNoteOperativeLayout,
  setNoteOperativeOpen,
  useNoteOperativeDockHost,
  useNoteOperativeDockVisible,
  useNoteOperativeLayout,
  useNoteOperativeOpen,
  useNoteOperativeWideEnough,
  writeNoteOperativeDockHeight,
  writeNoteOperativeDockWidth,
} from "@/lib/note-operative-layout";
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
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { noteCategoryTone, noteChoiceChipClass, noteChoiceShowsBilling, noteDeadlineChipClass, noteIndexChipLabel, noteSuspendedTone, SUSPENDED_NOTES_CATEGORY_ID } from "@/lib/note-operative-tone";
import { cn } from "@/lib/utils";

type CatalogMaterial = { id: number; name: string; deletable?: boolean };

type PackageItem = { materialId: number; name: string; quantity: number };

type MaterialPackage = { id: number; name: string; deletable?: boolean; items: PackageItem[] };

type MaterialLine = {
  fieldId: number;
  materialId: number | null;
  packageId: number | null;
  name: string;
  quantity: number;
};

type HandoverOption = { id: number; label: string };

type HandoverField = {
  id: number;
  label: string;
  kind: "text" | "long_text" | "adam_code" | "street" | "time" | "yes_no" | "choice" | "materials";
  required: boolean;
  visibleWhenOptionId: number | null;
  options: HandoverOption[];
};

type HandoverEntry = {
  id?: number;
  key: string;
  customerName: string;
  values: Record<string, string>;
  materials: MaterialLine[];
};

type HandoverCategory = {
  id: number;
  name: string;
  dayOnly: boolean;
  fields: HandoverField[];
  entries: HandoverEntry[];
};

type SuspendedPriority = "base" | "importante" | "urgente";

type HandoverSuspendedNote = {
  id?: number;
  key: string;
  title: string;
  notes: string;
  customerName: string;
  adamCode: string;
  addressClient: string;
  priority: SuspendedPriority;
  pinned: boolean;
  sortOrder: number;
  requestedDate: string;
  completedDate: string | null;
  done: boolean;
};

type HandoverNotice = {
  id?: number;
  key: string;
  title: string;
  body: string;
  color: HandoverNoticeColor;
  sortOrder: number;
};

const NOTICE_COLOR_TONE: Record<HandoverNoticeColor, {
  box: string;
  header: string;
  title: string;
  body: string;
  icon: string;
  line: string;
  swatch: string;
  label: string;
}> = {
  giallo: {
    box: "border-yellow-500 bg-yellow-50 dark:border-yellow-400 dark:bg-yellow-950/40",
    header: "bg-yellow-100 dark:bg-yellow-950/70",
    title: "text-yellow-900 dark:text-yellow-100",
    body: "text-yellow-950 dark:text-yellow-50",
    icon: "text-yellow-800 hover:bg-yellow-200 dark:text-yellow-200 dark:hover:bg-yellow-900",
    line: "border-yellow-300 dark:border-yellow-800",
    swatch: "#eab308",
    label: "Giallo",
  },
  rosso: {
    box: "border-red-500 bg-red-50 dark:border-red-400 dark:bg-red-950/40",
    header: "bg-red-100 dark:bg-red-950/70",
    title: "text-red-900 dark:text-red-100",
    body: "text-red-950 dark:text-red-50",
    icon: "text-red-800 hover:bg-red-200 dark:text-red-200 dark:hover:bg-red-900",
    line: "border-red-300 dark:border-red-800",
    swatch: "#ef4444",
    label: "Rosso",
  },
  arancio: {
    box: "border-orange-500 bg-orange-50 dark:border-orange-400 dark:bg-orange-950/40",
    header: "bg-orange-100 dark:bg-orange-950/70",
    title: "text-orange-900 dark:text-orange-100",
    body: "text-orange-950 dark:text-orange-50",
    icon: "text-orange-800 hover:bg-orange-200 dark:text-orange-200 dark:hover:bg-orange-900",
    line: "border-orange-300 dark:border-orange-800",
    swatch: "#f97316",
    label: "Arancio",
  },
  blu: {
    box: "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40",
    header: "bg-blue-100 dark:bg-blue-950/70",
    title: "text-blue-900 dark:text-blue-100",
    body: "text-blue-950 dark:text-blue-50",
    icon: "text-blue-800 hover:bg-blue-200 dark:text-blue-200 dark:hover:bg-blue-900",
    line: "border-blue-300 dark:border-blue-800",
    swatch: "#2563eb",
    label: "Blu",
  },
  verde: {
    box: "border-green-600 bg-green-50 dark:border-green-400 dark:bg-green-950/40",
    header: "bg-green-100 dark:bg-green-950/70",
    title: "text-green-900 dark:text-green-100",
    body: "text-green-950 dark:text-green-50",
    icon: "text-green-800 hover:bg-green-200 dark:text-green-200 dark:hover:bg-green-900",
    line: "border-green-300 dark:border-green-800",
    swatch: "#16a34a",
    label: "Verde",
  },
  viola: {
    box: "border-purple-600 bg-purple-50 dark:border-purple-400 dark:bg-purple-950/40",
    header: "bg-purple-100 dark:bg-purple-950/70",
    title: "text-purple-900 dark:text-purple-100",
    body: "text-purple-950 dark:text-purple-50",
    icon: "text-purple-800 hover:bg-purple-200 dark:text-purple-200 dark:hover:bg-purple-900",
    line: "border-purple-300 dark:border-purple-800",
    swatch: "#7c3aed",
    label: "Viola",
  },
};

type HandoverDoc = {
  date: string;
  title: string;
  maxExtraCategories: number;
  materials: CatalogMaterial[];
  packages: MaterialPackage[];
  categories: HandoverCategory[];
  suspendedNotes?: HandoverSuspendedNote[];
  suspendedHistory?: HandoverSuspendedNote[];
  notices?: HandoverNotice[];
};

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function sameMaterial(line: MaterialLine, materialId: number | null, name: string): boolean {
  if (line.packageId != null) return false;
  if (materialId != null && line.materialId === materialId) return true;
  return line.materialId == null && line.name.trim().toLocaleLowerCase("it") === name.trim().toLocaleLowerCase("it");
}

function packageItemLabel(item: PackageItem): string {
  return item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name;
}

function PackageContents({ items, children }: { items: PackageItem[]; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" className="z-[60] max-w-xs px-3 py-2 text-left">
        {items.length === 0 ? (
          <p>Nessun materiale</p>
        ) : (
          <ul className="space-y-0.5">
            {items.map((item) => (
              <li key={item.materialId}>{packageItemLabel(item)}</li>
            ))}
          </ul>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

function isFieldVisible(field: HandoverField, entry: HandoverEntry, fields: HandoverField[]): boolean {
  if (field.visibleWhenOptionId == null) return true;
  const owner = fields.find((item) => item.options.some((option) => option.id === field.visibleWhenOptionId));
  if (!owner) return true;
  const selected = owner.options.find((option) => String(option.id) === (entry.values[String(owner.id)] ?? ""));
  if (!selected) return false;
  if (field.kind === "yes_no") return noteChoiceShowsBilling(selected.label);
  return selected.id === field.visibleWhenOptionId;
}

function MaterialTag({
  label,
  value,
  onChange,
  onRemove,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  onRemove?: () => void;
}) {
  if (value <= 0) {
    return (
      <span className="inline-flex h-8 items-center rounded-full border border-border bg-background text-sm text-muted-foreground">
        <button type="button" className="h-8 px-3 hover:text-foreground" onClick={() => onChange(1)}>
          {label}
        </button>
        {onRemove ? (
          <button
            type="button"
            className="h-8 w-7 text-base leading-none hover:text-foreground"
            aria-label={`Togli ${label} dall'elenco`}
            onClick={onRemove}
          >
            ×
          </button>
        ) : null}
      </span>
    );
  }
  return (
    <span className="inline-flex h-8 items-center rounded-full border border-custom-blue bg-background pl-3 text-sm text-foreground">
      {label}
      <button type="button" className="h-8 w-7 text-base leading-none" aria-label="Diminuisci" onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="min-w-4 text-center text-sm tabular-nums">{value}</span>
      <button type="button" className="h-8 w-7 pr-1 text-base leading-none" aria-label="Aumenta" onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

function MaterialPicker({
  fieldId,
  catalog,
  packages,
  selected,
  onChange,
  onRemoveCatalog,
  onCreatePackage,
  onUpdatePackage,
  onRemovePackage,
}: {
  fieldId: number;
  catalog: CatalogMaterial[];
  packages: MaterialPackage[];
  selected: MaterialLine[];
  onChange: (next: MaterialLine[]) => void;
  onRemoveCatalog?: (materialId: number) => void;
  onCreatePackage?: (name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onUpdatePackage?: (packageId: number, name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onRemovePackage?: (packageId: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);
  const [packageName, setPackageName] = useState("");
  const [packageQty, setPackageQty] = useState<Record<number, number>>({});
  const [savingPackage, setSavingPackage] = useState(false);
  const lines = selected.filter((line) => line.fieldId === fieldId);
  const chosen = lines
    .filter((line) => line.quantity > 0)
    .map((line) => {
      const pack = line.packageId != null ? packages.find((item) => item.id === line.packageId) : undefined;
      const name = pack?.name ?? line.name;
      return {
        key: line.packageId != null ? `p-${line.packageId}` : line.materialId != null ? `m-${line.materialId}` : `n-${line.name}`,
        label: line.quantity > 1 ? `${name} × ${line.quantity}` : name,
        name,
        items: pack?.items ?? null,
        remove: () => {
          if (line.packageId != null) {
            if (pack) setPackageQuantity(pack, 0);
            else onChange(selected.filter((item) => item.fieldId !== fieldId || item.packageId !== line.packageId));
            return;
          }
          setQuantity(line.materialId, line.name, 0);
        },
      };
    });

  const quantityFor = (materialId: number | null, name: string) =>
    lines.find((line) => sameMaterial(line, materialId, name))?.quantity ?? 0;

  const setQuantity = (materialId: number | null, name: string, quantity: number) => {
    const others = selected.filter((line) => line.fieldId !== fieldId || !sameMaterial(line, materialId, name));
    if (quantity <= 0) {
      onChange(others);
      return;
    }
    onChange([...others, { fieldId, materialId, packageId: null, name, quantity }]);
  };

  const addCustom = () => {
    const name = draftName.trim();
    if (!name) return;
    const known = catalog.find((item) => item.name.toLocaleLowerCase("it") === name.toLocaleLowerCase("it"));
    const materialId = known?.id ?? null;
    const label = known?.name ?? name;
    setQuantity(materialId, label, quantityFor(materialId, label) + 1);
    setDraftName("");
  };

  const extras = lines.filter(
    (line) => line.packageId == null && (line.materialId == null || !catalog.some((item) => item.id === line.materialId)),
  );
  const packageItems = catalog
    .map((item) => ({ materialId: item.id, quantity: packageQty[item.id] ?? 0 }))
    .filter((item) => item.quantity >= 1);

  const resetPackageForm = () => {
    setComposing(false);
    setEditingId(null);
    setPackageName("");
    setPackageQty({});
  };

  const packageQuantity = (packageId: number) => lines.find((line) => line.packageId === packageId)?.quantity ?? 0;

  const setPackageQuantity = (pack: MaterialPackage, quantity: number) => {
    const others = selected.filter((line) => line.fieldId !== fieldId || line.packageId !== pack.id);
    if (quantity <= 0) {
      onChange(others);
      return;
    }
    onChange([...others, { fieldId, materialId: null, packageId: pack.id, name: pack.name, quantity }]);
  };

  const startEdit = (pack: MaterialPackage) => {
    const qty: Record<number, number> = {};
    for (const item of pack.items) qty[item.materialId] = item.quantity;
    setComposing(false);
    setEditingId(pack.id);
    setPackageName(pack.name);
    setPackageQty(qty);
  };

  const submitPackage = async () => {
    const name = packageName.trim();
    if (!name) return;
    setSavingPackage(true);
    try {
      if (editingId != null) {
        if (!onUpdatePackage) return;
        await onUpdatePackage(editingId, name, packageItems);
      } else {
        if (!onCreatePackage) return;
        await onCreatePackage(name, packageItems);
      }
      resetPackageForm();
    } finally {
      setSavingPackage(false);
    }
  };

  return (
    <TooltipProvider delayDuration={250}>
    <div className="flex flex-col gap-2">
      <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-1.5">
        {chosen.map((tag) => {
          const chip = (
            <span
              className={cn(
                "inline-flex h-6 items-center gap-1 border px-2.5 text-xs text-foreground",
                tag.items
                  ? "rounded-md border-violet-600 bg-violet-50 dark:bg-violet-950/40"
                  : "rounded-full border-custom-blue bg-background",
              )}
            >
              {tag.items ? <Package className="h-3 w-3 text-violet-700 dark:text-violet-300" aria-hidden /> : null}
              {tag.label}
              <button
                type="button"
                className="inline-flex h-6 w-5 items-center justify-center text-sm leading-none text-muted-foreground hover:text-foreground"
                aria-label={`Togli ${tag.name} dalla selezione`}
                onClick={(event) => {
                  event.stopPropagation();
                  event.preventDefault();
                  tag.remove();
                }}
              >
                ×
              </button>
            </span>
          );
          return tag.items ? (
            <PackageContents key={tag.key} items={tag.items}>{chip}</PackageContents>
          ) : (
            <span key={tag.key}>{chip}</span>
          );
        })}
        <Button type="button" size="sm" variant="outline" className="ml-auto h-7 shrink-0" onClick={() => setOpen(true)}>
          Aggiungi
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-viewer-allow="" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Dotazioni</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 rounded-md border border-violet-300 bg-violet-50/70 p-3 dark:border-violet-800 dark:bg-violet-950/30">
            <span className="text-xs font-semibold uppercase tracking-wide text-violet-800 dark:text-violet-200">Pacchetti</span>
            <div className="flex flex-wrap gap-2">
              {packages.map((item) => {
                const quantity = packageQuantity(item.id);
                return (
                <span
                  key={item.id}
                  className={cn(
                    "inline-flex h-8 items-center rounded-md border bg-background text-sm",
                    quantity > 0 ? "border-violet-600 text-foreground" : "border-violet-300 text-violet-900 dark:border-violet-700 dark:text-violet-100",
                  )}
                >
                  <PackageContents items={item.items}>
                    {quantity <= 0 ? (
                      <button type="button" className="inline-flex h-8 items-center gap-1.5 px-3 hover:text-foreground" onClick={() => setPackageQuantity(item, 1)}>
                        <Package className="h-3.5 w-3.5" aria-hidden />
                        {item.name}
                      </button>
                    ) : (
                      <span className="inline-flex h-8 items-center gap-1.5 pl-3 text-foreground">
                        <Package className="h-3.5 w-3.5 text-violet-700 dark:text-violet-300" aria-hidden />
                        {item.name}
                        <button type="button" className="h-8 w-7 text-base leading-none" aria-label="Diminuisci" onClick={() => setPackageQuantity(item, quantity - 1)}>
                          −
                        </button>
                        <span className="min-w-4 text-center text-sm tabular-nums">{quantity}</span>
                        <button type="button" className="h-8 w-7 text-base leading-none" aria-label="Aumenta" onClick={() => setPackageQuantity(item, quantity + 1)}>
                          +
                        </button>
                      </span>
                    )}
                  </PackageContents>
                  {onUpdatePackage ? (
                    <button
                      type="button"
                      className="inline-flex h-8 w-7 items-center justify-center text-muted-foreground hover:text-foreground"
                      aria-label={`Modifica ${item.name}`}
                      onClick={() => startEdit(item)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  {onRemovePackage && item.deletable ? (
                    <button
                      type="button"
                      className="h-8 w-7 text-base leading-none text-muted-foreground hover:text-foreground"
                      aria-label={`Togli ${item.name} dall'elenco`}
                      onClick={() => onRemovePackage(item.id)}
                    >
                      ×
                    </button>
                  ) : null}
                </span>
                );
              })}
              {onCreatePackage ? (
                <button
                  type="button"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted"
                  aria-label="Nuovo pacchetto"
                  onClick={() => {
                    resetPackageForm();
                    setComposing(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                </button>
              ) : null}
            </div>
            {composing || editingId != null ? (
              <div className="flex flex-col gap-2 rounded-md border border-border/70 p-3">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">Nome pacchetto</span>
                  <Input value={packageName} className={fieldClass} onChange={(event) => setPackageName(event.target.value)} />
                </label>
                <div className="flex flex-wrap gap-2">
                  {catalog.map((item) => (
                    <MaterialTag
                      key={item.id}
                      label={item.name}
                      value={packageQty[item.id] ?? 0}
                      onChange={(quantity) => setPackageQty((current) => ({ ...current, [item.id]: quantity }))}
                    />
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={resetPackageForm}>
                    Annulla
                  </Button>
                  <Button type="button" disabled={savingPackage || !packageName.trim()} onClick={() => void submitPackage()}>
                    {editingId != null ? "Salva" : "Crea"}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
          <div className="flex flex-col gap-2 rounded-md border border-sky-300 bg-sky-50/70 p-3 dark:border-sky-800 dark:bg-sky-950/30">
            <span className="text-xs font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-200">Materiali</span>
            <div className="flex flex-wrap gap-2">
            {catalog.map((item) => (
              <MaterialTag
                key={item.id}
                label={item.name}
                value={quantityFor(item.id, item.name)}
                onChange={(quantity) => setQuantity(item.id, item.name, quantity)}
                onRemove={onRemoveCatalog && item.deletable ? () => onRemoveCatalog(item.id) : undefined}
              />
            ))}
            {extras.map((line) => (
              <MaterialTag
                key={`${line.name}-${line.materialId ?? "new"}`}
                label={line.name}
                value={line.quantity}
                onChange={(quantity) => setQuantity(line.materialId, line.name, quantity)}
              />
            ))}
          </div>
          <div className="flex items-end gap-2 border-t pt-3">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">Altro materiale</span>
              <Input
                value={draftName}
                className={fieldClass}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addCustom();
                  }
                }}
              />
            </label>
            <Button type="button" variant="outline" className="h-9 border-border bg-background text-foreground hover:bg-muted" onClick={addCustom}>
              Aggiungi
            </Button>
          </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => setOpen(false)}>
              Chiudi
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    </TooltipProvider>
  );
}

function dateKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

function formatNoteDate(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  return format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])), "d MMMM yyyy", { locale: it });
}

function formatShortNoteDate(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  return `${match[3]}/${match[2]}`;
}

function requestedDateValue(value: string): Date | undefined {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function RequestedDateButton({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex items-center gap-0.5">
      <span>{formatShortNoteDate(value)}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Cambia data richiesta"
            title="Cambia data richiesta"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            onClick={(event) => event.stopPropagation()}
          >
            <CalendarIcon className="h-3.5 w-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="z-[80] w-auto p-0" align="end" data-viewer-allow="" onClick={(event) => event.stopPropagation()}>
          <Calendar
            mode="single"
            selected={requestedDateValue(value)}
            onSelect={(next) => {
              if (!next) return;
              onChange(format(next, "yyyy-MM-dd"));
              setOpen(false);
            }}
            locale={it}
            initialFocus
          />
        </PopoverContent>
      </Popover>
    </span>
  );
}

function formatWeekdayNoteDate(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const weekday = format(date, "EEE", { locale: it });
  const month = format(date, "MMM", { locale: it });
  const cap = (part: string) => part.charAt(0).toLocaleUpperCase("it") + part.slice(1);
  return `Da ${cap(weekday)} ${format(date, "d", { locale: it })} ${cap(month)}`;
}

function suspendedHasContent(note: HandoverSuspendedNote): boolean {
  return Boolean(
    note.title.trim() || !noteRichTextIsEmpty(note.notes) || note.customerName.trim() || note.adamCode.trim() || note.addressClient.trim(),
  );
}

function noticeHasContent(notice: HandoverNotice): boolean {
  return Boolean(notice.title.trim() || !noteRichTextIsEmpty(notice.body));
}

function NoteRichTextView({ value, className }: { value: string; className?: string }) {
  return <div className={cn("whitespace-pre-wrap", className)} dangerouslySetInnerHTML={{ __html: noteRichTextHtml(value) }} />;
}

function selectionInside(editor: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  return editor.contains(selection.anchorNode);
}

function closestFormat(node: Node | null, editor: HTMLElement, tag: string): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== editor) {
    if (current instanceof HTMLElement && current.tagName === tag) return current;
    current = current.parentNode;
  }
  return null;
}

function unwrapElement(element: HTMLElement) {
  const parent = element.parentNode;
  if (!parent) return;
  while (element.firstChild) parent.insertBefore(element.firstChild, element);
  parent.removeChild(element);
}

function NoteRichTextField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [boldOn, setBoldOn] = useState(false);
  const [italicOn, setItalicOn] = useState(false);
  const [underlineOn, setUnderlineOn] = useState(false);
  const [colorOn, setColorOn] = useState<string | null>(null);
  const empty = noteRichTextIsEmpty(value);

  const syncToolbar = () => {
    const editor = editorRef.current;
    if (!editor || !selectionInside(editor)) return;
    const selection = window.getSelection();
    const node = selection?.anchorNode ?? null;
    setBoldOn(Boolean(closestFormat(node, editor, "STRONG") || closestFormat(node, editor, "B") || document.queryCommandState("bold")));
    setItalicOn(Boolean(closestFormat(node, editor, "EM") || closestFormat(node, editor, "I") || document.queryCommandState("italic")));
    setUnderlineOn(Boolean(closestFormat(node, editor, "U") || document.queryCommandState("underline")));
    const colored = closestFormat(node, editor, "SPAN");
    setColorOn(colored?.style.color || null);
  };

  const emitChange = () => {
    const editor = editorRef.current;
    if (!editor) return;
    onChange(sanitizeNoteHtml(editor.innerHTML));
    syncToolbar();
  };

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (document.activeElement === editor) return;
    const next = noteRichTextHtml(value);
    if (editor.innerHTML !== next) editor.innerHTML = next;
  }, [value]);

  const applyCommand = (command: "bold" | "italic" | "underline") => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    document.execCommand(command);
    emitChange();
  };

  const applyColor = (colorId: NoteRichColorId) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    const span = closestFormat(selection?.anchorNode ?? null, editor, "SPAN");
    const next = NOTE_RICH_COLORS.find((color) => color.id === colorId)?.value ?? null;
    if (span && next && (span.style.color === next || rgbColor(span.style.color) === next)) {
      unwrapElement(span);
    } else if (next) {
      document.execCommand("styleWithCSS", false, "true");
      document.execCommand("foreColor", false, next);
    }
    emitChange();
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-label="Grassetto"
          title="Grassetto"
          aria-pressed={boldOn}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-md border bg-background hover:bg-muted",
            boldOn ? "border-custom-blue text-custom-blue" : "border-border text-foreground",
          )}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => applyCommand("bold")}
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Corsivo"
          title="Corsivo"
          aria-pressed={italicOn}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-md border bg-background hover:bg-muted",
            italicOn ? "border-custom-blue text-custom-blue" : "border-border text-foreground",
          )}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => applyCommand("italic")}
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Sottolineatura"
          title="Sottolineatura"
          aria-pressed={underlineOn}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-md border bg-background hover:bg-muted",
            underlineOn ? "border-custom-blue text-custom-blue" : "border-border text-foreground",
          )}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => applyCommand("underline")}
        >
          <Underline className="h-3.5 w-3.5" />
        </button>
        {NOTE_RICH_COLORS.map((color) => (
          <button
            key={color.id}
            type="button"
            aria-label={`Colore ${color.label}`}
            title={color.label}
            aria-pressed={rgbColor(colorOn) === color.value}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md border bg-background hover:bg-muted",
              rgbColor(colorOn) === color.value ? "border-custom-blue" : "border-border",
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => applyColor(color.id)}
          >
            <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: color.value }} />
          </button>
        ))}
      </div>
      <div className="relative">
        {empty ? (
          <span className="pointer-events-none absolute left-3 top-2 text-sm text-muted-foreground">{placeholder}</span>
        ) : null}
        <div
          ref={editorRef}
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder}
          className={cn(
            "w-full overflow-y-auto whitespace-pre-wrap rounded-md border border-input bg-background px-3 py-2 text-sm shadow-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
          onInput={emitChange}
          onPaste={(event) => {
            event.preventDefault();
            const inserted = noteRichTextFromPaste(
              event.clipboardData.getData("text/html"),
              event.clipboardData.getData("text/plain"),
            );
            if (!inserted) return;
            document.execCommand("insertHTML", false, inserted);
            emitChange();
          }}
          onKeyUp={syncToolbar}
          onMouseUp={syncToolbar}
          onBlur={emitChange}
        />
      </div>
    </div>
  );
}

function rgbColor(value: string | null): string | null {
  if (!value) return null;
  const hex = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  const rgb = hex.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!rgb) return null;
  return `#${[rgb[1], rgb[2], rgb[3]].map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}

function decorateNotice(notice: HandoverNotice): HandoverNotice {
  return {
    id: notice.id,
    key: notice.key || (notice.id != null ? `notice-${notice.id}` : uid()),
    title: String(notice.title ?? ""),
    body: String(notice.body ?? ""),
    color: parseHandoverNoticeColor(notice.color),
    sortOrder: Number(notice.sortOrder) || 0,
  };
}

function blankNotice(sortOrder: number): HandoverNotice {
  return {
    key: uid(),
    title: "",
    body: "",
    color: "giallo",
    sortOrder,
  };
}

function NoticeBoard({
  notices,
  editing = false,
  canEditDirectly = false,
  canChangeColor = false,
  onAdd,
  onChange,
  onRemove,
}: {
  notices: HandoverNotice[];
  editing?: boolean;
  canEditDirectly?: boolean;
  canChangeColor?: boolean;
  onAdd?: () => void;
  onChange?: (key: string, next: HandoverNotice) => void;
  onRemove?: (key: string) => void;
}) {
  const visible = [...notices]
    .filter((notice) => editing || noticeHasContent(notice))
    .sort((left, right) => (left.sortOrder || 0) - (right.sortOrder || 0) || (left.id ?? 0) - (right.id ?? 0));
  const [closedKeys, setClosedKeys] = useState<Set<string>>(new Set());
  const [directEditKey, setDirectEditKey] = useState<string | null>(null);
  const [sectionOpen, setSectionOpen] = useState(true);
  if (visible.length === 0 && !editing) return null;
  return (
    <section className={cn("overflow-hidden rounded-xl border border-border bg-card shadow-sm", !editing && "mt-3")}>
      <button
        type="button"
        data-testid="button-toggle-notices"
        aria-expanded={sectionOpen}
        onClick={() => setSectionOpen((value) => !value)}
        className={cn("flex w-full items-center gap-2 bg-muted/60 px-3 py-2 text-left", sectionOpen && "border-b border-border")}
      >
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 transition-transform", !sectionOpen && "-rotate-90")} />
        <h3 className="text-sm font-semibold">Avvisi</h3>
        <span className="ml-auto rounded-full bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border/80">
          {visible.length}
        </span>
      </button>
      {sectionOpen ? (
      <div className="space-y-2 p-2">
      {visible.map((notice) => {
        const open = !closedKeys.has(notice.key);
        const title = notice.title.trim() || "Avviso";
        const noticeEditing = editing || (canEditDirectly && directEditKey === notice.key);
        const tone = NOTICE_COLOR_TONE[parseHandoverNoticeColor(notice.color)];
        return (
          <section
            key={notice.key}
            className={cn("overflow-hidden rounded-xl border shadow-sm", tone.box)}
          >
            <div className={cn("flex items-center gap-2 px-3 py-1.5", tone.header)}>
              <button
                type="button"
                aria-expanded={open}
                aria-label={open ? `Chiudi avviso ${title}` : `Apri avviso ${title}`}
                onClick={() =>
                  setClosedKeys((current) => {
                    const next = new Set(current);
                    if (next.has(notice.key)) next.delete(notice.key);
                    else next.add(notice.key);
                    return next;
                  })
                }
                className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md", tone.icon)}
              >
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} />
              </button>
              {noticeEditing ? (
                <Input
                  value={notice.title}
                  placeholder="Titolo avviso"
                  className={cn(fieldClass, "h-8 min-w-0 flex-1 bg-background")}
                  onChange={(event) => onChange?.(notice.key, { ...notice, title: event.target.value })}
                />
              ) : (
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() =>
                    setClosedKeys((current) => {
                      const next = new Set(current);
                      if (next.has(notice.key)) next.delete(notice.key);
                      else next.add(notice.key);
                      return next;
                    })
                  }
                >
                  <h3 className={cn("text-sm font-semibold", tone.title)}>{title}</h3>
                </button>
              )}
              {noticeEditing && canChangeColor ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Colore avviso ${tone.label}`}
                      title="Colore avviso"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background hover:bg-muted"
                    >
                      <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: tone.swatch }} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="z-[80] w-auto p-2" align="end" data-viewer-allow="">
                    <div className="flex items-center gap-1">
                      {HANDOVER_NOTICE_COLORS.map((color) => {
                        const option = NOTICE_COLOR_TONE[color];
                        const selected = parseHandoverNoticeColor(notice.color) === color;
                        return (
                          <button
                            key={color}
                            type="button"
                            aria-label={`Colore avviso ${option.label}`}
                            title={option.label}
                            aria-pressed={selected}
                            className={cn(
                              "inline-flex h-7 w-7 items-center justify-center rounded-md border bg-background hover:bg-muted",
                              selected ? "border-custom-blue" : "border-border",
                            )}
                            onClick={() => onChange?.(notice.key, { ...notice, color })}
                          >
                            <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: option.swatch }} />
                          </button>
                        );
                      })}
                    </div>
                  </PopoverContent>
                </Popover>
              ) : null}
              {canEditDirectly && !editing ? (
                <button
                  type="button"
                  aria-label={directEditKey === notice.key ? `Fine modifica avviso ${title}` : `Modifica avviso ${title}`}
                  title={directEditKey === notice.key ? "Fine modifica" : "Modifica avviso"}
                  className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md", tone.icon)}
                  onClick={() => {
                    setDirectEditKey((current) => (current === notice.key ? null : notice.key));
                    setClosedKeys((current) => {
                      const next = new Set(current);
                      next.delete(notice.key);
                      return next;
                    });
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              ) : null}
              {editing ? (
                <button
                  type="button"
                  aria-label={`Elimina avviso ${title}`}
                  title="Elimina avviso"
                  className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md", tone.icon)}
                  onClick={() => onRemove?.(notice.key)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
            {open ? (
              <div className={cn("border-t px-3 py-2", tone.line)}>
                {noticeEditing ? (
                  <NoteRichTextField
                    value={notice.body}
                    placeholder="Testo dell'avviso"
                    className="min-h-[140px] border-border/70 bg-background text-sm shadow-none"
                    onChange={(body) => onChange?.(notice.key, { ...notice, body })}
                  />
                ) : (
                  <NoteRichTextView value={notice.body} className={cn("text-sm leading-5", tone.body)} />
                )}
              </div>
            ) : null}
          </section>
        );
      })}
      {editing ? <AddButton onClick={() => onAdd?.()}>Aggiungi avviso</AddButton> : null}
      </div>
      ) : null}
    </section>
  );
}

function blankSuspendedNote(requestedDate: string): HandoverSuspendedNote {
  return {
    key: uid(),
    title: "",
    notes: "",
    customerName: "",
    adamCode: "",
    addressClient: "",
    priority: "base",
    pinned: false,
    sortOrder: 0,
    requestedDate,
    completedDate: null,
    done: false,
  };
}

function suspendedPriorityLabel(priority: SuspendedPriority): string {
  if (priority === "urgente") return "Urgente";
  if (priority === "importante") return "Importante";
  return "Base";
}

function PriorityMark({ priority }: { priority: Exclude<SuspendedPriority, "base"> }) {
  const urgent = priority === "urgente";
  return (
    <span className={cn("relative inline-flex h-5 w-5 shrink-0", urgent ? "text-red-500" : "text-yellow-400")} aria-hidden>
      <Star className="h-5 w-5 fill-current" strokeWidth={1.5} />
      {urgent ? (
        <span className="absolute inset-0 flex items-center justify-center pb-0.5 text-[11px] font-black leading-none text-white">!</span>
      ) : null}
    </span>
  );
}

function romeTodayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function suspendedRowTone(note: HandoverSuspendedNote, history: boolean): string {
  if (note.done || history) return "bg-green-100 dark:bg-green-950/50";
  if (note.priority === "urgente") return "bg-red-100 dark:bg-red-950/50";
  if (note.priority === "importante") return "bg-yellow-100 dark:bg-yellow-950/50";
  if (note.pinned) return "bg-custom-blue/5";
  return "";
}

const CUSTOMER_TONES = [
  "border-sky-600 bg-sky-100 text-sky-900 dark:border-sky-400 dark:bg-sky-950 dark:text-sky-100",
  "border-violet-600 bg-violet-100 text-violet-900 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-100",
  "border-amber-600 bg-amber-100 text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100",
  "border-rose-600 bg-rose-100 text-rose-900 dark:border-rose-400 dark:bg-rose-950 dark:text-rose-100",
  "border-teal-600 bg-teal-100 text-teal-900 dark:border-teal-400 dark:bg-teal-950 dark:text-teal-100",
  "border-orange-600 bg-orange-100 text-orange-950 dark:border-orange-400 dark:bg-orange-950 dark:text-orange-100",
  "border-fuchsia-600 bg-fuchsia-100 text-fuchsia-900 dark:border-fuchsia-400 dark:bg-fuchsia-950 dark:text-fuchsia-100",
  "border-lime-700 bg-lime-100 text-lime-950 dark:border-lime-400 dark:bg-lime-950 dark:text-lime-100",
  "border-cyan-700 bg-cyan-100 text-cyan-950 dark:border-cyan-400 dark:bg-cyan-950 dark:text-cyan-100",
  "border-indigo-600 bg-indigo-100 text-indigo-900 dark:border-indigo-400 dark:bg-indigo-950 dark:text-indigo-100",
  "border-pink-600 bg-pink-100 text-pink-900 dark:border-pink-400 dark:bg-pink-950 dark:text-pink-100",
  "border-emerald-700 bg-emerald-100 text-emerald-950 dark:border-emerald-400 dark:bg-emerald-950 dark:text-emerald-100",
  "border-blue-600 bg-blue-100 text-blue-900 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-100",
  "border-purple-600 bg-purple-100 text-purple-900 dark:border-purple-400 dark:bg-purple-950 dark:text-purple-100",
  "border-yellow-600 bg-yellow-100 text-yellow-950 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-100",
  "border-red-600 bg-red-100 text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100",
  "border-green-700 bg-green-100 text-green-950 dark:border-green-400 dark:bg-green-950 dark:text-green-100",
  "border-stone-600 bg-stone-100 text-stone-900 dark:border-stone-400 dark:bg-stone-900 dark:text-stone-100",
  "border-blue-800 bg-blue-50 text-blue-950 dark:border-blue-300 dark:bg-blue-900 dark:text-blue-50",
  "border-purple-800 bg-purple-50 text-purple-950 dark:border-purple-300 dark:bg-purple-900 dark:text-purple-50",
  "border-rose-800 bg-rose-50 text-rose-950 dark:border-rose-300 dark:bg-rose-900 dark:text-rose-50",
  "border-teal-800 bg-teal-50 text-teal-950 dark:border-teal-300 dark:bg-teal-900 dark:text-teal-50",
  "border-orange-800 bg-orange-50 text-orange-950 dark:border-orange-300 dark:bg-orange-900 dark:text-orange-50",
  "border-indigo-800 bg-indigo-50 text-indigo-950 dark:border-indigo-300 dark:bg-indigo-900 dark:text-indigo-50",
];

function customerKey(name: string): string {
  return name.trim().toLocaleLowerCase("it");
}

function customerHash(name: string): number {
  const key = customerKey(name);
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function customerTone(name: string, assigned?: Map<string, string>): string {
  const key = customerKey(name);
  return assigned?.get(key) ?? CUSTOMER_TONES[customerHash(key) % CUSTOMER_TONES.length];
}

function assignCustomerTones(names: string[]): Map<string, string> {
  const unique = [...new Set(names.map(customerKey).filter(Boolean))].sort((left, right) => left.localeCompare(right, "it"));
  const used = new Set<number>();
  const assigned = new Map<string, string>();
  for (const name of unique) {
    let index = customerHash(name) % CUSTOMER_TONES.length;
    if (used.size < CUSTOMER_TONES.length) {
      let tries = 0;
      while (used.has(index) && tries < CUSTOMER_TONES.length) {
        index = (index + 1) % CUSTOMER_TONES.length;
        tries += 1;
      }
      used.add(index);
    }
    assigned.set(name, CUSTOMER_TONES[index]);
  }
  return assigned;
}

function CustomerChip({ name }: { name: string }) {
  const assigned = useContext(CustomerTonesContext);
  const label = name.trim();
  if (!label) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("inline-flex max-w-full whitespace-normal break-normal rounded-md border px-1.5 py-0.5 text-xs font-semibold leading-4", customerTone(label, assigned))}>
      {label}
    </span>
  );
}

function AdamCodeChip({ code }: { code: string }) {
  const structures = useContext(ActiveStructuresContext);
  const label = code.trim();
  if (!label) return <span className="text-muted-foreground">—</span>;
  const premium = structures.some((row) => row.logisticCode.trim().toLowerCase() === label.toLowerCase() && row.premium);
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-lg border px-2 py-0.5 font-mono text-sm font-bold tracking-wide",
        premium
          ? "border-yellow-600 bg-yellow-500/30 text-yellow-800 dark:border-yellow-400 dark:bg-yellow-500/40 dark:text-yellow-200"
          : "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200",
      )}
    >
      {label}
    </span>
  );
}

type SuspendedSort = "insertion" | "customer" | "priority" | "custom";

function sortSuspendedNotes(notes: HandoverSuspendedNote[], mode: SuspendedSort = "priority"): HandoverSuspendedNote[] {
  const rank = (priority: SuspendedPriority) => (priority === "urgente" ? 0 : priority === "importante" ? 1 : 2);
  return [...notes].sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
    if (mode === "custom") {
      const order = (left.sortOrder || 0) - (right.sortOrder || 0);
      if (order !== 0) return order;
      return (left.id ?? Number.MAX_SAFE_INTEGER) - (right.id ?? Number.MAX_SAFE_INTEGER);
    }
    if (mode === "insertion") {
      return (left.id ?? Number.MAX_SAFE_INTEGER) - (right.id ?? Number.MAX_SAFE_INTEGER)
        || left.requestedDate.localeCompare(right.requestedDate);
    }
    if (mode === "customer") {
      const customer = left.customerName.trim().localeCompare(right.customerName.trim(), "it");
      if (customer !== 0) return customer;
    }
    const priority = rank(left.priority) - rank(right.priority);
    if (priority !== 0) return priority;
    return right.requestedDate.localeCompare(left.requestedDate) || (right.id ?? 0) - (left.id ?? 0);
  });
}

function suspendedMatchesSearch(note: HandoverSuspendedNote, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase("it");
  if (!needle) return true;
  const haystack = [
    note.title,
    stripNoteRichText(note.notes),
    note.customerName,
    note.adamCode,
    note.addressClient,
    note.requestedDate,
    note.completedDate ?? "",
  ]
    .join(" ")
    .toLocaleLowerCase("it");
  return haystack.includes(needle);
}

const fieldClass = "h-9 border-border/70 bg-background text-sm shadow-none";

type ActiveStructure = {
  logisticCode: string;
  address: string;
  alias: string;
  customerName?: string;
  premium?: boolean;
};

const CustomerNamesContext = createContext<string[]>([]);
const CustomerTonesContext = createContext<Map<string, string>>(new Map());

const ActiveStructuresContext = createContext<ActiveStructure[]>([]);
const ListHostContext = createContext<HTMLElement | null>(null);
const CompactNotesContext = createContext(false);

function useCompactNotes() {
  return useContext(CompactNotesContext);
}

function structureDetail(row: ActiveStructure): string {
  return [row.address, row.alias].map((part) => String(part ?? "").trim()).filter(Boolean).join(" — ");
}

function structureAddress(row: ActiveStructure): string {
  return String(row.address ?? "").trim();
}

function streetWithoutAlias(street: string, structures: ActiveStructure[], code?: string | null): string {
  const trimmed = street.trim();
  if (!trimmed) return "";
  const needle = code?.trim().toLowerCase() ?? "";
  const matched = needle
    ? structures.find((row) => row.logisticCode.trim().toLowerCase() === needle)
    : undefined;
  const rows = matched ? [matched] : structures;
  const lower = trimmed.toLocaleLowerCase("it");
  for (const row of rows) {
    const alias = String(row.alias ?? "").trim();
    if (!alias) continue;
    for (const separator of [" — ", " – ", " - "]) {
      const suffix = `${separator}${alias}`;
      if (!lower.endsWith(suffix.toLocaleLowerCase("it"))) continue;
      const without = trimmed.slice(0, trimmed.length - suffix.length).trim();
      if (without) return without;
    }
  }
  return trimmed;
}

function AdamCodeField({
  value,
  onCodice,
}: {
  value: string;
  onCodice: (codice: string, via: string | null, customerName: string | null) => void;
}) {
  const structures = useContext(ActiveStructuresContext);
  const host = useContext(ListHostContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const editingRef = useRef(false);
  const [draft, setDraft] = useState(value);
  const [openList, setOpenList] = useState(false);
  const [box, setBox] = useState<{ top: number; bottom: number; left: number; width: number; openUp: boolean } | null>(null);
  const query = draft.trim().toLowerCase();
  const suggestions = useMemo(() => {
    if (!query) return [];
    return structures.filter((row) => row.logisticCode.toLowerCase().startsWith(query));
  }, [structures, query]);
  const premium = Boolean(query) && structures.some((row) => row.logisticCode.trim().toLowerCase() === query && row.premium);
  const matched = Boolean(query) && structures.some((row) => row.logisticCode.trim().toLowerCase() === query);

  useEffect(() => {
    if (!editingRef.current) setDraft(value);
  }, [value]);

  const apply = (codice: string) => {
    const match = structures.find((row) => row.logisticCode.toLowerCase() === codice.trim().toLowerCase());
    const detail = match ? structureAddress(match) : null;
    const customerName = match?.customerName?.trim() || null;
    onCodice(codice, match ? detail : null, customerName);
  };

  useEffect(() => {
    if (!openList || !host) return;
    const place = () => {
      const element = inputRef.current;
      if (!element) return;
      const hostRect = host.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const spaceBelow = hostRect.bottom - rect.bottom;
      const next = {
        top: rect.bottom - hostRect.top + 4,
        bottom: hostRect.bottom - rect.top + 4,
        left: Math.max(8, rect.left - hostRect.left),
        width: Math.max(rect.width, 280),
        openUp: spaceBelow < 200 && rect.top - hostRect.top > spaceBelow,
      };
      setBox((current) =>
        current &&
        current.top === next.top &&
        current.bottom === next.bottom &&
        current.left === next.left &&
        current.width === next.width &&
        current.openUp === next.openUp
          ? current
          : next
      );
    };
    place();
    const onScroll = (event: Event) => {
      if (event.target === listRef.current) return;
      place();
    };
    host.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      host.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [openList, host, query]);

  useEffect(() => {
    if (!openList) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (inputRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpenList(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [openList]);

  const list =
    openList && suggestions.length > 0 && box && host
      ? createPortal(
          <ul
            ref={listRef}
            data-adam-code-list=""
            data-viewer-allow=""
            style={{
              position: "absolute",
              left: box.left,
              width: box.width,
              top: box.openUp ? undefined : box.top,
              bottom: box.openUp ? box.bottom : undefined,
              zIndex: 40,
              maxHeight: 256,
              overflowY: "auto",
            }}
            className="overscroll-contain rounded-md border bg-popover p-1 shadow-lg"
            onWheel={(event) => event.stopPropagation()}
          >
            {suggestions.map((row) => (
              <li key={row.logisticCode}>
                <button
                  type="button"
                  className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left hover:bg-muted"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setDraft(row.logisticCode);
                    apply(row.logisticCode);
                    setOpenList(false);
                  }}
                >
                  <span className="text-sm font-medium">{row.logisticCode}</span>
                  {structureDetail(row) ? (
                    <span className="text-xs text-muted-foreground">{structureDetail(row)}</span>
                  ) : null}
                  {row.customerName?.trim() ? (
                    <span className="text-xs text-muted-foreground">{row.customerName.trim()}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>,
          host
        )
      : null;

  return (
    <div>
      <Input
        ref={inputRef}
        value={draft}
        className={cn(
          fieldClass,
          "font-mono font-bold tracking-wide",
          matched && (premium
            ? "border-yellow-600 bg-yellow-500/30 text-yellow-800 dark:border-yellow-400 dark:bg-yellow-500/40 dark:text-yellow-200"
            : "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200"),
        )}
        autoComplete="off"
        onChange={(event) => {
          const codice = event.target.value;
          setDraft(codice);
          apply(codice);
          setOpenList(true);
        }}
        onFocus={() => {
          editingRef.current = true;
          setOpenList(true);
        }}
        onBlur={() => {
          editingRef.current = false;
        }}
        onPointerDown={() => setOpenList(true)}
      />
      {list}
    </div>
  );
}

function normalizeStreetQuery(value: string): string {
  return value.toLocaleLowerCase("it").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
}

function StreetField({
  value,
  onStreet,
  onPick,
}: {
  value: string;
  onStreet: (via: string) => void;
  onPick: (via: string, codice: string, customerName: string | null) => void;
}) {
  const structures = useContext(ActiveStructuresContext);
  const host = useContext(ListHostContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const editingRef = useRef(false);
  const [draft, setDraft] = useState(value);
  const [openList, setOpenList] = useState(false);
  const [box, setBox] = useState<{ top: number; bottom: number; left: number; width: number; openUp: boolean } | null>(null);
  const query = normalizeStreetQuery(draft);
  const suggestions = useMemo(() => {
    if (!query) return [];
    return structures
      .filter((row) => normalizeStreetQuery(row.address).includes(query) || normalizeStreetQuery(structureDetail(row)).includes(query))
      .slice(0, 20);
  }, [structures, query]);

  useEffect(() => {
    if (!editingRef.current) setDraft(value);
  }, [value]);

  useEffect(() => {
    if (!openList || !host) return;
    const place = () => {
      const element = inputRef.current;
      if (!element) return;
      const hostRect = host.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const spaceBelow = hostRect.bottom - rect.bottom;
      const next = {
        top: rect.bottom - hostRect.top + 4,
        bottom: hostRect.bottom - rect.top + 4,
        left: Math.max(8, rect.left - hostRect.left),
        width: Math.max(rect.width, 280),
        openUp: spaceBelow < 200 && rect.top - hostRect.top > spaceBelow,
      };
      setBox((current) =>
        current &&
        current.top === next.top &&
        current.bottom === next.bottom &&
        current.left === next.left &&
        current.width === next.width &&
        current.openUp === next.openUp
          ? current
          : next
      );
    };
    place();
    const onScroll = (event: Event) => {
      if (event.target === listRef.current) return;
      place();
    };
    host.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      host.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [openList, host, query]);

  useEffect(() => {
    if (!openList) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (inputRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpenList(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [openList]);

  const list =
    openList && suggestions.length > 0 && box && host
      ? createPortal(
          <ul
            ref={listRef}
            data-street-list=""
            data-viewer-allow=""
            style={{
              position: "absolute",
              left: box.left,
              width: box.width,
              top: box.openUp ? undefined : box.top,
              bottom: box.openUp ? box.bottom : undefined,
              zIndex: 40,
              maxHeight: 256,
              overflowY: "auto",
            }}
            className="overscroll-contain rounded-md border bg-popover p-1 shadow-lg"
            onWheel={(event) => event.stopPropagation()}
          >
            {suggestions.map((row) => (
              <li key={row.logisticCode}>
                <button
                  type="button"
                  className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left hover:bg-muted"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    const via = structureAddress(row);
                    setDraft(via);
                    onPick(via, row.logisticCode, row.customerName?.trim() || null);
                    setOpenList(false);
                  }}
                >
                  <span className="text-sm font-medium">
                    {row.logisticCode}
                    {row.customerName?.trim() ? ` · ${row.customerName.trim()}` : ""}
                  </span>
                  {structureDetail(row) ? (
                    <span className="text-xs text-muted-foreground">{structureDetail(row)}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>,
          host
        )
      : null;

  return (
    <div>
      <Input
        ref={inputRef}
        value={draft}
        className={cn(fieldClass, "h-8 px-2")}
        autoComplete="off"
        onChange={(event) => {
          const via = event.target.value;
          setDraft(via);
          onStreet(via);
          setOpenList(true);
        }}
        onFocus={() => {
          editingRef.current = true;
          setOpenList(true);
        }}
        onBlur={() => {
          editingRef.current = false;
        }}
        onPointerDown={() => setOpenList(true)}
      />
      {list}
    </div>
  );
}

function CustomerNameField({
  value,
  onChange,
}: {
  value: string;
  onChange: (name: string) => void;
}) {
  const customers = useContext(CustomerNamesContext);
  const assigned = useContext(CustomerTonesContext);
  const host = useContext(ListHostContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const editingRef = useRef(false);
  const [draft, setDraft] = useState(value);
  const [openList, setOpenList] = useState(false);
  const [box, setBox] = useState<{ top: number; bottom: number; left: number; width: number; openUp: boolean } | null>(null);
  const query = draft.trim().toLocaleLowerCase("it");
  const suggestions = useMemo(() => {
    if (!query) return customers.slice(0, 12);
    return customers.filter((name) => name.toLocaleLowerCase("it").includes(query)).slice(0, 12);
  }, [customers, query]);

  useEffect(() => {
    if (!editingRef.current) setDraft(value);
  }, [value]);

  useEffect(() => {
    if (!openList || !host) return;
    const place = () => {
      const element = inputRef.current;
      if (!element) return;
      const hostRect = host.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const spaceBelow = hostRect.bottom - rect.bottom;
      setBox({
        top: rect.bottom - hostRect.top + 4,
        bottom: hostRect.bottom - rect.top + 4,
        left: Math.max(8, rect.left - hostRect.left),
        width: Math.max(rect.width, 240),
        openUp: spaceBelow < 200 && rect.top - hostRect.top > spaceBelow,
      });
    };
    place();
    host.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      host.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [openList, host, query]);

  useEffect(() => {
    if (!openList) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (inputRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpenList(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [openList]);

  const list =
    openList && suggestions.length > 0 && box && host
      ? createPortal(
          <ul
            ref={listRef}
            data-viewer-allow=""
            style={{
              position: "absolute",
              left: box.left,
              width: box.width,
              top: box.openUp ? undefined : box.top,
              bottom: box.openUp ? box.bottom : undefined,
              zIndex: 40,
              maxHeight: 256,
              overflowY: "auto",
            }}
            className="overscroll-contain rounded-md border bg-popover p-1 shadow-lg"
          >
            {suggestions.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className="flex w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setDraft(name);
                    onChange(name);
                    setOpenList(false);
                  }}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>,
          host,
        )
      : null;

  return (
    <div>
      <Input
        ref={inputRef}
        value={draft}
        className={cn(fieldClass, draft.trim() && cn("font-semibold", customerTone(draft, assigned)))}
        autoComplete="off"
        onChange={(event) => {
          const name = event.target.value;
          setDraft(name);
          onChange(name);
          setOpenList(true);
        }}
        onFocus={() => {
          editingRef.current = true;
          setOpenList(true);
        }}
        onBlur={() => {
          editingRef.current = false;
        }}
        onPointerDown={() => setOpenList(true)}
      />
      {list}
    </div>
  );
}

function shiftClock(value: string, deltaMinutes: number): string {
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!valid) return "08:00";
  const [hours, minutes] = value.split(":").map(Number);
  const total = (((hours * 60 + minutes + deltaMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function ClockField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <div className="relative flex h-9 items-center justify-center rounded-lg border-2 border-custom-blue bg-background px-2">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0 hover:bg-red-100 dark:hover:bg-red-900"
          aria-label="Diminuisci di 30 minuti"
          onClick={() => onChange(shiftClock(value, -30))}
        >
          <span className="text-lg font-bold">−</span>
        </Button>
        <span className="min-w-[60px] text-center font-mono text-sm font-bold">{value || "--:--"}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0 hover:bg-green-100 dark:hover:bg-green-900"
          aria-label="Aumenta di 30 minuti"
          onClick={() => onChange(shiftClock(value, 30))}
        >
          <span className="text-lg font-bold">+</span>
        </Button>
      </div>
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="absolute right-1 h-7 w-7 p-0 text-muted-foreground"
          aria-label="Nessun orario"
          onClick={() => onChange("")}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function EntryFrame({
  index,
  onRemove,
  children,
}: {
  index: number;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mx-3 mb-3 rounded-xl border border-border/70 bg-background p-4 last:mb-3">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground">
          {index + 1}
        </span>
        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground" onClick={onRemove}>
          <Trash2 className="mr-1.5 h-3.5 w-3.5" />
          Rimuovi
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </div>
  );
}


function Section({
  categoryId,
  title,
  dayOnly = false,
  hint,
  count,
  actions,
  children,
}: {
  categoryId: number;
  title: string;
  dayOnly?: boolean;
  hint: string;
  count: number;
  actions: ReactNode;
  children: ReactNode;
}) {
  const tone = noteCategoryTone(categoryId, dayOnly);
  return (
    <section className={cn("overflow-hidden rounded-2xl border-2 bg-card shadow-sm", tone.border)}>
      <div className={cn("flex flex-wrap items-center gap-3 px-4 py-3.5", tone.header)}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className={cn("text-base font-semibold", tone.title)}>{title}</h3>
            <span className="rounded-full bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border/80">
              {count}
            </span>
          </div>
          {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
      </div>
      {count === 0 ? (
        <p className="px-4 py-5 text-sm text-muted-foreground">Nessuna voce per questa data.</p>
      ) : (
        <div className="pt-3">{children}</div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-4 py-3">{actions}</div>
    </section>
  );
}

function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" className="h-8" onClick={onClick}>
      <Plus className="mr-1.5 h-3.5 w-3.5" />
      {children}
    </Button>
  );
}

export type NoteSheet = "operative" | "suspended";

export function PassaggioConsegneButton({
  workDate,
  dayApartmentCodes,
  consultOnly = false,
  openRequest = null,
  className,
}: {
  workDate: Date;
  dayApartmentCodes?: string[];
  /** Fuori dalle pagine di assegnazione: solo lettura, sempre fluttuante, senza toccare le note fissate altrove. */
  consultOnly?: boolean;
  /** Solo con consultOnly: ogni nuovo oggetto apre il foglio indicato, senza passare dalla scelta. */
  openRequest?: { sheet: NoteSheet } | null;
  className?: string;
}) {
  const enabled = usePassaggioConsegneEnabled();
  const readOnly = consultOnly || isLogisticaRole(getStoredUserRole());
  const queryClient = useQueryClient();
  const openToken = useNoteOperativeOpenToken();
  const seenToken = useRef(0);
  const sharedOpen = useNoteOperativeOpen();
  const [consultOpen, setConsultOpen] = useState(false);
  const open = consultOnly ? consultOpen : sharedOpen;
  const setOpen = consultOnly ? setConsultOpen : setNoteOperativeOpen;
  const [sheet, setSheet] = useState<NoteSheet>("operative");
  const [pickerOpen, setPickerOpen] = useState(false);
  const dateKey = format(workDate, "yyyy-MM-dd");
  const peek = useQuery<{ suspendedNotes?: Array<{ adamCode?: string; done?: boolean }> }>({
    queryKey: ["/api/handover", "peek", dateKey],
    enabled: enabled && Boolean(dayApartmentCodes?.length),
    staleTime: 15_000,
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/handover?date=${encodeURIComponent(dateKey)}&peek=1`);
      return response.json();
    },
  });
  const dayAlert = useMemo(() => {
    if (!dayApartmentCodes?.length) return false;
    const dayCodes = new Set<string>();
    for (const code of dayApartmentCodes) {
      const key = apartmentCodeKey(code);
      if (key) dayCodes.add(key);
    }
    if (dayCodes.size === 0) return false;
    return (peek.data?.suspendedNotes ?? []).some((note) => {
      if (note.done) return false;
      const key = apartmentCodeKey(String(note.adamCode ?? ""));
      return Boolean(key && dayCodes.has(key));
    });
  }, [dayApartmentCodes, peek.data]);
  const showClosedAlert = !open && dayAlert;
  useEffect(() => {
    if (!enabled || consultOnly || openToken === 0 || openToken === seenToken.current) return;
    if (noteOperativeOpenDate() !== dateKey) return;
    seenToken.current = openToken;
    setSheet("operative");
    setNoteOperativeOpen(true);
  }, [consultOnly, enabled, openToken, dateKey]);
  useEffect(() => {
    if (!consultOnly || !openRequest) return;
    setSheet(openRequest.sheet);
    setPickerOpen(false);
    setConsultOpen(true);
  }, [consultOnly, openRequest]);

  if (!enabled) return null;

  const chooseSheet = (next: NoteSheet) => {
    setSheet(next);
    setPickerOpen(false);
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        data-testid="button-passaggio-consegne"
        data-viewer-allow=""
        title={showClosedAlert ? "Note Operative: appartamento presente in questa giornata" : "Note Operative"}
        aria-label={showClosedAlert ? "Note Operative: appartamento presente in questa giornata" : "Note Operative"}
        className={cn(
          "inline-flex h-10 w-10 items-center justify-center rounded-md border-2 bg-background text-black transition-colors hover:bg-muted dark:text-white",
          showClosedAlert ? "border-yellow-500 bg-yellow-100 text-yellow-900 dark:bg-yellow-950/50 dark:text-yellow-200" : "border-custom-blue",
          className,
        )}
        onClick={() => setPickerOpen(true)}
      >
        <ClipboardList className="h-4 w-4 shrink-0" aria-hidden />
      </button>
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent
          data-viewer-allow=""
          className="w-[min(760px,calc(100vw-2rem))] !max-w-[min(760px,calc(100vw-2rem))] gap-6 p-8 sm:rounded-2xl"
        >
          <DialogHeader>
            <DialogTitle className="text-2xl">WASS Communication</DialogTitle>
            <DialogDescription className="text-base">Scegli quale registro aprire.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <button
              type="button"
              className={cn(
                "flex min-h-44 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-green-600 bg-green-50 px-6 py-8 text-green-800 transition-colors hover:bg-green-100 dark:bg-green-950/40 dark:text-green-200 dark:hover:bg-green-950/70",
                showClosedAlert && "border-yellow-500 bg-yellow-100 text-yellow-900 hover:bg-yellow-100 dark:bg-yellow-950/50 dark:text-yellow-200",
              )}
              onClick={() => chooseSheet("operative")}
            >
              <CalendarIcon className="h-12 w-12" aria-hidden />
              <span className="text-xl font-semibold">Note Operative</span>
            </button>
            <button
              type="button"
              className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-purple-600 bg-purple-50 px-6 py-8 text-purple-800 transition-colors hover:bg-purple-100 dark:bg-purple-950/40 dark:text-purple-200 dark:hover:bg-purple-950/70"
              onClick={() => chooseSheet("suspended")}
            >
              <Cloud className="h-12 w-12" aria-hidden />
              <span className="text-xl font-semibold">Note Sospese</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <PassaggioConsegneDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) void queryClient.invalidateQueries({ queryKey: ["/api/handover", "peek", dateKey] });
        }}
        workDate={workDate}
        dayApartmentCodes={dayApartmentCodes}
        sheet={sheet}
        onSheetChange={setSheet}
        dayAlert={dayAlert}
        readOnly={readOnly}
        canDock={!consultOnly}
        showNotices={!consultOnly}
      />
    </>
  );
}

function measureNoteDockMaxHeight(aside: HTMLElement | null, alignTop: boolean): number {
  const column = aside?.parentElement?.firstElementChild;
  if (!(column instanceof HTMLElement)) return defaultNoteOperativeDockHeight();
  const topGap = alignTop ? 17 : 0;
  return Math.max(NOTE_OPERATIVE_DOCK_MIN_HEIGHT_PX, Math.round(column.offsetHeight - topGap));
}

function clampNoteDockHeight(height: number, maxHeight: number): number {
  return Math.min(maxHeight, Math.max(NOTE_OPERATIVE_DOCK_MIN_HEIGHT_PX, Math.round(height)));
}

export function NoteOperativeDockSlot({ alignTop = false }: { alignTop?: boolean }) {
  const visible = useNoteOperativeDockVisible();
  const [width, setWidth] = useState(readNoteOperativeDockWidth);
  const [height, setHeight] = useState(() => readNoteOperativeDockHeight() ?? defaultNoteOperativeDockHeight());
  const [maxHeight, setMaxHeight] = useState(() => defaultNoteOperativeDockHeight());
  const hostRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    registerNoteOperativeDockHost(visible ? hostRef.current : null);
    return () => registerNoteOperativeDockHost(null);
  }, [visible]);

  useLayoutEffect(() => {
    if (!visible) return;
    const aside = asideRef.current;
    const column = aside?.parentElement?.firstElementChild;
    const update = () => {
      const nextMax = measureNoteDockMaxHeight(aside, alignTop);
      setMaxHeight(nextMax);
      setHeight((current) => clampNoteDockHeight(current, nextMax));
    };
    update();
    const observer = new ResizeObserver(update);
    if (column instanceof HTMLElement) observer.observe(column);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [alignTop, visible]);

  if (!visible) return null;

  const resolvedHeight = clampNoteDockHeight(height, maxHeight);

  const resize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        NOTE_OPERATIVE_DOCK_MAX_PX,
        Math.max(NOTE_OPERATIVE_DOCK_MIN_PX, startWidth - (moveEvent.clientX - startX)),
      );
      setWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setWidth((current) => {
        writeNoteOperativeDockWidth(current);
        return current;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resizeHeight = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = resolvedHeight;
    const limit = measureNoteDockMaxHeight(asideRef.current, alignTop);
    const onMove = (moveEvent: PointerEvent) => {
      setHeight(clampNoteDockHeight(startHeight + (moveEvent.clientY - startY), limit));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setHeight((current) => {
        const next = clampNoteDockHeight(current, measureNoteDockMaxHeight(asideRef.current, alignTop));
        writeNoteOperativeDockHeight(next);
        return next;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <aside
      ref={asideRef}
      className={cn(
        "sticky top-0 flex shrink-0 flex-col self-start print:!hidden",
        alignTop && "mt-[17px]",
      )}
      style={{ width }}
    >
      <div className="relative shrink-0" style={{ height: resolvedHeight }}>
        <div
          className="absolute inset-y-0 -left-2 z-30 flex w-4 cursor-ew-resize items-center justify-center"
          title="Trascina per ridimensionare le note"
          aria-label="Ridimensiona le note operative"
          onPointerDown={resize}
        >
          <span className="h-10 w-1 rounded-full bg-custom-blue/70" />
        </div>
        <div
          className="absolute inset-x-0 -bottom-2 z-30 flex h-4 cursor-ns-resize items-center justify-center"
          title="Trascina per ridimensionare le note in altezza"
          aria-label="Ridimensiona l'altezza delle note operative"
          onPointerDown={resizeHeight}
        >
          <span className="h-1 w-10 rounded-full bg-custom-blue/70" />
        </div>
        <div ref={hostRef} className="h-full min-h-0" />
      </div>
    </aside>
  );
}

function readEntry(category: HandoverCategory, entry: HandoverEntry, packages: MaterialPackage[] = [], structures: ActiveStructure[] = []) {
  const visible = category.fields.filter((field) => isFieldVisible(field, entry, category.fields));
  const textOf = (field: HandoverField) => (entry.values[String(field.id)] ?? "").trim();
  const choiceField = visible.find((field) => field.kind === "choice");
  const choice = choiceField
    ? choiceField.options.find((option) => String(option.id) === textOf(choiceField))?.label ?? null
    : null;
  const billingField = visible.find((field) => field.kind === "yes_no");
  const billingRaw = billingField ? textOf(billingField) : "";
  const billing = billingRaw === "1" ? "Sì" : billingRaw === "0" ? "No" : null;
  const codeField = visible.find((field) => field.kind === "adam_code");
  const streetField = visible.find((field) => field.kind === "street");
  const timeField = visible.find((field) => field.kind === "time");
  const materials = visible
    .filter((field) => field.kind === "materials")
    .flatMap((field) =>
      entry.materials
        .filter((line) => line.fieldId === field.id && line.quantity > 0 && line.name.trim())
        .map((line) => {
          const pack = line.packageId != null ? packages.find((item) => item.id === line.packageId) : undefined;
          const name = pack?.name ?? line.name;
          return {
            key: line.packageId != null ? `p-${line.packageId}` : line.materialId != null ? `m-${line.materialId}` : `n-${line.name}`,
            label: line.quantity > 1 ? `${name} × ${line.quantity}` : name,
            items: line.packageId != null ? (pack?.items ?? []) : null,
          };
        }),
    );
  return {
    choice,
    code: codeField ? textOf(codeField) || null : null,
    street: streetField ? streetWithoutAlias(textOf(streetField), structures, codeField ? textOf(codeField) : null) || null : null,
    time: timeField ? textOf(timeField) || null : null,
    billing,
    reasons: visible
      .filter((field) => field.kind === "text" && textOf(field))
      .map((field) => ({ label: field.label, text: textOf(field) })),
    notes: visible
      .filter((field) => field.kind === "long_text" && textOf(field))
      .map((field) => textOf(field)),
    materials,
  };
}

function entryHasContent(bits: ReturnType<typeof readEntry>, customerName = ""): boolean {
  return Boolean(customerName.trim() || bits.choice || bits.code || bits.street || bits.time || bits.billing || bits.reasons.length || bits.notes.length || bits.materials.length);
}

function classicHandoverIsEmpty(doc: HandoverDoc): boolean {
  return !doc.categories.some((category) => category.entries.some((entry) => entryHasContent(readEntry(category, entry), entry.customerName)));
}

function suspendedHandoverIsEmpty(doc: HandoverDoc, withNotices: boolean): boolean {
  return !(doc.suspendedNotes ?? []).some(suspendedHasContent) && !(withNotices && (doc.notices ?? []).some(noticeHasContent));
}

function groupFlow<T extends { bits: { choice: string | null } }>(_name: string, entries: T[]): T[] {
  const rank = (choice: string | null) => {
    const value = choice?.toLocaleLowerCase("it") ?? "";
    if (value === "ritiro") return 0;
    if (value === "consegna") return 1;
    if (value.startsWith("lavaggio")) return 2;
    return 3;
  };
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => rank(left.entry.bits.choice) - rank(right.entry.bits.choice) || left.index - right.index)
    .map((item) => item.entry);
}

function isGeneralNotes(name: string): boolean {
  return name.toLocaleLowerCase("it").includes("note generali");
}

function withNotesLast<T extends { name: string }>(items: T[]): T[] {
  return [...items.filter((item) => !isGeneralNotes(item.name)), ...items.filter((item) => isGeneralNotes(item.name))];
}

function SuspendedDoneCheck({
  done,
  large,
  disabled,
  later,
  onToggle,
}: {
  done: boolean;
  large: boolean;
  disabled: boolean;
  later?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      disabled={disabled}
      aria-label={done ? "Segna come non fatto" : "Segna come fatto"}
      onClick={onToggle}
      className={cn(
        "inline-flex shrink-0 items-center rounded-lg transition-colors",
        large ? "h-9 gap-2 px-2" : "h-6 gap-1 px-1",
        disabled
          ? "cursor-not-allowed text-muted-foreground opacity-60"
          : done && later
          ? "bg-muted text-muted-foreground hover:bg-muted/80"
          : done
            ? "bg-green-500/15 text-green-800 hover:bg-green-500/25 dark:text-green-200"
            : "text-foreground/80 hover:bg-muted/80",
      )}
    >
      <span
        className={cn(
          "inline-flex items-center justify-center border-2 shadow-sm transition-all",
          large ? "h-6 w-6 rounded-md" : "h-4 w-4 rounded-[4px]",
          disabled
            ? cn("border-muted-foreground/60 shadow-none", done ? "bg-muted-foreground/70 text-white" : "bg-muted")
            : done && later
            ? "border-muted-foreground/50 bg-muted-foreground/70 text-white"
            : done
              ? "border-green-600 bg-green-600 text-white dark:border-green-400 dark:bg-green-500"
              : "border-indigo-500 bg-background dark:border-indigo-300",
        )}
      >
        {done ? <Check className={large ? "h-4 w-4" : "h-3 w-3"} strokeWidth={3} /> : null}
      </span>
      <span className={cn("font-semibold", large ? "text-sm" : "text-[11px]")}>Fatto</span>
    </button>
  );
}

function apartmentCodeKey(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const digits = trimmed.replace(/^0+/, "");
  return digits || trimmed;
}

function matchingDaySuspendedNotes(notes: HandoverSuspendedNote[], dayApartmentCodes?: string[]): HandoverSuspendedNote[] {
  if (!dayApartmentCodes?.length) return [];
  const dayCodes = new Set<string>();
  for (const code of dayApartmentCodes) {
    const key = apartmentCodeKey(code);
    if (key) dayCodes.add(key);
  }
  if (dayCodes.size === 0) return [];
  return sortSuspendedNotes(notes.filter((note) => {
    if (!suspendedHasContent(note) || note.done) return false;
    const key = apartmentCodeKey(note.adamCode);
    return Boolean(key && dayCodes.has(key));
  }));
}

function PriorityPicker({
  priority,
  onChange,
}: {
  priority: SuspendedPriority;
  onChange: (priority: SuspendedPriority) => void;
}) {
  const [open, setOpen] = useState(false);
  if (priority !== "base") {
    return (
      <button
        type="button"
        aria-label="Togli la priorità"
        title="Togli la priorità"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-muted"
        onClick={(event) => {
          event.stopPropagation();
          onChange("base");
        }}
      >
        <PriorityMark priority={priority} />
      </button>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Scegli la priorità"
          title="Scegli la priorità"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          onClick={(event) => event.stopPropagation()}
        >
          <Star className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="z-[80] flex w-auto gap-1 p-1" data-viewer-allow="">
        {(["importante", "urgente"] as const).map((choice) => (
          <button
            key={choice}
            type="button"
            aria-label={suspendedPriorityLabel(choice)}
            title={suspendedPriorityLabel(choice)}
            className={cn(
              "inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-muted",
              choice === "importante" ? "bg-yellow-100 dark:bg-yellow-950/50" : "bg-red-100 dark:bg-red-950/50",
            )}
            onClick={() => {
              onChange(choice);
              setOpen(false);
            }}
          >
            <PriorityMark priority={choice} />
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function shiftSuspendedGroup(notes: HandoverSuspendedNote[], activeKeys: string[], steps: number): HandoverSuspendedNote[] {
  if (steps === 0 || activeKeys.length === 0) return notes;
  const keySet = new Set(activeKeys);
  const pinned = notes.filter((note) => note.pinned);
  const loose = notes.filter((note) => !note.pinned);
  const move = (group: HandoverSuspendedNote[]) => {
    const picked = group.filter((note) => keySet.has(note.key));
    if (picked.length === 0) return group;
    const first = group.findIndex((note) => keySet.has(note.key));
    const start = Math.max(0, Math.min(group.length - picked.length, first + steps));
    const next = group.filter((note) => !keySet.has(note.key));
    next.splice(start, 0, ...picked);
    return next;
  };
  const movingPinned = activeKeys.every((key) => notes.find((note) => note.key === key)?.pinned);
  return movingPinned ? [...move(pinned), ...loose] : [...pinned, ...move(loose)];
}

function SuspendedReorderDialog({
  open,
  notes,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  notes: HandoverSuspendedNote[];
  onOpenChange: (open: boolean) => void;
  onSave: (orderedKeys: string[]) => void;
}) {
  const [draft, setDraft] = useState<HandoverSuspendedNote[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [dragKeys, setDragKeys] = useState<string[]>([]);
  const dragRef = useRef<{
    keys: string[];
    pressedKey: string;
    startY: number;
    origin: HandoverSuspendedNote[];
    rowHeight: number;
    moved: boolean;
  } | null>(null);

  const notesRef = useRef(notes);
  notesRef.current = notes;
  useEffect(() => {
    if (!open) return;
    setDraft(sortSuspendedNotes(notesRef.current.filter(suspendedHasContent), "custom"));
    setSelected([]);
    setDragKeys([]);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = event.clientY - drag.startY;
      if (!drag.moved && Math.abs(delta) < 10) return;
      drag.moved = true;
      const steps = Math.round(delta / drag.rowHeight);
      if (steps === 0) return;
      setDraft(shiftSuspendedGroup(drag.origin, drag.keys, steps));
    };
    const onUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragKeys([]);
      if (!drag || drag.moved) return;
      setSelected((current) =>
        current.includes(drag.pressedKey) ? current.filter((key) => key !== drag.pressedKey) : [...current, drag.pressedKey],
      );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onSave(draft.map((note) => note.key));
        onOpenChange(next);
      }}
    >
      <DialogContent data-viewer-allow="" className="flex max-h-[85vh] max-w-lg flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Ordine personalizzato</DialogTitle>
          <DialogDescription>
            Clicca per selezionarle, anche più di una. Trascina la riga da qualsiasi punto: il gruppo si sposta insieme. Le fissate restano in alto.
          </DialogDescription>
        </DialogHeader>
        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
          {draft.map((note, index) => {
            const isSelected = selected.includes(note.key);
            const isDragging = dragKeys.includes(note.key);
            const title = note.title.trim() || note.customerName.trim() || note.adamCode.trim() || "Nota sospesa";
            return (
              <li
                key={note.key}
                className={cn(
                  "flex touch-none select-none items-center gap-2 rounded-lg border bg-card px-2 py-2",
                  (isSelected || isDragging) && "border-custom-blue bg-custom-blue-light",
                  "cursor-grab active:cursor-grabbing",
                )}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  const rowHeight = Math.max(36, event.currentTarget.getBoundingClientRect().height + 6);
                  const chosen = selected.includes(note.key)
                    ? selected.filter((key) => {
                        const row = draft.find((item) => item.key === key);
                        return Boolean(row && row.pinned === note.pinned);
                      })
                    : [note.key];
                  dragRef.current = {
                    keys: chosen.length > 0 ? chosen : [note.key],
                    pressedKey: note.key,
                    startY: event.clientY,
                    origin: draft,
                    rowHeight,
                    moved: false,
                  };
                  setDragKeys(chosen.length > 0 ? chosen : [note.key]);
                }}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground" aria-hidden>
                  <GripVertical className="h-4 w-4" />
                </span>
                <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                {note.pinned ? <Pin className="h-3.5 w-3.5 shrink-0 text-custom-blue" /> : null}
                {note.priority !== "base" ? <PriorityMark priority={note.priority} /> : null}
                {note.adamCode.trim() ? <AdamCodeChip code={note.adamCode} /> : null}
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
                {note.customerName.trim() ? <CustomerChip name={note.customerName} /> : null}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-end gap-2">
          {selected.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="mr-auto h-9 w-9"
              aria-label="Esci dalla selezione"
              title="Esci dalla selezione"
              onClick={() => setSelected([])}
            >
              <X className="h-4 w-4" />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onSave(draft.map((note) => note.key));
              onOpenChange(false);
            }}
          >
            Chiudi
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SuspendedReadSection({
  notes,
  onDone,
  history = false,
  editing = false,
  onAdd,
  onChange,
  onRemove,
  onReorder,
  canEditRequestedDate = false,
}: {
  notes: HandoverSuspendedNote[];
  onDone?: (key: string, done: boolean) => void;
  history?: boolean;
  editing?: boolean;
  onAdd?: () => void;
  onChange?: (key: string, next: HandoverSuspendedNote) => void;
  onRemove?: (key: string) => void;
  onReorder?: (orderedKeys: string[]) => void;
  canEditRequestedDate?: boolean;
}) {
  const [sortMode, setSortMode] = useState<SuspendedSort>("priority");
  const [reorderOpen, setReorderOpen] = useState(false);
  const [frozenKeys, setFrozenKeys] = useState<string[] | null>(null);
  const sortModeRef = useRef(sortMode);
  useEffect(() => {
    if (!editing) {
      sortModeRef.current = sortMode;
      setFrozenKeys(null);
      return;
    }
    const sortChanged = sortModeRef.current !== sortMode;
    sortModeRef.current = sortMode;
    setFrozenKeys((current) => {
      if (current == null || sortChanged) return sortSuspendedNotes(notes, sortMode).map((note) => note.key);
      const present = new Set(notes.map((note) => note.key));
      const kept = current.filter((key) => present.has(key));
      const added = notes.filter((note) => !kept.includes(note.key)).map((note) => note.key);
      return [...kept, ...added];
    });
  }, [editing, notes, sortMode]);
  const visible = useMemo(() => {
    if (!editing || frozenKeys == null) {
      return sortSuspendedNotes(editing ? notes : notes.filter(suspendedHasContent), sortMode);
    }
    const byKey = new Map(notes.map((note) => [note.key, note]));
    return frozenKeys.map((key) => byKey.get(key)).filter((note): note is HandoverSuspendedNote => Boolean(note));
  }, [editing, frozenKeys, notes, sortMode]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<"all" | SuspendedPriority>("all");
  const [pinNote, setPinNote] = useState<HandoverSuspendedNote | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [reopenNote, setReopenNote] = useState<HandoverSuspendedNote | null>(null);
  const [reopenOpen, setReopenOpen] = useState(false);
  const knownKeys = useRef<Set<string> | null>(null);
  useEffect(() => {
    const keys = new Set(notes.map((note) => note.key));
    if (editing && knownKeys.current) {
      const added = notes.find((note) => !knownKeys.current?.has(note.key));
      if (added) setOpenKey(added.key);
    }
    knownKeys.current = keys;
  }, [editing, notes]);
  const filtered = visible.filter((note) => {
    if (editing && !suspendedHasContent(note)) return true;
    if (priorityFilter !== "all" && note.priority !== priorityFilter) return false;
    return suspendedMatchesSearch(note, search);
  });
  const addNote = () => {
    setSearch("");
    setPriorityFilter("all");
    onAdd?.();
  };
  const columnCount = history ? 8 : 7;
  if (visible.length === 0) {
    return (
      <div className="space-y-3">
        <p className="px-1 py-6 text-center text-sm text-muted-foreground">
          {history ? "Nessuna nota sospesa completata." : "Nessuna nota sospesa aperta."}
        </p>
        {editing ? (
          <div className="flex flex-wrap items-center gap-2 px-1 py-1">
            <AddButton onClick={addNote}>Aggiungi</AddButton>
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
          Cerca
          <Input
            value={search}
            data-viewer-allow=""
            placeholder="Cliente, codice ADAM, indirizzo, note…"
            className={fieldClass}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="flex min-w-[140px] flex-col gap-1 text-xs font-medium text-muted-foreground">
          Priorità
          <select
            className={cn(fieldClass, "w-full rounded-md border px-2 text-foreground")}
            value={priorityFilter}
            data-viewer-allow=""
            onChange={(event) => setPriorityFilter(event.target.value as "all" | SuspendedPriority)}
          >
            <option value="all">Tutte</option>
            <option value="urgente">Urgente</option>
            <option value="importante">Importante</option>
            <option value="base">Base</option>
          </select>
        </label>
        <label className="flex min-w-[190px] flex-col gap-1 text-xs font-medium text-muted-foreground">
          Riordina
          <span className="flex items-center gap-1">
            <select
              className={cn(fieldClass, "w-full rounded-md border px-2 text-foreground")}
              value={sortMode}
              data-viewer-allow=""
              onChange={(event) => setSortMode(event.target.value as SuspendedSort)}
            >
              <option value="insertion">Ordine di inserimento</option>
              <option value="customer">Ordine di Cliente</option>
              <option value="priority">Ordine di Priorità</option>
              <option value="custom">Ordine Personalizzato</option>
            </select>
            {onReorder && sortMode === "custom" ? (
              <button
                type="button"
                aria-label="Modifica ordine personalizzato"
                title="Modifica ordine personalizzato"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted"
                onClick={() => {
                  setSortMode("custom");
                  setReorderOpen(true);
                }}
              >
                <Pencil className="h-4 w-4" />
              </button>
            ) : null}
          </span>
        </label>
      </div>
      {onReorder ? (
        <SuspendedReorderDialog
          open={reorderOpen}
          notes={notes}
          onOpenChange={setReorderOpen}
          onSave={onReorder}
        />
      ) : null}
      {filtered.length === 0 ? (
        <p className="px-1 py-6 text-center text-sm text-muted-foreground">Nessuna nota con questa ricerca.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <thead className="bg-muted/60 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="w-8 px-1 py-2" />
                <th className="w-[18%] px-2 py-2">Cliente</th>
                <th className="w-[22%] px-2 py-2">Titolo</th>
                <th className="w-24 px-2 py-2">Codice ADAM</th>
                <th className="w-[28%] px-2 py-2">Indirizzo</th>
                <th className="w-20 px-2 py-2">Richiesta</th>
                {history ? <th className="w-20 px-2 py-2">Completata</th> : null}
                <th className="w-[4.5rem] px-1 py-2">Fatto</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((note) => {
                const closed = openKey !== note.key;
                const title = note.title.trim();
                return (
                  <Fragment key={note.key}>
                    <tr
                      className={cn(
                        "cursor-pointer border-t border-border align-middle",
                        suspendedRowTone(note, history),
                      )}
                      onClick={() => setOpenKey((current) => (editing ? note.key : current === note.key ? null : note.key))}
                    >
                      <td className="px-1 py-1.5">
                        {editing ? (
                          <button
                            type="button"
                            aria-expanded={!closed}
                            aria-label={closed ? "Apri nota sospesa" : "Chiudi nota sospesa"}
                            onClick={(event) => {
                              event.stopPropagation();
                              setOpenKey((current) => (current === note.key ? null : note.key));
                            }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        ) : note.pinned && !history && note.priority !== "base" ? (
                          <span className="inline-flex h-7 w-7 items-center justify-center" aria-label="Nota fissata con priorità">
                            <Pin
                              className={cn(
                                "h-3.5 w-3.5",
                                note.priority === "urgente" ? "text-red-500" : "text-yellow-500",
                              )}
                            />
                          </span>
                        ) : note.priority !== "base" ? (
                          <span className="inline-flex h-7 w-7 items-center justify-center">
                            <PriorityMark priority={note.priority} />
                          </span>
                        ) : note.pinned && !history ? (
                          <span className="inline-flex h-7 w-7 items-center justify-center" aria-label="Nota fissata">
                            <Pin className="h-3.5 w-3.5 text-custom-blue" />
                          </span>
                        ) : (
                          <span className="inline-flex h-7 w-7" />
                        )}
                      </td>
                      <td className="px-2 py-1.5 align-top">
                        {editing ? (
                          <CustomerNameField
                            value={note.customerName}
                            onChange={(customerName) => onChange?.(note.key, { ...note, customerName })}
                          />
                        ) : (
                          <CustomerChip name={note.customerName} />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {editing ? (
                            <Input
                              className={cn(fieldClass, "h-8 min-w-0 flex-1 px-2 font-semibold uppercase")}
                              value={note.title}
                              onChange={(event) => onChange?.(note.key, { ...note, title: event.target.value.toLocaleUpperCase("it") })}
                            />
                          ) : (
                            <button
                              type="button"
                              aria-expanded={!closed}
                              className="block min-h-7 min-w-0 flex-1 truncate text-left font-semibold tracking-wide"
                              title={title || undefined}
                            >
                              {title}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {editing ? (
                          <AdamCodeField
                            value={note.adamCode}
                            onCodice={(codice, via, customerName) => onChange?.(note.key, {
                              ...note,
                              adamCode: codice,
                              addressClient: via ?? note.addressClient,
                              customerName: customerName ?? note.customerName,
                            })}
                          />
                        ) : (
                          <AdamCodeChip code={note.adamCode} />
                        )}
                      </td>
                      <td className="whitespace-normal break-words px-2 py-1.5 align-top">
                        {editing ? (
                          <StreetField
                            value={note.addressClient}
                            onStreet={(addressClient) => onChange?.(note.key, { ...note, addressClient })}
                            onPick={(addressClient, adamCode, customerName) => onChange?.(note.key, {
                              ...note,
                              addressClient,
                              adamCode,
                              customerName: customerName ?? note.customerName,
                            })}
                          />
                        ) : (
                          note.addressClient.trim() || "—"
                        )}
                      </td>
                      <td
                        className="whitespace-nowrap px-2 py-1.5"
                        title={`Data richiesta: ${formatNoteDate(note.requestedDate)}`}
                        onClick={(event) => {
                          if (editing && canEditRequestedDate) event.stopPropagation();
                        }}
                      >
                        {editing && canEditRequestedDate ? (
                          <RequestedDateButton
                            value={note.requestedDate}
                            onChange={(requestedDate) => onChange?.(note.key, { ...note, requestedDate })}
                          />
                        ) : (
                          formatShortNoteDate(note.requestedDate)
                        )}
                      </td>
                      {history ? (
                        <td className="whitespace-nowrap px-2 py-1.5" title={note.completedDate ? `Data completamento: ${formatNoteDate(note.completedDate)}` : undefined}>
                          {note.completedDate ? formatShortNoteDate(note.completedDate) : "—"}
                        </td>
                      ) : null}
                      <td className="px-2 py-1.5" onClick={(event) => event.stopPropagation()}>
                        <SuspendedDoneCheck
                          done={note.done}
                          large={false}
                          disabled={!onDone || editing}
                          onToggle={() => {
                            if (history && note.done) {
                              setReopenNote(note);
                              setReopenOpen(true);
                              return;
                            }
                            if (!note.done && note.pinned) {
                              setPinNote(note);
                              setPinOpen(true);
                              return;
                            }
                            onDone?.(note.key, !note.done);
                          }}
                        />
                      </td>
                    </tr>
                    {!closed ? (
                      <tr className={cn(suspendedRowTone(note, history) || "bg-muted/30")}>
                        <td colSpan={columnCount} className="px-3 py-2">
                          {editing ? (
                            <div className="space-y-2" onClick={(event) => event.stopPropagation()}>
                              <NoteRichTextField
                                value={note.notes}
                                placeholder="Note"
                                className="min-h-[56px] resize-y border-border/70 text-sm shadow-none"
                                onChange={(notes) => onChange?.(note.key, { ...note, notes })}
                              />
                              <div className="flex items-center justify-end gap-1">
                                {!history ? (
                                  <button
                                    type="button"
                                    aria-pressed={note.pinned}
                                    aria-label={note.pinned ? "Togli dalle fissate" : "Fissa la nota"}
                                    title={note.pinned ? "Togli dalle fissate" : "Fissa la nota"}
                                    className={cn(
                                      "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-2",
                                      note.pinned
                                        ? "border-custom-blue bg-custom-blue-light text-custom-blue"
                                        : "border-border bg-background text-muted-foreground hover:bg-muted",
                                    )}
                                    onClick={() => onChange?.(note.key, { ...note, pinned: !note.pinned })}
                                  >
                                    <Pin className="h-3.5 w-3.5" />
                                  </button>
                                ) : null}
                                <PriorityPicker
                                  priority={note.priority}
                                  onChange={(priority) => onChange?.(note.key, { ...note, priority })}
                                />
                                <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground" onClick={() => onRemove?.(note.key)}>
                                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                                  Rimuovi
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              {!noteRichTextIsEmpty(note.notes) ? (
                                <NoteRichTextView value={note.notes} className="text-sm leading-5 text-foreground" />
                              ) : (
                                <p className="text-sm text-muted-foreground">Nessun testo.</p>
                              )}
                              <div className="mt-2 flex flex-wrap justify-end gap-x-3 text-xs font-medium text-muted-foreground">
                                <span title={`Data richiesta: ${formatNoteDate(note.requestedDate)}`}>{formatWeekdayNoteDate(note.requestedDate)}</span>
                                {history && note.completedDate ? (
                                  <span title={`Data completamento: ${formatNoteDate(note.completedDate)}`}>
                                    Completata il {formatNoteDate(note.completedDate)}
                                  </span>
                                ) : null}
                              </div>
                            </>
                          )}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <div className="flex flex-wrap items-center gap-2 px-1 py-1">
          <AddButton onClick={addNote}>Aggiungi</AddButton>
        </div>
      ) : null}
      <AlertDialog open={pinOpen} onOpenChange={setPinOpen}>
        <AlertDialogContent data-viewer-allow="">
          <AlertDialogHeader>
            <AlertDialogTitle>Nota fissata</AlertDialogTitle>
            <AlertDialogDescription>
              Questa nota è fissata. Sei sicuro di volerla segnare come completata?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pinNote) onDone?.(pinNote.key, true);
                setPinOpen(false);
              }}
            >
              Segna come completata
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <AlertDialogContent data-viewer-allow="">
          <AlertDialogHeader>
            <AlertDialogTitle>Nota già completata</AlertDialogTitle>
            <AlertDialogDescription>
              {reopenNote?.completedDate
                ? `Questa nota è già stata completata il ${formatNoteDate(reopenNote.completedDate)}. Sei sicuro di volerla riaprire?`
                : "Questa nota è già stata completata. Sei sicuro di volerla riaprire?"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (reopenNote) onDone?.(reopenNote.key, false);
                setReopenOpen(false);
              }}
            >
              Riapri
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function OperativeSuspendedSection({
  notes,
  onDone,
  glow = false,
}: {
  notes: HandoverSuspendedNote[];
  onDone?: (key: string, done: boolean) => void;
  glow?: boolean;
}) {
  const compact = useCompactNotes();
  const visible = sortSuspendedNotes(notes.filter(suspendedHasContent));
  const [open, setOpen] = useState(true);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [pinNote, setPinNote] = useState<HandoverSuspendedNote | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  if (visible.length === 0) return null;
  const tone = noteSuspendedTone();
  return (
    <section
      id={`handover-cat-${SUSPENDED_NOTES_CATEGORY_ID}`}
      className={cn(
        "scroll-mt-14 overflow-hidden rounded-xl border bg-card shadow-sm",
        glow ? "note-suspended-shine" : tone.border,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex w-full items-center gap-2 px-3 py-1.5 text-left",
          tone.header,
          open && "border-b",
          glow ? "border-yellow-400" : tone.border,
        )}
      >
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 transition-transform", tone.title, !open && "-rotate-90")} />
        <h3 className={cn("text-sm font-semibold", tone.title)}>Note Sospese</h3>
        <span className="ml-auto rounded-full bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border/80">
          {visible.length}
        </span>
      </button>
      {open ? (
        compact ? (
          <ul>
            {visible.map((note) => {
              const closed = openKey !== note.key;
              const title = note.title.trim();
              return (
                <li
                  key={note.id ?? note.key}
                  className={cn("border-t border-border", suspendedRowTone(note, false))}
                >
                  <div
                    className="flex cursor-pointer items-start gap-1.5 px-2 py-2"
                    onClick={() => setOpenKey((current) => (current === note.key ? null : note.key))}
                  >
                    <button
                      type="button"
                      aria-expanded={!closed}
                      aria-label={closed ? "Apri nota sospesa" : "Chiudi nota sospesa"}
                      onClick={(event) => {
                        event.stopPropagation();
                        setOpenKey((current) => (current === note.key ? null : note.key));
                      }}
                      className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                    >
                      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", closed && "-rotate-90")} />
                    </button>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {note.pinned && note.priority !== "base" ? (
                          <span className="inline-flex shrink-0 items-center" aria-label="Nota fissata con priorità" title="Nota fissata con priorità">
                            <Pin
                              className={cn(
                                "h-3.5 w-3.5",
                                note.priority === "urgente" ? "text-red-500" : "text-yellow-500",
                              )}
                            />
                          </span>
                        ) : note.priority !== "base" ? (
                          <PriorityMark priority={note.priority} />
                        ) : note.pinned ? (
                          <span className="inline-flex shrink-0 items-center" aria-label="Nota fissata" title="Nota fissata">
                            <Pin className="h-3.5 w-3.5 text-custom-blue" />
                          </span>
                        ) : null}
                        <CustomerChip name={note.customerName} />
                        <AdamCodeChip code={note.adamCode} />
                      </div>
                      {title ? <p className="font-semibold tracking-wide">{title}</p> : null}
                      <p className="text-sm leading-5 text-foreground/90">{note.addressClient.trim() || "—"}</p>
                      <p className="text-xs text-muted-foreground" title={`Data richiesta: ${formatNoteDate(note.requestedDate)}`}>
                        {formatShortNoteDate(note.requestedDate)}
                      </p>
                    </div>
                    <div className="shrink-0 pt-0.5" onClick={(event) => event.stopPropagation()}>
                      <SuspendedDoneCheck
                        done={note.done}
                        large={false}
                        disabled={!onDone}
                        onToggle={() => {
                          if (!note.done && note.pinned) {
                            setPinNote(note);
                            setPinOpen(true);
                            return;
                          }
                          onDone?.(note.key, !note.done);
                        }}
                      />
                    </div>
                  </div>
                  {!closed ? (
                    <div className="px-3 pb-2">
                      {!noteRichTextIsEmpty(note.notes) ? (
                        <NoteRichTextView value={note.notes} className="text-sm leading-5 text-foreground" />
                      ) : (
                        <p className="text-sm text-muted-foreground">Nessun testo.</p>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <thead className="bg-muted/60 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="w-8 px-1 py-2" />
                <th className="w-[18%] px-2 py-2">Cliente</th>
                <th className="w-[22%] px-2 py-2">Titolo</th>
                <th className="w-24 px-2 py-2">Codice ADAM</th>
                <th className="px-2 py-2">Indirizzo</th>
                <th className="w-20 px-2 py-2">Richiesta</th>
                <th className="w-[4.5rem] px-1 py-2">Fatto</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((note) => {
                const closed = openKey !== note.key;
                const title = note.title.trim();
                return (
                  <Fragment key={note.id ?? note.key}>
                    <tr
                      className={cn("cursor-pointer border-t border-border align-middle", suspendedRowTone(note, false))}
                      onClick={() => setOpenKey((current) => (current === note.key ? null : note.key))}
                    >
                      <td className="px-1 py-1.5">
                        <button
                          type="button"
                          aria-expanded={!closed}
                          aria-label={closed ? "Apri nota sospesa" : "Chiudi nota sospesa"}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpenKey((current) => (current === note.key ? null : note.key));
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                        >
                          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", closed && "-rotate-90")} />
                        </button>
                      </td>
                      <td className="px-2 py-1.5 align-top">
                        <span className="inline-flex max-w-full items-center gap-1">
                          {note.pinned && note.priority !== "base" ? (
                            <span className="inline-flex shrink-0 items-center" aria-label="Nota fissata con priorità" title="Nota fissata con priorità">
                              <Pin
                                className={cn(
                                  "h-3.5 w-3.5",
                                  note.priority === "urgente" ? "text-red-500" : "text-yellow-500",
                                )}
                              />
                            </span>
                          ) : note.priority !== "base" ? (
                            <PriorityMark priority={note.priority} />
                          ) : note.pinned ? (
                            <span className="inline-flex shrink-0 items-center" aria-label="Nota fissata" title="Nota fissata">
                              <Pin className="h-3.5 w-3.5 text-custom-blue" />
                            </span>
                          ) : null}
                          <CustomerChip name={note.customerName} />
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="block min-w-0 truncate font-semibold tracking-wide" title={title || undefined}>
                          {title}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <AdamCodeChip code={note.adamCode} />
                      </td>
                      <td className="whitespace-normal break-words px-2 py-1.5 align-top">{note.addressClient.trim() || "—"}</td>
                      <td className="whitespace-nowrap px-2 py-1.5" title={`Data richiesta: ${formatNoteDate(note.requestedDate)}`}>
                        {formatShortNoteDate(note.requestedDate)}
                      </td>
                      <td className="px-2 py-1.5" onClick={(event) => event.stopPropagation()}>
                        <SuspendedDoneCheck
                          done={note.done}
                          large={false}
                          disabled={!onDone}
                          onToggle={() => {
                            if (!note.done && note.pinned) {
                              setPinNote(note);
                              setPinOpen(true);
                              return;
                            }
                            onDone?.(note.key, !note.done);
                          }}
                        />
                      </td>
                    </tr>
                    {!closed ? (
                      <tr className={cn(suspendedRowTone(note, false) || "bg-muted/30")}>
                        <td colSpan={7} className="px-3 py-2">
                          {!noteRichTextIsEmpty(note.notes) ? (
                            <NoteRichTextView value={note.notes} className="text-sm leading-5 text-foreground" />
                          ) : (
                            <p className="text-sm text-muted-foreground">Nessun testo.</p>
                          )}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        )
      ) : null}
      <AlertDialog open={pinOpen} onOpenChange={setPinOpen}>
        <AlertDialogContent data-viewer-allow="">
          <AlertDialogHeader>
            <AlertDialogTitle>Nota fissata</AlertDialogTitle>
            <AlertDialogDescription>
              Questa nota è fissata. Sei sicuro di volerla segnare come completata?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pinNote) onDone?.(pinNote.key, true);
                setPinOpen(false);
              }}
            >
              Segna come completata
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function operativeEntryMatchesSearch(
  category: HandoverCategory,
  entry: HandoverEntry,
  packages: MaterialPackage[],
  search: string,
  structures: ActiveStructure[] = [],
): boolean {
  const query = search.trim().toLocaleLowerCase("it");
  if (!query) return true;
  const bits = readEntry(category, entry, packages, structures);
  const blob = [
    category.name,
    entry.customerName,
    bits.code,
    bits.street,
    bits.choice,
    bits.time,
    bits.billing,
    ...bits.reasons.map((reason) => `${reason.label} ${reason.text}`),
    ...bits.notes,
    ...bits.materials.map((item) => item.label),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase("it");
  return blob.includes(query);
}

function OperativeCategoryTable({
  category,
  entries,
  packages,
  catalog,
  editing = false,
  actions,
  onEntry,
  onRemove,
  onRemoveCatalog,
  onCreatePackage,
  onUpdatePackage,
  onRemovePackage,
}: {
  category: HandoverCategory;
  entries: HandoverEntry[];
  packages: MaterialPackage[];
  catalog?: CatalogMaterial[];
  editing?: boolean;
  actions?: ReactNode;
  onEntry?: (entryKey: string, next: HandoverEntry) => void;
  onRemove?: (entryKey: string) => void;
  onRemoveCatalog?: (materialId: number) => void;
  onCreatePackage?: (name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onUpdatePackage?: (packageId: number, name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onRemovePackage?: (packageId: number) => void;
}) {
  const compact = useCompactNotes();
  const structures = useContext(ActiveStructuresContext);
  const premiumByCode = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const row of structures) {
      if (row.premium) map.set(row.logisticCode.trim().toLowerCase(), true);
    }
    return map;
  }, [structures]);
  const tone = noteCategoryTone(category.id, category.dayOnly);
  const hasCode = category.fields.some((field) => field.kind === "adam_code");
  const hasStreet = category.fields.some((field) => field.kind === "street");
  const hasChoice = category.fields.some((field) => field.kind === "choice");
  const hasTime = category.fields.some((field) => field.kind === "time");
  const reasonField = category.fields.find((field) => field.kind === "text");
  const hasMaterials = category.fields.some((field) => field.kind === "materials");
  const hasBilling = category.fields.some((field) => field.kind === "yes_no");
  const notesOnly = !hasCode && !hasStreet && !hasChoice && !hasTime && !reasonField && !hasMaterials && !hasBilling;
  const columnCount =
    2 +
    (hasCode ? 1 : 0) +
    (hasStreet ? 1 : 0) +
    (hasChoice ? 1 : 0) +
    (hasTime ? 1 : 0) +
    (reasonField ? 1 : 0) +
    (hasMaterials ? 1 : 0) +
    (hasBilling ? 1 : 0) +
    (notesOnly ? 1 : 0);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const knownKeys = useRef<Set<string> | null>(null);
  useEffect(() => {
    const keys = new Set(entries.map((entry) => entry.key));
    if (editing && knownKeys.current) {
      const added = entries.find((entry) => !knownKeys.current?.has(entry.key));
      if (added) setOpenKey(added.key);
    }
    knownKeys.current = keys;
  }, [editing, entries]);
  const straordinaria = category.name.toLocaleLowerCase("it").includes("straordinar");

  const setValue = (entry: HandoverEntry, fieldId: number, value: string) => {
    onEntry?.(entry.key, { ...entry, values: { ...entry.values, [String(fieldId)]: value } });
  };

  return (
    <section
      id={`handover-cat-${category.id}`}
      className={cn("scroll-mt-14 overflow-hidden rounded-xl border bg-card shadow-sm", tone.border)}
    >
      <header className={cn("flex items-center justify-between gap-3 border-b px-3 py-1.5", tone.header, tone.border)}>
        <h3 className={cn("text-sm font-semibold", tone.title)}>{category.name}</h3>
        <span className="rounded-full bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border/80">
          {entries.length}
        </span>
      </header>
      {entries.length === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">
          {editing ? "Nessuna voce in questa categoria." : "Nessuna nota per questa data."}
        </p>
      ) : compact ? (
        <ul>
          {entries.map((entry) => {
            const bits = readEntry(category, entry, packages, structures);
            const closed = openKey !== entry.key;
            const clock = bits.time ? bits.time.replace(/^0(\d:)/, "$1") : null;
            const premium = bits.code ? premiumByCode.has(bits.code.trim().toLowerCase()) : false;
            const codeField = category.fields.find((field) => field.kind === "adam_code");
            const streetField = category.fields.find((field) => field.kind === "street");
            const choiceField = category.fields.find((field) => field.kind === "choice");
            const timeField = category.fields.find((field) => field.kind === "time");
            const billingField = category.fields.find((field) => field.kind === "yes_no");
            const notesField = category.fields.find((field) => field.kind === "long_text");
            const materialsField = category.fields.find((field) => field.kind === "materials");
            const choiceVisible = choiceField ? isFieldVisible(choiceField, entry, category.fields) : false;
            const timeVisible = timeField ? isFieldVisible(timeField, entry, category.fields) : false;
            const billingVisible = billingField ? isFieldVisible(billingField, entry, category.fields) : false;
            const materialsVisible = materialsField ? isFieldVisible(materialsField, entry, category.fields) : false;
            return (
              <li key={entry.id ?? entry.key} className="border-t border-border">
                <div
                  className="flex cursor-pointer items-start gap-1.5 px-2 py-2 hover:bg-muted/40"
                  onClick={() => setOpenKey((current) => (editing ? entry.key : current === entry.key ? null : entry.key))}
                >
                  <button
                    type="button"
                    aria-expanded={!closed}
                    aria-label={closed ? "Apri voce" : "Chiudi voce"}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenKey((current) => (current === entry.key ? null : entry.key));
                    }}
                    className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                  >
                    {editing ? <Pencil className="h-3.5 w-3.5" /> : <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", closed && "-rotate-90")} />}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1.5" onClick={(event) => editing && event.stopPropagation()}>
                    {editing ? (
                      <CustomerNameField
                        value={entry.customerName}
                        onChange={(customerName) => onEntry?.(entry.key, { ...entry, customerName })}
                      />
                    ) : (
                      <CustomerChip name={entry.customerName} />
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hasCode ? (
                        editing && codeField ? (
                          <AdamCodeField
                            value={entry.values[String(codeField.id)] ?? ""}
                            onCodice={(codice, via, customerName) => {
                              const values = { ...entry.values, [String(codeField.id)]: codice };
                              if (via && streetField) values[String(streetField.id)] = via;
                              onEntry?.(entry.key, {
                                ...entry,
                                values,
                                customerName: customerName ?? entry.customerName,
                              });
                            }}
                          />
                        ) : bits.code ? (
                          <span
                            className={cn(
                              "inline-flex items-center rounded-lg border px-2 py-0.5 font-mono text-sm font-bold tracking-wide",
                              straordinaria
                                ? "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300"
                                : premium
                                  ? "border-yellow-600 bg-yellow-500/30 text-yellow-800 dark:border-yellow-400 dark:bg-yellow-500/40 dark:text-yellow-200"
                                  : "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200",
                            )}
                          >
                            {bits.code}
                          </span>
                        ) : null
                      ) : null}
                      {hasChoice ? (
                        editing && choiceField && choiceVisible ? (
                          <select
                            className={cn(fieldClass, "h-8 min-w-[7rem] rounded-md border px-1 text-foreground")}
                            value={entry.values[String(choiceField.id)] ?? ""}
                            onChange={(event) => setValue(entry, choiceField.id, event.target.value)}
                          >
                            <option value="">—</option>
                            {choiceField.options.map((option) => (
                              <option key={option.id} value={String(option.id)}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        ) : bits.choice ? (
                          <span className={cn("inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase", noteChoiceChipClass(bits.choice))}>
                            {bits.choice}
                          </span>
                        ) : null
                      ) : null}
                      {hasTime ? (
                        editing && timeField && timeVisible ? (
                          <Input
                            type="time"
                            className={cn(fieldClass, "h-8 w-[7.5rem] px-1")}
                            value={entry.values[String(timeField.id)] ?? ""}
                            onChange={(event) => setValue(entry, timeField.id, event.target.value)}
                          />
                        ) : clock ? (
                          <span className={cn("inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold", noteDeadlineChipClass(bits.choice, tone.chip))}>
                            {clock}
                          </span>
                        ) : null
                      ) : null}
                      {hasBilling ? (
                        editing && billingField && billingVisible ? (
                          <select
                            className={cn(fieldClass, "h-8 min-w-[6rem] rounded-md border px-1 text-foreground")}
                            value={entry.values[String(billingField.id)] ?? ""}
                            onChange={(event) => setValue(entry, billingField.id, event.target.value)}
                          >
                            <option value="">—</option>
                            <option value="1">Sì</option>
                            <option value="0">No</option>
                          </select>
                        ) : bits.billing ? (
                          <span
                            className={cn(
                              "inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase",
                              bits.billing === "Sì"
                                ? "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200"
                                : "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300",
                            )}
                          >
                            {bits.billing === "Sì" ? "Sì" : "No"}
                          </span>
                        ) : null
                      ) : null}
                    </div>
                    {hasStreet ? (
                      editing && streetField ? (
                        <StreetField
                          value={streetWithoutAlias(entry.values[String(streetField.id)] ?? "", structures, bits.code)}
                          onStreet={(via) => setValue(entry, streetField.id, via)}
                          onPick={(via, codice, customerName) => {
                            const values = { ...entry.values, [String(streetField.id)]: via };
                            if (codeField) values[String(codeField.id)] = codice;
                            onEntry?.(entry.key, {
                              ...entry,
                              values,
                              customerName: customerName ?? entry.customerName,
                            });
                          }}
                        />
                      ) : (
                        <p className="text-sm leading-5 text-foreground/90">{bits.street || "—"}</p>
                      )
                    ) : null}
                    {reasonField ? (
                      editing ? (
                        <Input
                          className={cn(fieldClass, "h-8 px-2")}
                          placeholder={reasonField.label}
                          value={entry.values[String(reasonField.id)] ?? ""}
                          onChange={(event) => setValue(entry, reasonField.id, event.target.value)}
                        />
                      ) : bits.reasons[0]?.text ? (
                        <p className="text-sm leading-5 text-foreground">
                          <span className="text-muted-foreground">{reasonField.label}: </span>
                          {bits.reasons[0].text}
                        </p>
                      ) : null
                    ) : null}
                    {hasMaterials && bits.materials.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {bits.materials.map((item) =>
                          item.items ? (
                            <Popover key={item.key}>
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  className="inline-flex items-center rounded border border-yellow-600 bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 hover:bg-yellow-200 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200 dark:hover:bg-yellow-900"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  {item.label}
                                </button>
                              </PopoverTrigger>
                              <PopoverContent align="start" className="z-[80] w-auto max-w-xs p-3 text-left text-sm">
                                {item.items.length === 0 ? (
                                  <p className="text-muted-foreground">Nessun materiale</p>
                                ) : (
                                  <ul className="space-y-1">
                                    {item.items.map((line) => (
                                      <li key={line.materialId}>{packageItemLabel(line)}</li>
                                    ))}
                                  </ul>
                                )}
                              </PopoverContent>
                            </Popover>
                          ) : (
                            <span
                              key={item.key}
                              className="inline-flex items-center rounded border border-yellow-600 bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200"
                            >
                              {item.label}
                            </span>
                          ),
                        )}
                      </div>
                    ) : null}
                    {notesOnly ? (
                      bits.notes[0] ? <p className="line-clamp-2 text-sm leading-5">{bits.notes[0]}</p> : <p className="text-sm text-muted-foreground">—</p>
                    ) : null}
                  </div>
                </div>
                {!closed ? (
                  <div className="bg-muted/30 px-3 py-2">
                    {editing ? (
                      <div className="space-y-2" onClick={(event) => event.stopPropagation()}>
                        {hasMaterials && materialsVisible && materialsField && catalog ? (
                          <MaterialPicker
                            fieldId={materialsField.id}
                            catalog={catalog}
                            packages={packages}
                            selected={entry.materials}
                            onChange={(materials) => onEntry?.(entry.key, { ...entry, materials })}
                            onRemoveCatalog={onRemoveCatalog}
                            onCreatePackage={onCreatePackage}
                            onUpdatePackage={onUpdatePackage}
                            onRemovePackage={onRemovePackage}
                          />
                        ) : null}
                        {notesField ? (
                          <Textarea
                            value={entry.values[String(notesField.id)] ?? ""}
                            placeholder="Note"
                            onChange={(event) => setValue(entry, notesField.id, event.target.value)}
                            className="min-h-[56px] resize-y border-border/70 text-sm shadow-none"
                          />
                        ) : null}
                        <div className="flex justify-end">
                          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground" onClick={() => onRemove?.(entry.key)}>
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                            Rimuovi
                          </Button>
                        </div>
                      </div>
                    ) : bits.notes.length > 0 ? (
                      bits.notes.map((note) => (
                        <p key={note} className="whitespace-pre-wrap text-sm leading-5 text-foreground">
                          {note}
                        </p>
                      ))
                    ) : (
                      <p className="text-sm text-muted-foreground">Nessun testo.</p>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <thead className="bg-muted/60 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="w-8 px-1 py-2" />
                <th className="w-[18%] px-2 py-2">Cliente</th>
                {hasCode ? <th className="w-24 px-2 py-2">Codice ADAM</th> : null}
                {hasStreet ? <th className="px-2 py-2">Via</th> : null}
                {hasChoice ? <th className="w-28 px-2 py-2">Tipo</th> : null}
                {hasTime ? <th className="w-20 px-2 py-2">Orario</th> : null}
                {reasonField ? <th className="px-2 py-2">{reasonField.label}</th> : null}
                {hasMaterials ? <th className="px-2 py-2">Materiale</th> : null}
                {hasBilling ? <th className="w-28 px-2 py-2">Fatturabile</th> : null}
                {notesOnly ? <th className="px-2 py-2">Note</th> : null}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const bits = readEntry(category, entry, packages, structures);
                const closed = openKey !== entry.key;
                const clock = bits.time ? bits.time.replace(/^0(\d:)/, "$1") : null;
                const premium = bits.code ? premiumByCode.has(bits.code.trim().toLowerCase()) : false;
                const codeField = category.fields.find((field) => field.kind === "adam_code");
                const streetField = category.fields.find((field) => field.kind === "street");
                const choiceField = category.fields.find((field) => field.kind === "choice");
                const timeField = category.fields.find((field) => field.kind === "time");
                const billingField = category.fields.find((field) => field.kind === "yes_no");
                const notesField = category.fields.find((field) => field.kind === "long_text");
                const materialsField = category.fields.find((field) => field.kind === "materials");
                const choiceVisible = choiceField ? isFieldVisible(choiceField, entry, category.fields) : false;
                const timeVisible = timeField ? isFieldVisible(timeField, entry, category.fields) : false;
                const billingVisible = billingField ? isFieldVisible(billingField, entry, category.fields) : false;
                const materialsVisible = materialsField ? isFieldVisible(materialsField, entry, category.fields) : false;
                return (
                  <Fragment key={entry.id ?? entry.key}>
                    <tr
                      className="cursor-pointer border-t border-border align-middle hover:bg-muted/40"
                      onClick={() => setOpenKey((current) => (editing ? entry.key : current === entry.key ? null : entry.key))}
                    >
                      <td className="px-1 py-1.5">
                        <button
                          type="button"
                          aria-expanded={!closed}
                          aria-label={closed ? "Apri voce" : "Chiudi voce"}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpenKey((current) => (current === entry.key ? null : entry.key));
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                        >
                          {editing ? <Pencil className="h-3.5 w-3.5" /> : <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", closed && "-rotate-90")} />}
                        </button>
                      </td>
                      <td className="px-2 py-1.5 align-top" onClick={(event) => editing && event.stopPropagation()}>
                        {editing ? (
                          <CustomerNameField
                            value={entry.customerName}
                            onChange={(customerName) => onEntry?.(entry.key, { ...entry, customerName })}
                          />
                        ) : (
                          <CustomerChip name={entry.customerName} />
                        )}
                      </td>
                      {hasCode ? (
                        <td className="px-2 py-1.5" onClick={(event) => editing && event.stopPropagation()}>
                          {editing && codeField ? (
                            <AdamCodeField
                              value={entry.values[String(codeField.id)] ?? ""}
                              onCodice={(codice, via, customerName) => {
                                const values = { ...entry.values, [String(codeField.id)]: codice };
                                if (via && streetField) values[String(streetField.id)] = via;
                                onEntry?.(entry.key, {
                                  ...entry,
                                  values,
                                  customerName: customerName ?? entry.customerName,
                                });
                              }}
                            />
                          ) : bits.code ? (
                            <span
                              className={cn(
                                "inline-flex items-center rounded-lg border px-2 py-0.5 font-mono text-sm font-bold tracking-wide",
                                straordinaria
                                  ? "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300"
                                  : premium
                                    ? "border-yellow-600 bg-yellow-500/30 text-yellow-800 dark:border-yellow-400 dark:bg-yellow-500/40 dark:text-yellow-200"
                                    : "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200",
                              )}
                            >
                              {bits.code}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      ) : null}
                      {hasStreet ? (
                        <td className="whitespace-normal break-words px-2 py-1.5 align-top" onClick={(event) => editing && event.stopPropagation()}>
                          {editing && streetField ? (
                            <StreetField
                              value={streetWithoutAlias(entry.values[String(streetField.id)] ?? "", structures, bits.code)}
                              onStreet={(via) => setValue(entry, streetField.id, via)}
                              onPick={(via, codice, customerName) => {
                                const values = { ...entry.values, [String(streetField.id)]: via };
                                if (codeField) values[String(codeField.id)] = codice;
                                onEntry?.(entry.key, {
                                  ...entry,
                                  values,
                                  customerName: customerName ?? entry.customerName,
                                });
                              }}
                            />
                          ) : (
                            bits.street || "—"
                          )}
                        </td>
                      ) : null}
                      {hasChoice ? (
                        <td className="px-2 py-1.5" onClick={(event) => editing && event.stopPropagation()}>
                          {editing && choiceField && choiceVisible ? (
                            <select
                              className={cn(fieldClass, "h-8 w-full rounded-md border px-1 text-foreground")}
                              value={entry.values[String(choiceField.id)] ?? ""}
                              onChange={(event) => setValue(entry, choiceField.id, event.target.value)}
                            >
                              <option value="">—</option>
                              {choiceField.options.map((option) => (
                                <option key={option.id} value={String(option.id)}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          ) : bits.choice ? (
                            <span className={cn("inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase", noteChoiceChipClass(bits.choice))}>
                              {bits.choice}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      ) : null}
                      {hasTime ? (
                        <td className="whitespace-nowrap px-2 py-1.5" onClick={(event) => editing && event.stopPropagation()}>
                          {editing && timeField && timeVisible ? (
                            <Input
                              type="time"
                              className={cn(fieldClass, "h-8 px-1")}
                              value={entry.values[String(timeField.id)] ?? ""}
                              onChange={(event) => setValue(entry, timeField.id, event.target.value)}
                            />
                          ) : clock ? (
                            <span className={cn("inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold", noteDeadlineChipClass(bits.choice, tone.chip))}>
                              {clock}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      ) : null}
                      {reasonField ? (
                        <td className="whitespace-normal break-words px-2 py-1.5 align-top" onClick={(event) => editing && event.stopPropagation()}>
                          {editing ? (
                            <Input
                              className={cn(fieldClass, "h-8 px-2")}
                              value={entry.values[String(reasonField.id)] ?? ""}
                              onChange={(event) => setValue(entry, reasonField.id, event.target.value)}
                            />
                          ) : (
                            bits.reasons[0]?.text || "—"
                          )}
                        </td>
                      ) : null}
                      {hasMaterials ? (
                        <td className="px-2 py-1.5 align-top">
                          {bits.materials.length === 0 ? (
                            "—"
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {bits.materials.map((item) =>
                                item.items ? (
                                  <Popover key={item.key}>
                                    <PopoverTrigger asChild>
                                      <button
                                        type="button"
                                        className="inline-flex items-center rounded border border-yellow-600 bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 hover:bg-yellow-200 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200 dark:hover:bg-yellow-900"
                                        onClick={(event) => event.stopPropagation()}
                                      >
                                        {item.label}
                                      </button>
                                    </PopoverTrigger>
                                    <PopoverContent align="start" className="z-[80] w-auto max-w-xs p-3 text-left text-sm">
                                      {item.items.length === 0 ? (
                                        <p className="text-muted-foreground">Nessun materiale</p>
                                      ) : (
                                        <ul className="space-y-1">
                                          {item.items.map((line) => (
                                            <li key={line.materialId}>{packageItemLabel(line)}</li>
                                          ))}
                                        </ul>
                                      )}
                                    </PopoverContent>
                                  </Popover>
                                ) : (
                                  <span
                                    key={item.key}
                                    className="inline-flex items-center rounded border border-yellow-600 bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200"
                                  >
                                    {item.label}
                                  </span>
                                ),
                              )}
                            </div>
                          )}
                        </td>
                      ) : null}
                      {hasBilling ? (
                        <td className="px-2 py-1.5" onClick={(event) => editing && event.stopPropagation()}>
                          {editing && billingField && billingVisible ? (
                            <select
                              className={cn(fieldClass, "h-8 w-full rounded-md border px-1 text-foreground")}
                              value={entry.values[String(billingField.id)] ?? ""}
                              onChange={(event) => setValue(entry, billingField.id, event.target.value)}
                            >
                              <option value="">—</option>
                              <option value="1">Sì</option>
                              <option value="0">No</option>
                            </select>
                          ) : bits.billing ? (
                            <span
                              className={cn(
                                "inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase",
                                bits.billing === "Sì"
                                  ? "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200"
                                  : "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300",
                              )}
                            >
                              {bits.billing === "Sì" ? "Sì" : "No"}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      ) : null}
                      {notesOnly ? (
                        <td className="whitespace-normal break-words px-2 py-1.5">
                          {bits.notes[0] ? <span className="line-clamp-2">{bits.notes[0]}</span> : "—"}
                        </td>
                      ) : null}
                    </tr>
                    {!closed ? (
                      <tr className="bg-muted/30">
                        <td colSpan={columnCount} className="px-3 py-2">
                          {editing ? (
                            <div className="space-y-2" onClick={(event) => event.stopPropagation()}>
                              {hasMaterials && materialsVisible && materialsField && catalog ? (
                                <MaterialPicker
                                  fieldId={materialsField.id}
                                  catalog={catalog}
                                  packages={packages}
                                  selected={entry.materials}
                                  onChange={(materials) => onEntry?.(entry.key, { ...entry, materials })}
                                  onRemoveCatalog={onRemoveCatalog}
                                  onCreatePackage={onCreatePackage}
                                  onUpdatePackage={onUpdatePackage}
                                  onRemovePackage={onRemovePackage}
                                />
                              ) : null}
                              {notesField ? (
                                <Textarea
                                  value={entry.values[String(notesField.id)] ?? ""}
                                  placeholder="Note"
                                  onChange={(event) => setValue(entry, notesField.id, event.target.value)}
                                  className="min-h-[56px] resize-y border-border/70 text-sm shadow-none"
                                />
                              ) : null}
                              <div className="flex justify-end">
                                <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground" onClick={() => onRemove?.(entry.key)}>
                                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                                  Rimuovi
                                </Button>
                              </div>
                            </div>
                          ) : bits.notes.length > 0 ? (
                            bits.notes.map((note) => (
                              <p key={note} className="whitespace-pre-wrap text-sm leading-5 text-foreground">
                                {note}
                              </p>
                            ))
                          ) : (
                            <p className="text-sm text-muted-foreground">Nessun testo.</p>
                          )}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && actions ? <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3 py-2">{actions}</div> : null}
    </section>
  );
}

function ReadSheet({
  doc,
  daySuspendedNotes,
  onSuspendedDone,
}: {
  doc: HandoverDoc;
  daySuspendedNotes?: HandoverSuspendedNote[];
  onSuspendedDone?: (key: string, done: boolean) => void;
}) {
  const compact = useCompactNotes();
  const structures = useContext(ActiveStructuresContext);
  const [search, setSearch] = useState("");
  const filledSections = withNotesLast(
    doc.categories.map((category) => ({
      category,
      name: category.name,
      entries: groupFlow(
        category.name,
        category.entries
          .map((entry) => ({ entry, bits: readEntry(category, entry, doc.packages, structures) }))
          .filter((item) => entryHasContent(item.bits, item.entry.customerName)),
      ),
    })),
  ).filter((section) => section.entries.length > 0);
  const sections = filledSections
    .map((section) => ({
      ...section,
      entries: section.entries.filter((item) => operativeEntryMatchesSearch(section.category, item.entry, doc.packages, search, structures)),
    }))
    .filter((section) => section.entries.length > 0);

  const indexRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = indexRef.current;
    if (!row) return;
    const onWheel = (event: WheelEvent) => {
      if (row.scrollWidth <= row.clientWidth) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (delta === 0) return;
      const max = row.scrollWidth - row.clientWidth;
      if ((delta < 0 && row.scrollLeft <= 0) || (delta > 0 && row.scrollLeft >= max - 1)) return;
      event.preventDefault();
      row.scrollLeft += delta;
    };
    row.addEventListener("wheel", onWheel, { passive: false });
    return () => row.removeEventListener("wheel", onWheel);
  }, [sections.length]);

  const suspendedVisible = daySuspendedNotes ?? [];
  const [suspendedGlow, setSuspendedGlow] = useState(suspendedVisible.length > 0);
  useEffect(() => {
    if (suspendedVisible.length === 0) return;
    setSuspendedGlow(true);
    const timer = window.setTimeout(() => setSuspendedGlow(false), 2200);
    return () => window.clearTimeout(timer);
  }, [suspendedVisible.length]);

  if (filledSections.length === 0 && suspendedVisible.length === 0) {
    return (
      <div className="mt-4 rounded-2xl border border-dashed border-border/80 bg-card px-6 py-14 text-center">
        <p className="text-sm font-medium text-foreground">Nessuna voce per questa data</p>
        <p className="mt-1 text-sm text-muted-foreground">Premi Modifica per compilare il foglio.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <label className="flex flex-col gap-1 px-0 pt-3 text-xs font-medium text-muted-foreground">
        Cerca
        <Input
          value={search}
          data-viewer-allow=""
          placeholder="Codice ADAM, via, motivo, note…"
          className={fieldClass}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <nav className={cn("sticky top-0 z-10 border-b border-border/70 bg-background/95 py-2 backdrop-blur", compact ? "-mx-3 px-3" : "-mx-5 px-5")}>
        <div ref={indexRef} className="scrollbar-hide flex gap-1.5 overflow-x-auto">
          {suspendedVisible.length > 0 ? (
            <button
              type="button"
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold hover:opacity-80",
                noteSuspendedTone().chip,
              )}
              onClick={() => document.getElementById(`handover-cat-${SUSPENDED_NOTES_CATEGORY_ID}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              Note Sospese
            </button>
          ) : null}
          {sections.map(({ category }) => (
            <button
              key={category.id}
              type="button"
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold hover:opacity-80",
                noteCategoryTone(category.id, category.dayOnly).chip,
              )}
              onClick={() => document.getElementById(`handover-cat-${category.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              {noteIndexChipLabel(category.name)}
            </button>
          ))}
        </div>
      </nav>
      <OperativeSuspendedSection notes={suspendedVisible} onDone={onSuspendedDone} glow={suspendedGlow} />
      {search.trim() && sections.length === 0 ? (
        <p className="px-1 py-6 text-center text-sm text-muted-foreground">Nessuna nota con questa ricerca.</p>
      ) : (
        sections.map(({ category, entries }) => (
          <OperativeCategoryTable
            key={category.id}
            category={category}
            entries={entries.map((item) => item.entry)}
            packages={doc.packages}
          />
        ))
      )}
    </div>
  );
}

function decorateSuspendedNote(note: HandoverSuspendedNote, fallbackDate: string): HandoverSuspendedNote {
  const priority = note.priority === "importante" || note.priority === "urgente" ? note.priority : "base";
  return {
    id: note.id,
    key: note.key || (note.id != null ? `id-${note.id}` : uid()),
    title: String(note.title ?? "").toLocaleUpperCase("it"),
    notes: String(note.notes ?? ""),
    customerName: String(note.customerName ?? ""),
    adamCode: String(note.adamCode ?? ""),
    addressClient: String(note.addressClient ?? ""),
    priority,
    pinned: note.pinned === true,
    sortOrder: Number(note.sortOrder) || 0,
    requestedDate: String(note.requestedDate ?? fallbackDate ?? ""),
    completedDate: note.completedDate ? String(note.completedDate) : null,
    done: note.done === true,
  };
}

function decorate(raw: HandoverDoc): HandoverDoc {
  const deletable = (value: unknown) => value === true || value === 1;
  return {
    ...raw,
    materials: (raw.materials ?? []).map((item) => ({ ...item, deletable: deletable(item.deletable) })),
    packages: (raw.packages ?? []).map((item) => ({ ...item, deletable: deletable(item.deletable) })),
    categories: (raw.categories ?? []).map((category) => ({
      ...category,
      fields: category.fields ?? [],
      entries: (category.entries ?? []).map((entry) => ({
        id: entry.id,
        key: entry.key || (entry.id != null ? `id-${entry.id}` : uid()),
        customerName: String(entry.customerName ?? ""),
        values: entry.values ?? {},
        materials: (entry.materials ?? []).map((line) => ({ ...line, packageId: line.packageId ?? null })),
      })),
    })),
    suspendedNotes: (raw.suspendedNotes ?? []).map((note) => decorateSuspendedNote(note, raw.date)),
    suspendedHistory: (raw.suspendedHistory ?? []).map((note) => decorateSuspendedNote(note, raw.date)),
    notices: (raw.notices ?? []).map((notice) => decorateNotice(notice)),
  };
}

function keepTypedField(local: string, server: string): string {
  return local.trim() === server.trim() ? local : server;
}

function keepTypedNotes(local: string, server: string): string {
  return stripNoteRichText(local) === stripNoteRichText(server) ? local : server;
}

function assignSuspendedIds(local: HandoverSuspendedNote[], server: HandoverSuspendedNote[] | undefined): HandoverSuspendedNote[] {
  if (!Array.isArray(server)) return local;
  const unused = [...local];
  const synced = server.map((note) => {
    const decorated = decorateSuspendedNote(note, note.requestedDate);
    const index = unused.findIndex((item) => item.id != null && item.id === note.id);
    const freshIndex = index >= 0 ? index : unused.findIndex((item) => item.id == null && suspendedHasContent(item));
    if (freshIndex < 0) return decorated;
    const match = unused.splice(freshIndex, 1)[0];
    return {
      ...decorated,
      key: match.key,
      title: keepTypedField(match.title, decorated.title),
      notes: keepTypedNotes(match.notes, decorated.notes),
      customerName: keepTypedField(match.customerName, decorated.customerName),
      adamCode: keepTypedField(match.adamCode, decorated.adamCode),
      addressClient: keepTypedField(match.addressClient, decorated.addressClient),
    };
  });
  return [...synced, ...unused.filter((note) => note.id == null)];
}

function stampSuspendedIds(local: HandoverSuspendedNote[], server: HandoverSuspendedNote[] | undefined): HandoverSuspendedNote[] {
  if (!Array.isArray(server)) return local;
  const unused = server.map((note) => decorateSuspendedNote(note, note.requestedDate));
  const stamped = local.map((note) => {
    if (note.id == null) return note;
    const index = unused.findIndex((item) => item.id === note.id);
    if (index < 0) return note;
    const match = unused.splice(index, 1)[0];
    return {
      ...note,
      id: match.id,
      requestedDate: match.requestedDate || note.requestedDate,
      completedDate: match.completedDate,
    };
  });
  return stamped.map((note) => {
    if (note.id != null || !suspendedHasContent(note)) return note;
    const index = unused.findIndex((item) => item.id != null);
    if (index < 0) return note;
    const match = unused.splice(index, 1)[0];
    return {
      ...note,
      id: match.id,
      requestedDate: match.requestedDate || note.requestedDate,
      completedDate: match.completedDate,
    };
  });
}

function mergeCatalog(doc: HandoverDoc, materials: CatalogMaterial[]): HandoverDoc {
  const byName = new Map(materials.map((item) => [item.name.trim().toLocaleLowerCase("it"), item]));
  return {
    ...doc,
    materials,
    categories: doc.categories.map((category) => ({
      ...category,
      entries: category.entries.map((entry) => ({
        ...entry,
        materials: entry.materials.map((line) => {
          if (line.packageId != null || line.materialId != null) return line;
          const found = byName.get(line.name.trim().toLocaleLowerCase("it"));
          return found ? { ...line, materialId: found.id, packageId: null, name: found.name } : { ...line, packageId: null };
        }),
      })),
    })),
  };
}

function suspendedPayload(note: HandoverSuspendedNote) {
  return {
    id: note.id,
    title: note.title,
    notes: note.notes,
    customerName: note.customerName,
    adamCode: note.adamCode,
    addressClient: note.addressClient,
    priority: note.priority,
    pinned: note.pinned,
    sortOrder: note.sortOrder,
    requestedDate: note.requestedDate,
    done: note.done,
  };
}

function noticePayload(notice: HandoverNotice) {
  return {
    id: notice.id,
    title: notice.title,
    body: notice.body,
    color: parseHandoverNoticeColor(notice.color),
    sortOrder: notice.sortOrder,
  };
}

function assignNoticeIds(local: HandoverNotice[], server: HandoverNotice[] | undefined): HandoverNotice[] {
  if (!Array.isArray(server)) return local;
  const unused = [...local];
  const synced = server.map((notice) => {
    const decorated = decorateNotice(notice);
    const index = unused.findIndex((item) => item.id != null && item.id === notice.id);
    const freshIndex = index >= 0 ? index : unused.findIndex((item) => item.id == null && noticeHasContent(item));
    if (freshIndex < 0) return decorated;
    const match = unused.splice(freshIndex, 1)[0];
    return {
      ...decorated,
      key: match.key,
      title: keepTypedField(match.title, decorated.title),
      body: keepTypedNotes(match.body, decorated.body),
    };
  });
  return [...synced, ...unused.filter((notice) => notice.id == null)];
}

function stampNoticeIds(local: HandoverNotice[], server: HandoverNotice[] | undefined): HandoverNotice[] {
  if (!Array.isArray(server)) return local;
  const unused = server.map((notice) => decorateNotice(notice));
  return local.map((notice) => {
    if (notice.id != null) return notice;
    if (!noticeHasContent(notice)) return notice;
    const index = unused.findIndex((item) => item.id != null);
    if (index < 0) return notice;
    const match = unused.splice(index, 1)[0];
    return { ...notice, id: match.id };
  });
}

function toPayload(doc: HandoverDoc, structures: ActiveStructure[] = []) {
  return {
    date: doc.date,
    suspendedNotes: (doc.suspendedNotes ?? []).filter(suspendedHasContent).map((note) => ({
      ...suspendedPayload(note),
      addressClient: streetWithoutAlias(note.addressClient, structures, note.adamCode),
    })),
    suspendedHistory: (doc.suspendedHistory ?? []).filter(suspendedHasContent).map((note) => ({
      ...suspendedPayload(note),
      addressClient: streetWithoutAlias(note.addressClient, structures, note.adamCode),
    })),
    notices: (doc.notices ?? []).filter(noticeHasContent).map(noticePayload),
    categories: doc.categories.map((category) => ({
      id: category.id,
      entries: category.entries.map((entry) => {
        const codeField = category.fields.find((field) => field.kind === "adam_code");
        const code = codeField ? entry.values[String(codeField.id)] ?? "" : "";
        return {
          customerName: entry.customerName,
          values: Object.fromEntries(
            category.fields
              .filter((field) => field.kind !== "materials" && isFieldVisible(field, entry, category.fields))
              .map((field) => {
                const raw = entry.values[String(field.id)] ?? "";
                const value = field.kind === "street" ? streetWithoutAlias(raw, structures, code) : raw;
                return [String(field.id), value] as const;
              })
              .filter(([, value]) => value.trim() !== ""),
          ),
          materials: entry.materials.filter((line) => {
            const field = category.fields.find((item) => item.id === line.fieldId);
            return Boolean(field && field.kind === "materials" && isFieldVisible(field, entry, category.fields) && line.quantity >= 1 && line.name.trim());
          }),
        };
      }),
    })),
  };
}

function blankEntry(preset?: { fieldId: number; optionId: number }): HandoverEntry {
  return {
    key: uid(),
    customerName: "",
    values: preset ? { [String(preset.fieldId)]: String(preset.optionId) } : {},
    materials: [],
  };
}

function wide(kind: HandoverField["kind"]): boolean {
  return kind === "text" || kind === "long_text" || kind === "materials" || kind === "choice";
}

function EntryFields({
  category,
  entry,
  catalog,
  packages,
  onEntry,
  onRemoveCatalog,
  onCreatePackage,
  onUpdatePackage,
  onRemovePackage,
}: {
  category: HandoverCategory;
  entry: HandoverEntry;
  catalog: CatalogMaterial[];
  packages: MaterialPackage[];
  onEntry: (next: HandoverEntry) => void;
  onRemoveCatalog?: (materialId: number) => void;
  onCreatePackage?: (name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onUpdatePackage?: (packageId: number, name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onRemovePackage?: (packageId: number) => void;
}) {
  const structures = useContext(ActiveStructuresContext);
  const setValue = (fieldId: number, value: string) => {
    onEntry({ ...entry, values: { ...entry.values, [String(fieldId)]: value } });
  };

  return (
    <>
      {category.fields.filter((field) => isFieldVisible(field, entry, category.fields)).map((field) => {
        const raw = entry.values[String(field.id)] ?? "";
        const codeField = category.fields.find((item) => item.kind === "adam_code");
        const value = field.kind === "street"
          ? streetWithoutAlias(raw, structures, codeField ? entry.values[String(codeField.id)] ?? "" : "")
          : raw;
        const className = wide(field.kind) ? "sm:col-span-2" : undefined;
        if (field.kind === "adam_code") {
          return (
            <Field key={field.id} label={field.label}>
              <AdamCodeField
                value={value}
                onCodice={(codice, via) => {
                  const values = { ...entry.values, [String(field.id)]: codice };
                  if (via) {
                    const street = category.fields.find((item) => item.kind === "street");
                    if (street) values[String(street.id)] = via;
                  }
                  onEntry({ ...entry, values });
                }}
              />
            </Field>
          );
        }
        if (field.kind === "street") {
          return (
            <Field key={field.id} label={field.label} className={className}>
              <StreetField
                value={value}
                onStreet={(via) => setValue(field.id, via)}
                onPick={(via, codice, customerName) => {
                  const values = { ...entry.values, [String(field.id)]: via };
                  if (codeField) values[String(codeField.id)] = codice;
                  onEntry({
                    ...entry,
                    values,
                    customerName: customerName ?? entry.customerName,
                  });
                }}
              />
            </Field>
          );
        }
        if (field.kind === "text") {
          return (
            <Field key={field.id} label={field.label} className={className}>
              <Input className={fieldClass} value={value} onChange={(event) => setValue(field.id, event.target.value)} />
            </Field>
          );
        }
        if (field.kind === "long_text") {
          return (
            <Field key={field.id} label={field.label} className="sm:col-span-2">
              <Textarea
                value={value}
                onChange={(event) => setValue(field.id, event.target.value)}
                className="min-h-[72px] resize-y border-border/70 text-sm shadow-none"
              />
            </Field>
          );
        }
        if (field.kind === "time") {
          return (
            <Field key={field.id} label={field.label}>
              <ClockField value={value} onChange={(next) => setValue(field.id, next)} />
            </Field>
          );
        }
        if (field.kind === "yes_no") {
          const billing = field.label.toLocaleLowerCase("it").includes("fattur");
          return (
            <Field key={field.id} label={billing ? "Da fatturare" : field.label}>
              <div className="flex h-9 items-center gap-3">
                <button
                  type="button"
                  className={cn("text-sm", value === "0" ? "font-semibold text-foreground" : "text-muted-foreground")}
                  onClick={() => setValue(field.id, "0")}
                >
                  No
                </button>
                <Switch
                  checked={value === "1"}
                  onCheckedChange={(checked) => setValue(field.id, checked ? "1" : "0")}
                  aria-label={billing ? "Da fatturare" : field.label}
                />
                <button
                  type="button"
                  className={cn("text-sm", value === "1" ? "font-semibold text-foreground" : "text-muted-foreground")}
                  onClick={() => setValue(field.id, "1")}
                >
                  Sì
                </button>
              </div>
            </Field>
          );
        }
        if (field.kind === "choice") {
          const chosen = field.options.find((option) => String(option.id) === value);
          if (chosen) {
            return (
              <div key={field.id} className="sm:col-span-2">
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-foreground">
                  {chosen.label}
                </span>
              </div>
            );
          }
          return (
            <Field key={field.id} label={field.label} className="sm:col-span-2">
              <div className="flex h-9 overflow-hidden rounded-md border">
                {field.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setValue(field.id, String(option.id))}
                    className="flex-1 bg-background px-2 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </Field>
          );
        }
        if (field.kind === "materials") {
          return (
            <Field key={field.id} label={field.label} className="sm:col-span-2">
              <MaterialPicker
                fieldId={field.id}
                catalog={catalog}
                packages={packages}
                selected={entry.materials}
                onChange={(materials) => onEntry({ ...entry, materials })}
                onRemoveCatalog={onRemoveCatalog}
                onCreatePackage={onCreatePackage}
                onUpdatePackage={onUpdatePackage}
                onRemovePackage={onRemovePackage}
              />
            </Field>
          );
        }
        return null;
      })}
    </>
  );
}

function CategoryEntries({
  category,
  catalog,
  packages,
  onEntry,
  onRemove,
  onRemoveCatalog,
  onCreatePackage,
  onUpdatePackage,
  onRemovePackage,
}: {
  category: HandoverCategory;
  catalog: CatalogMaterial[];
  packages: MaterialPackage[];
  onEntry: (entryKey: string, next: HandoverEntry) => void;
  onRemove: (entryKey: string) => void;
  onRemoveCatalog?: (materialId: number) => void;
  onCreatePackage?: (name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onUpdatePackage?: (packageId: number, name: string, items: { materialId: number; quantity: number }[]) => Promise<void>;
  onRemovePackage?: (packageId: number) => void;
}) {
  return (
    <>
      {category.entries.map((entry, index) => (
        <EntryFrame key={entry.id ?? entry.key} index={index} onRemove={() => onRemove(entry.key)}>
          <EntryFields
            category={category}
            entry={entry}
            catalog={catalog}
            packages={packages}
            onEntry={(next) => onEntry(entry.key, next)}
            onRemoveCatalog={onRemoveCatalog}
            onCreatePackage={onCreatePackage}
            onUpdatePackage={onUpdatePackage}
            onRemovePackage={onRemovePackage}
          />
        </EntryFrame>
      ))}
    </>
  );
}

function PassaggioConsegneDialog({
  open,
  onOpenChange,
  workDate,
  dayApartmentCodes,
  sheet,
  onSheetChange,
  dayAlert,
  readOnly,
  canDock,
  showNotices,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workDate: Date;
  dayApartmentCodes?: string[];
  sheet: NoteSheet;
  onSheetChange: (sheet: NoteSheet) => void;
  dayAlert: boolean;
  readOnly: boolean;
  canDock: boolean;
  /** Gli avvisi non servono a chi apre le note dal registro chiavi. */
  showNotices: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canEditRequestedDate = !readOnly && getStoredUser()?.role === "admin";
  const canEditNoticeDirectly = canEditRequestedDate;
  const [date, setDate] = useState<Date>(() => startOfDay(workDate));
  const [chosenMode, setMode] = useState<"read" | "edit">("read");
  const mode = readOnly ? "read" : chosenMode;
  const wasOpen = useRef(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [dialogNode, setDialogNode] = useState<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<HandoverDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<"saving" | "saved" | "error" | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [suspendedHistoryOpen, setSuspendedHistoryOpen] = useState(false);
  const [operativeSearch, setOperativeSearch] = useState("");
  const preferEdit = useRef(false);
  const layout = useNoteOperativeLayout();
  const wideEnough = useNoteOperativeWideEnough();
  const dockHost = useNoteOperativeDockHost();
  const wantsDock = canDock && open && sheet === "operative" && layout === "docked" && wideEnough;
  const docked = wantsDock && dockHost != null;
  const [sheetWidth, setSheetWidth] = useState(0);
  const compactNotes = sheetWidth > 0 ? sheetWidth < 720 : docked;
  const key = dateKey(date);
  const keyRef = useRef(key);
  keyRef.current = key;

  useLayoutEffect(() => {
    if (!dialogNode) {
      setSheetWidth(0);
      return;
    }
    const update = () => setSheetWidth(dialogNode.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dialogNode);
    return () => observer.disconnect();
  }, [dialogNode]);

  useEffect(() => {
    if (open && !wasOpen.current) {
      setMode("read");
      setDate(startOfDay(workDate));
    }
    wasOpen.current = open;
  }, [open, workDate]);
  const latest = useRef<HandoverDoc | null>(null);
  const dirty = useRef(false);
  const editGen = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const tail = useRef(Promise.resolve());
  const renameTimers = useRef(new Map<number, number>());
  const renameOrigin = useRef(new Map<number, string>());
  const structuresQuery = useQuery<{ structures: ActiveStructure[]; customers?: string[] }>({
    queryKey: ["/api/active-adam-structures", "alias", "premium", "customer"],
    enabled: open,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/active-adam-structures");
      return response.json();
    },
  });
  const structures = structuresQuery.data?.structures ?? [];
  const customers = structuresQuery.data?.customers ?? [];

  const enqueue = (task: () => Promise<unknown>) => {
    const run = tail.current.then(task, task);
    tail.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const persist = async (snapshot: HandoverDoc, gen?: number): Promise<boolean> => {
    setStatus("saving");
    try {
      const response = await apiRequest("PUT", "/api/handover", toPayload(snapshot, structures));
      const body = (await response.json()) as {
        materials?: CatalogMaterial[];
        suspendedNotes?: HandoverSuspendedNote[];
        suspendedHistory?: HandoverSuspendedNote[];
        notices?: HandoverNotice[];
        lockedTaskIds?: number[];
        releasedTaskIds?: number[];
        lockedReasons?: Record<string, string>;
      };
      const materials = Array.isArray(body.materials) ? body.materials : snapshot.materials;
      window.dispatchEvent(new CustomEvent("wass-cancelled-task-locks", {
        detail: {
          date: snapshot.date,
          lockedTaskIds: Array.isArray(body.lockedTaskIds) ? body.lockedTaskIds : [],
          releasedTaskIds: Array.isArray(body.releasedTaskIds) ? body.releasedTaskIds : [],
          lockedReasons: body.lockedReasons && typeof body.lockedReasons === "object" ? body.lockedReasons : {},
        },
      }));
      const keepLocal = gen != null && editGen.current !== gen;
      const apply = (current: HandoverDoc | null) => {
        if (!current || current.date !== snapshot.date) return current;
        const merged = mergeCatalog(current, materials);
        const sync = keepLocal ? stampSuspendedIds : assignSuspendedIds;
        const syncNotices = keepLocal ? stampNoticeIds : assignNoticeIds;
        return {
          ...merged,
          suspendedNotes: sync(merged.suspendedNotes ?? [], body.suspendedNotes),
          suspendedHistory: sync(merged.suspendedHistory ?? [], body.suspendedHistory),
          notices: syncNotices(merged.notices ?? [], body.notices),
        };
      };
      latest.current = apply(latest.current);
      setDoc((current) => apply(current));
      setStatus("saved");
      void queryClient.invalidateQueries({ queryKey: ["/api/handover", "peek", snapshot.date] });
      return true;
    } catch (error) {
      setStatus("error");
      toast({
        title: "Note Operative",
        description: error instanceof Error ? error.message : "Impossibile salvare",
        variant: "destructive",
      });
      return false;
    }
  };

  const scheduleSave = () => {
    dirty.current = true;
    editGen.current += 1;
    const gen = editGen.current;
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      enqueue(async () => {
        const snapshot = latest.current;
        if (!snapshot || snapshot.date !== keyRef.current || editGen.current !== gen) return;
        dirty.current = false;
        const ok = await persist(snapshot, gen);
        if (editGen.current !== gen && latest.current?.date === snapshot.date) {
          scheduleSave();
          return;
        }
        if (!ok) dirty.current = true;
      });
    }, 600);
  };

  const writeDoc = (recipe: (current: HandoverDoc) => HandoverDoc, save: boolean) => {
    if (readOnly || !latest.current) return;
    const next = recipe(latest.current);
    latest.current = next;
    setDoc(next);
    if (save) scheduleSave();
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
    const previous = latest.current;
    if (previous && previous.date !== key && dirty.current) {
      dirty.current = false;
      void enqueue(() => persist(previous));
    }
    setLoading(true);
    setLoadError(null);
    setDoc(null);
    void enqueue(async () => {
      try {
        const response = await apiRequest("GET", `/api/handover?date=${key}`);
        const data = decorate((await response.json()) as HandoverDoc);
        if (!alive) return;
        latest.current = data;
        dirty.current = false;
        setDoc(data);
        setStatus(null);
        setLoading(false);
        if (preferEdit.current) setMode("edit");
        else setMode("read");
        preferEdit.current = false;
      } catch (error) {
        if (!alive) return;
        setLoading(false);
        setLoadError(error instanceof Error ? error.message : "Impossibile leggere le note operative");
      }
    });
    return () => {
      alive = false;
    };
    // persist and enqueue are recreated each render; the load should follow the open date only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key, reloadToken]);

  useEffect(() => {
    if (!open) return;
    const onHandoverChanged = (event: Event) => {
      const detail = (event as CustomEvent<{
        date?: string;
        categoryId?: number;
        entryId?: number;
        customerName?: string;
        values?: Record<string, string>;
      }>).detail;
      if (!detail || detail.date !== keyRef.current) return;
      if (!dirty.current) {
        void enqueue(async () => {
          try {
            const response = await apiRequest("GET", `/api/handover?date=${keyRef.current}`);
            const data = decorate((await response.json()) as HandoverDoc);
            if (data.date !== keyRef.current) return;
            latest.current = data;
            dirty.current = false;
            setDoc(data);
          } catch {
            setReloadToken((token) => token + 1);
          }
        });
        return;
      }
      const categoryId = Number(detail.categoryId);
      if (!Number.isInteger(categoryId) || categoryId <= 0) return;
      writeDoc(
        (current) => ({
          ...current,
          categories: current.categories.map((category) =>
            category.id !== categoryId
              ? category
              : {
                  ...category,
                  entries: [
                    ...category.entries,
                    {
                      id: detail.entryId,
                      key: detail.entryId != null ? `id-${detail.entryId}` : uid(),
                      customerName: String(detail.customerName ?? ""),
                      values: detail.values ?? {},
                      materials: [],
                    },
                  ],
                },
          ),
        }),
        true,
      );
    };
    window.addEventListener("wass-handover-changed", onHandoverChanged);
    return () => window.removeEventListener("wass-handover-changed", onHandoverChanged);
    // enqueue and writeDoc follow the open sheet; the listener only needs the open flag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const patchEntry = (categoryId: number, entryKey: string, recipe: (entry: HandoverEntry) => HandoverEntry) => {
    writeDoc(
      (current) => ({
        ...current,
        categories: current.categories.map((category) =>
          category.id !== categoryId
            ? category
            : { ...category, entries: category.entries.map((entry) => (entry.key === entryKey ? recipe(entry) : entry)) },
        ),
      }),
      true,
    );
  };

  const addEntry = (categoryId: number, preset?: { fieldId: number; optionId: number }) => {
    writeDoc(
      (current) => ({
        ...current,
        categories: current.categories.map((category) =>
          category.id !== categoryId ? category : { ...category, entries: [...category.entries, blankEntry(preset)] },
        ),
      }),
      true,
    );
  };

  const addSuspendedNote = () => {
    writeDoc(
      (current) => ({
        ...current,
        suspendedNotes: [
          ...(current.suspendedNotes ?? []),
          {
            ...blankSuspendedNote(current.date),
            sortOrder: Math.max(0, ...(current.suspendedNotes ?? []).map((note) => note.sortOrder || 0)) + 10,
          },
        ],
      }),
      true,
    );
  };

  const patchSuspendedNote = (noteKey: string, next: HandoverSuspendedNote) => {
    writeDoc(
      (current) => ({
        ...current,
        suspendedNotes: (current.suspendedNotes ?? []).map((note) => (note.key === noteKey ? next : note)),
      }),
      true,
    );
  };

  const reorderSuspendedNotes = (orderedKeys: string[]) => {
    const order = new Map(orderedKeys.map((key, index) => [key, (index + 1) * 10]));
    writeDoc(
      (current) => ({
        ...current,
        suspendedNotes: (current.suspendedNotes ?? []).map((note) =>
          order.has(note.key) ? { ...note, sortOrder: order.get(note.key) ?? note.sortOrder } : note,
        ),
      }),
      true,
    );
  };

  const addNotice = () => {
    writeDoc(
      (current) => ({
        ...current,
        notices: [
          ...(current.notices ?? []),
          blankNotice(Math.max(0, ...(current.notices ?? []).map((notice) => notice.sortOrder || 0)) + 10),
        ],
      }),
      true,
    );
  };

  const patchNotice = (noticeKey: string, next: HandoverNotice) => {
    writeDoc(
      (current) => ({
        ...current,
        notices: (current.notices ?? []).map((notice) => (notice.key === noticeKey ? next : notice)),
      }),
      true,
    );
  };

  const removeNotice = (noticeKey: string) => {
    writeDoc(
      (current) => ({
        ...current,
        notices: (current.notices ?? []).filter((notice) => notice.key !== noticeKey),
      }),
      true,
    );
  };

  const removeSuspendedNote = (noteKey: string) => {
    writeDoc(
      (current) => ({
        ...current,
        suspendedNotes: (current.suspendedNotes ?? []).filter((note) => note.key !== noteKey),
      }),
      true,
    );
  };

  const markSuspendedDone = (noteKey: string, done: boolean) => {
    const today = romeTodayKey();
    writeDoc(
      (current) => {
        const open = current.suspendedNotes ?? [];
        const history = current.suspendedHistory ?? [];
        if (done) {
          const note = open.find((item) => item.key === noteKey);
          if (!note) return current;
          return {
            ...current,
            suspendedNotes: open.map((item) => (item.key === noteKey ? { ...item, done: true, completedDate: today } : item)),
          };
        }
        const openNote = open.find((item) => item.key === noteKey);
        if (openNote) {
          return {
            ...current,
            suspendedNotes: open.map((item) => (item.key === noteKey ? { ...item, done: false, completedDate: null } : item)),
          };
        }
        const note = history.find((item) => item.key === noteKey);
        if (!note) return current;
        return {
          ...current,
          suspendedNotes: [{ ...note, done: false, completedDate: null }, ...open],
          suspendedHistory: history.filter((item) => item.key !== noteKey),
        };
      },
      true,
    );
  };

  const removeCatalogMaterial = (materialId: number) => {
    writeDoc(
      (current) => ({
        ...current,
        materials: current.materials.filter((item) => item.id !== materialId),
        packages: current.packages.map((item) => ({
          ...item,
          items: item.items.filter((line) => line.materialId !== materialId),
        })),
        categories: current.categories.map((category) => ({
          ...category,
          entries: category.entries.map((entry) => ({
            ...entry,
            materials: entry.materials.filter((line) => line.materialId !== materialId),
          })),
        })),
      }),
      true,
    );
    void enqueue(async () => {
      try {
        await apiRequest("DELETE", `/api/handover/materials/${materialId}`);
      } catch (error) {
        toast({
          title: "Note Operative",
          description: error instanceof Error ? error.message : "Impossibile togliere il materiale",
          variant: "destructive",
        });
        setReloadToken((token) => token + 1);
      }
    });
  };

  const createPackage = (name: string, items: { materialId: number; quantity: number }[]): Promise<void> =>
    enqueue(async () => {
      try {
        const response = await apiRequest("POST", "/api/handover/packages", { name, items });
        const created = (await response.json()) as MaterialPackage;
        writeDoc(
          (current) => ({
            ...current,
            packages: current.packages.some((item) => item.id === created.id)
              ? current.packages.map((item) => (item.id === created.id ? created : item))
              : [...current.packages, created],
          }),
          false,
        );
      } catch (error) {
        toast({
          title: "Note Operative",
          description: error instanceof Error ? error.message : "Impossibile creare il pacchetto",
          variant: "destructive",
        });
        throw error;
      }
    });

  const updatePackage = (packageId: number, name: string, items: { materialId: number; quantity: number }[]): Promise<void> =>
    enqueue(async () => {
      try {
        const response = await apiRequest("PATCH", `/api/handover/packages/${packageId}`, { name, items });
        const updated = (await response.json()) as MaterialPackage;
        writeDoc(
          (current) => ({
            ...current,
            packages: current.packages.map((item) => (item.id === updated.id ? updated : item)),
          }),
          false,
        );
      } catch (error) {
        toast({
          title: "Note Operative",
          description: error instanceof Error ? error.message : "Impossibile modificare il pacchetto",
          variant: "destructive",
        });
        throw error;
      }
    });

  const removePackage = (packageId: number) => {
    writeDoc((current) => ({ ...current, packages: current.packages.filter((item) => item.id !== packageId) }), false);
    void enqueue(async () => {
      try {
        await apiRequest("DELETE", `/api/handover/packages/${packageId}`);
      } catch (error) {
        toast({
          title: "Note Operative",
          description: error instanceof Error ? error.message : "Impossibile togliere il pacchetto",
          variant: "destructive",
        });
        setReloadToken((token) => token + 1);
      }
    });
  };

  const removeEntry = (categoryId: number, entryKey: string) => {
    writeDoc(
      (current) => ({
        ...current,
        categories: current.categories.map((category) =>
          category.id !== categoryId ? category : { ...category, entries: category.entries.filter((entry) => entry.key !== entryKey) },
        ),
      }),
      true,
    );
  };

  const renameCategory = (categoryId: number, name: string) => {
    if (!renameOrigin.current.has(categoryId)) {
      const current = latest.current?.categories.find((category) => category.id === categoryId)?.name ?? name;
      renameOrigin.current.set(categoryId, current);
    }
    writeDoc(
      (current) => ({
        ...current,
        categories: current.categories.map((category) => (category.id === categoryId ? { ...category, name } : category)),
      }),
      false,
    );
    const pending = renameTimers.current.get(categoryId);
    if (pending != null) window.clearTimeout(pending);
    renameTimers.current.set(
      categoryId,
      window.setTimeout(() => {
        void enqueue(async () => {
          const date = keyRef.current;
          try {
            await apiRequest("PATCH", `/api/handover/categories/${categoryId}`, { date, name });
            renameOrigin.current.delete(categoryId);
          } catch (error) {
            const origin = renameOrigin.current.get(categoryId);
            renameOrigin.current.delete(categoryId);
            if (origin != null && latest.current?.date === date) {
              writeDoc(
                (current) => ({
                  ...current,
                  categories: current.categories.map((category) => (category.id === categoryId ? { ...category, name: origin } : category)),
                }),
                false,
              );
            }
            toast({
              title: "Categoria",
              description: error instanceof Error ? error.message : "Impossibile rinominare",
              variant: "destructive",
            });
          }
        });
      }, 400),
    );
  };

  const addCategory = () => {
    void enqueue(async () => {
      const date = keyRef.current;
      try {
        const response = await apiRequest("POST", "/api/handover/categories", { date, name: "Nuova categoria" });
        const category = decorate({ date, title: "", maxExtraCategories: 0, materials: [], packages: [], categories: [((await response.json()) as HandoverCategory)], suspendedNotes: [] }).categories[0];
        if (!category || latest.current?.date !== date) return;
        const next = { ...latest.current, categories: [...latest.current.categories, category] };
        latest.current = next;
        setDoc(next);
      } catch (error) {
        toast({
          title: "Categoria",
          description: error instanceof Error ? error.message : "Impossibile aggiungere la categoria",
          variant: "destructive",
        });
      }
    });
  };

  const removeCategory = (categoryId: number) => {
    const date = keyRef.current;
    writeDoc((current) => ({ ...current, categories: current.categories.filter((category) => category.id !== categoryId) }), false);
    void enqueue(async () => {
      try {
        await apiRequest("DELETE", `/api/handover/categories/${categoryId}?date=${date}`);
      } catch (error) {
        toast({
          title: "Categoria",
          description: error instanceof Error ? error.message : "Impossibile eliminare la categoria",
          variant: "destructive",
        });
        setReloadToken((value) => value + 1);
      }
    });
  };

  const resetDay = () => {
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
    dirty.current = false;
    void enqueue(async () => {
      try {
        const response = await apiRequest("DELETE", `/api/handover?date=${keyRef.current}`);
        const data = decorate((await response.json()) as HandoverDoc);
        if (data.date !== keyRef.current) return;
        latest.current = data;
        dirty.current = false;
        setDoc(data);
        setStatus("saved");
        if (classicHandoverIsEmpty(data)) setMode("read");
      } catch (error) {
        toast({
          title: "Note Operative",
          description: error instanceof Error ? error.message : "Impossibile azzerare",
          variant: "destructive",
        });
      }
    });
  };

  const globals = doc?.categories.filter((category) => !category.dayOnly && !isGeneralNotes(category.name)) ?? [];
  const notes = doc?.categories.filter((category) => !category.dayOnly && isGeneralNotes(category.name)) ?? [];
  const custom = doc?.categories.filter((category) => category.dayOnly) ?? [];
  const classicEmpty = doc != null && classicHandoverIsEmpty(doc);
  const suspendedEmpty = doc != null && suspendedHandoverIsEmpty(doc, showNotices);
  const daySuspendedNotes = useMemo(() => {
    if (!doc || dateKey(date) !== dateKey(workDate)) return [];
    return matchingDaySuspendedNotes(doc.suspendedNotes ?? [], dayApartmentCodes);
  }, [date, dayApartmentCodes, doc, workDate]);
  const customerTones = useMemo(() => assignCustomerTones([
    ...(doc?.suspendedNotes ?? []).map((note) => note.customerName),
    ...(doc?.suspendedHistory ?? []).map((note) => note.customerName),
    ...(doc?.categories ?? []).flatMap((category) => category.entries.map((entry) => entry.customerName)),
  ]), [doc?.suspendedHistory, doc?.suspendedNotes]);
  const pageEmpty = sheet === "operative" ? classicEmpty && daySuspendedNotes.length === 0 : suspendedEmpty;
  const sheetTitle = sheet === "operative" ? "Note Operative" : "Note Sospese";
  const statusLabel = status === "saving" ? "Salvataggio…" : status === "saved" ? "Salvato" : status === "error" ? "Non salvato" : "";

  const dropEmptySuspended = () => {
    const current = latest.current;
    if (!current) return;
    const suspendedNotes = (current.suspendedNotes ?? []).filter(suspendedHasContent);
    const suspendedHistory = (current.suspendedHistory ?? []).filter(suspendedHasContent);
    if (suspendedNotes.length === (current.suspendedNotes ?? []).length && suspendedHistory.length === (current.suspendedHistory ?? []).length) return;
    const next = { ...current, suspendedNotes, suspendedHistory };
    latest.current = next;
    setDoc(next);
  };

  const requestLeave = (target: { kind: "read" } | { kind: "close" } | { kind: "date"; date: Date } | { kind: "tomorrow" }) => {
    if (dirty.current && latest.current) {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
      const snapshot = latest.current;
      dirty.current = false;
      editGen.current += 1;
      void enqueue(() => persist(snapshot));
    }
    dropEmptySuspended();
    if (target.kind === "read") setMode("read");
    if (target.kind === "close") {
      preferEdit.current = false;
      setMode("read");
      onOpenChange(false);
    }
    if (target.kind === "date") setDate(startOfDay(target.date));
    if (target.kind === "tomorrow") {
      preferEdit.current = true;
      setDate((current) => startOfDay(addDays(current, 1)));
      setMode("edit");
    }
  };

  const sheetBody = (
    <>
          <DialogHeader className={cn("border-b bg-card text-left", compactNotes ? "space-y-3 px-3 py-3" : "space-y-4 px-5 py-4")}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-custom-blue text-white">
                  <ClipboardList className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  {docked ? (
                    <h2 className="truncate text-lg font-semibold">{sheetTitle}</h2>
                  ) : (
                    <DialogTitle className="truncate text-lg font-semibold">{sheetTitle}</DialogTitle>
                  )}
                  {statusLabel ? (
                    docked ? (
                      <p className="mt-1 text-sm text-muted-foreground">{statusLabel}</p>
                    ) : (
                      <DialogDescription className="mt-1">{statusLabel}</DialogDescription>
                    )
                  ) : docked ? null : (
                    <DialogDescription className="sr-only">Note operative</DialogDescription>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {sheet === "operative" && canDock ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    data-viewer-allow=""
                    aria-label={docked ? "Torna alle note fluttuanti" : "Fissa le note a destra"}
                    title={docked ? "Torna alle note fluttuanti" : "Fissa le note a destra"}
                    onClick={() => setNoteOperativeLayout(docked ? "floating" : "docked")}
                  >
                    {docked ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" size="icon" aria-label="Chiudi" onClick={() => requestLeave({ kind: "close" })}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {sheet === "operative" ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0 border-custom-blue"
                  aria-label="Giorno precedente"
                  onClick={() => requestLeave({ kind: "date", date: startOfDay(addDays(date, -1)) })}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="outline" size="sm" className="h-8 border-custom-blue">
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {format(date, "dd/MM/yyyy")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start" data-viewer-allow="">
                    <Calendar
                      mode="single"
                      selected={date}
                      onSelect={(next) => {
                        if (!next) return;
                        requestLeave({ kind: "date", date: startOfDay(next) });
                        setCalendarOpen(false);
                      }}
                      locale={it}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0 border-custom-blue"
                  aria-label="Giorno successivo"
                  onClick={() => requestLeave({ kind: "date", date: startOfDay(addDays(date, 1)) })}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              ) : null}
              <div className="ml-auto flex shrink-0 items-center justify-end gap-2">
                  {!readOnly && mode === "read" && !pageEmpty && !(sheet === "suspended" && suspendedHistoryOpen) ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      className="h-8 w-8 border-2 border-green-600 bg-background text-green-600 hover:border-green-600 hover:bg-background hover:text-green-600"
                      aria-label="Modifica"
                      title="Modifica"
                      onClick={() => setMode("edit")}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  ) : mode === "edit" ? (
                    <Button type="button" size="icon" variant="outline" className="h-8 w-8 border-2 border-green-600 bg-background text-green-600 hover:border-green-600 hover:bg-background hover:text-green-600" aria-label="Vedi foglio" title="Vedi foglio" onClick={() => requestLeave({ kind: "read" })}>
                      <FileText className="h-4 w-4" />
                    </Button>
                  ) : null}
                  {!docked && mode === "read" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={cn(
                        "h-8 border-2 border-purple-600 bg-background text-purple-700 hover:border-purple-600 hover:bg-purple-50 hover:text-purple-700 dark:text-purple-300 dark:hover:bg-purple-950/40",
                        sheet === "suspended" && dayAlert && "border-yellow-500 bg-yellow-100 text-yellow-900 hover:border-yellow-500 hover:bg-yellow-100 hover:text-yellow-900 dark:bg-yellow-950/50 dark:text-yellow-200",
                      )}
                      onClick={() => {
                        const next = sheet === "operative" ? "suspended" : "operative";
                        onSheetChange(next);
                        setSuspendedHistoryOpen(false);
                      }}
                    >
                      {sheet === "operative" ? <Cloud className="mr-1.5 h-4 w-4" /> : <CalendarIcon className="mr-1.5 h-4 w-4" />}
                      {sheet === "operative" ? "Note Sospese" : "Note Operative"}
                    </Button>
                  ) : null}
                  {!readOnly && sheet === "operative" && !docked && !classicEmpty ? (
                    <Button
                      type="button"
                      size="sm"
                      className="h-8"
                      onClick={() => requestLeave({ kind: "tomorrow" })}
                    >
                      Prepara per domani
                    </Button>
                  ) : null}
                  {sheet === "operative" && mode === "edit" ? (
                    docked ? (
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-8 w-8 border-2 border-red-600 bg-background text-red-600 hover:border-red-600 hover:bg-background hover:text-red-600"
                        aria-label="Azzera"
                        title="Azzera"
                        onClick={() => setConfirmReset(true)}
                      >
                        <Eraser className="h-4 w-4" />
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 border-2 border-red-600 bg-background text-red-600 hover:border-red-600 hover:bg-background hover:text-red-600"
                        onClick={() => setConfirmReset(true)}
                      >
                        Azzera
                      </Button>
                    )
                  ) : null}
                  {sheet === "suspended" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 border-2 border-gray-400 bg-background text-gray-600 hover:border-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:border-gray-500 dark:text-gray-300 dark:hover:bg-gray-800"
                      onClick={() => {
                        requestLeave({ kind: "read" });
                        setSuspendedHistoryOpen((value) => !value);
                      }}
                    >
                      <Clock className="mr-1.5 h-4 w-4" />
                      {suspendedHistoryOpen ? "Note aperte" : "Storico"}
                    </Button>
                  ) : null}
                </div>
            </div>
          </DialogHeader>

          <ListHostContext.Provider value={dialogNode}>
            <CompactNotesContext.Provider value={compactNotes}>
            <ActiveStructuresContext.Provider value={structures}>
            <CustomerNamesContext.Provider value={customers}>
            <CustomerTonesContext.Provider value={customerTones}>
              <div className={cn("min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/20 pb-4", compactNotes ? "px-3" : "px-5", mode === "read" ? "pt-0" : "pt-4")}>
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Caricamento…
                  </div>
                ) : loadError ? (
                  <div className="rounded-xl border bg-card px-4 py-6 text-sm">
                    <p>{loadError}</p>
                    <Button type="button" size="sm" className="mt-3" onClick={() => setReloadToken((value) => value + 1)}>
                      Riprova
                    </Button>
                  </div>
                ) : doc && sheet === "suspended" && suspendedHistoryOpen ? (
                  <>
                    {showNotices ? (
                      <NoticeBoard
                        notices={doc.notices ?? []}
                        canEditDirectly={!readOnly && canEditNoticeDirectly}
                        canChangeColor={canEditNoticeDirectly}
                        onChange={patchNotice}
                      />
                    ) : null}
                    <SuspendedReadSection
                      notes={doc.suspendedHistory ?? []}
                      onDone={readOnly ? undefined : markSuspendedDone}
                      history
                    />
                  </>
                ) : doc && pageEmpty && mode === "read" ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-border/80 bg-card px-6 py-14 text-center">
                    <p className="text-sm font-medium text-foreground">
                      {sheet === "operative" ? "Le note operative sono vuote" : "Nessuna nota sospesa"}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {sheet === "operative" ? "Non c’è ancora nulla per questa data." : "Non ci sono note sospese aperte."}
                    </p>
                    {readOnly ? null : (
                      <Button
                        type="button"
                        className="mt-4"
                        onClick={() => setMode("edit")}
                      >
                        Compila
                      </Button>
                    )}
                  </div>
                ) : doc && sheet === "suspended" ? (
                  <>
                    {showNotices ? (
                      <NoticeBoard
                        notices={doc.notices ?? []}
                        editing={mode === "edit"}
                        canEditDirectly={!readOnly && canEditNoticeDirectly}
                        canChangeColor={canEditNoticeDirectly}
                        onAdd={addNotice}
                        onChange={patchNotice}
                        onRemove={removeNotice}
                      />
                    ) : null}
                    <SuspendedReadSection
                      notes={doc.suspendedNotes ?? []}
                      onDone={readOnly ? undefined : markSuspendedDone}
                      editing={mode === "edit"}
                      onAdd={addSuspendedNote}
                      onChange={patchSuspendedNote}
                      onRemove={removeSuspendedNote}
                      onReorder={readOnly ? undefined : reorderSuspendedNotes}
                      canEditRequestedDate={canEditRequestedDate}
                    />
                  </>
                ) : doc && mode === "read" ? (
                  <ReadSheet
                    doc={doc}
                    daySuspendedNotes={daySuspendedNotes}
                    onSuspendedDone={readOnly ? undefined : markSuspendedDone}
                  />
                ) : doc ? (
                  <>
                    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                      Cerca
                      <Input
                        value={operativeSearch}
                        placeholder="Codice ADAM, via, motivo, note…"
                        className={fieldClass}
                        onChange={(event) => setOperativeSearch(event.target.value)}
                      />
                    </label>
                    {globals.map((category) => {
                      const choice = category.fields.find((field) => field.kind === "choice" && field.options.length > 0);
                      const entries = category.entries.filter((entry) => {
                        if (!entryHasContent(readEntry(category, entry, doc.packages, structures), entry.customerName)) return true;
                        return operativeEntryMatchesSearch(category, entry, doc.packages, operativeSearch, structures);
                      });
                      return (
                        <OperativeCategoryTable
                          key={category.id}
                          category={category}
                          entries={entries}
                          packages={doc.packages}
                          catalog={doc.materials}
                          editing
                          onEntry={(entryKey, next) => patchEntry(category.id, entryKey, () => next)}
                          onRemove={(entryKey) => removeEntry(category.id, entryKey)}
                          onRemoveCatalog={removeCatalogMaterial}
                          onCreatePackage={createPackage}
                          onUpdatePackage={updatePackage}
                          onRemovePackage={removePackage}
                          actions={
                            choice ? (
                              choice.options.map((option) => (
                                <AddButton key={option.id} onClick={() => addEntry(category.id, { fieldId: choice.id, optionId: option.id })}>
                                  {option.label}
                                </AddButton>
                              ))
                            ) : (
                              <AddButton onClick={() => addEntry(category.id)}>Aggiungi</AddButton>
                            )
                          }
                        />
                      );
                    })}
                    <section className="overflow-hidden rounded-xl border border-dashed border-border/80 bg-card shadow-sm">
                      <div className="flex flex-wrap items-center justify-end gap-3 px-3 py-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8"
                          disabled={custom.length >= doc.maxExtraCategories}
                          onClick={addCategory}
                        >
                          <Plus className="mr-1.5 h-3.5 w-3.5" />
                          Nuova categoria
                        </Button>
                      </div>
                      {custom.length === 0 ? null : (
                        <div className="space-y-3 border-t p-3">
                          {custom.map((category) => {
                            const entries = category.entries.filter((entry) => {
                              if (!entryHasContent(readEntry(category, entry, doc.packages, structures), entry.customerName)) return true;
                              return operativeEntryMatchesSearch(category, entry, doc.packages, operativeSearch, structures);
                            });
                            return (
                              <div key={category.id} className="space-y-2">
                                <div className={cn("flex items-center gap-2 rounded-md border-2 px-3 py-2", noteCategoryTone(category.id, true).border, noteCategoryTone(category.id, true).header)}>
                                  <Input
                                    value={category.name}
                                    className="h-9 bg-background text-sm font-medium"
                                    onChange={(event) => renameCategory(category.id, event.target.value)}
                                  />
                                  <Button type="button" variant="ghost" size="icon" aria-label="Elimina categoria" onClick={() => removeCategory(category.id)}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                                <OperativeCategoryTable
                                  category={category}
                                  entries={entries}
                                  packages={doc.packages}
                                  catalog={doc.materials}
                                  editing
                                  onEntry={(entryKey, next) => patchEntry(category.id, entryKey, () => next)}
                                  onRemove={(entryKey) => removeEntry(category.id, entryKey)}
                                  onRemoveCatalog={removeCatalogMaterial}
                                  onCreatePackage={createPackage}
                                  onUpdatePackage={updatePackage}
                                  onRemovePackage={removePackage}
                                  actions={<AddButton onClick={() => addEntry(category.id)}>Voce</AddButton>}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                    {notes.map((category) => {
                      const entries = category.entries.filter((entry) => {
                        if (!entryHasContent(readEntry(category, entry, doc.packages, structures), entry.customerName)) return true;
                        return operativeEntryMatchesSearch(category, entry, doc.packages, operativeSearch, structures);
                      });
                      return (
                        <OperativeCategoryTable
                          key={category.id}
                          category={category}
                          entries={entries}
                          packages={doc.packages}
                          catalog={doc.materials}
                          editing
                          onEntry={(entryKey, next) => patchEntry(category.id, entryKey, () => next)}
                          onRemove={(entryKey) => removeEntry(category.id, entryKey)}
                          onCreatePackage={createPackage}
                          onUpdatePackage={updatePackage}
                          onRemovePackage={removePackage}
                          actions={<AddButton onClick={() => addEntry(category.id)}>Aggiungi</AddButton>}
                        />
                      );
                    })}
                  </>
                ) : null}
              </div>
            </CustomerTonesContext.Provider>
            </CustomerNamesContext.Provider>
            </ActiveStructuresContext.Provider>
            </CompactNotesContext.Provider>
          </ListHostContext.Provider>
    </>
  );

  return (
    <>
      {wantsDock ? (
        dockHost ? (
          createPortal(
            <div
              ref={setDialogNode}
              data-viewer-allow=""
              className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border-2 border-custom-blue bg-background"
            >
              {sheetBody}
            </div>,
            dockHost,
          )
        ) : null
      ) : (
        <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestLeave({ kind: "close" }))}>
          <DialogContent
            ref={setDialogNode}
            data-viewer-allow=""
            className="!flex max-h-[92vh] w-[min(980px,calc(100vw-1.5rem))] !max-w-[min(980px,calc(100vw-1.5rem))] flex-col !gap-0 overflow-hidden !p-0"
          >
            {sheetBody}
          </DialogContent>
        </Dialog>
      )}
      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent data-viewer-allow="">
          <AlertDialogHeader>
            <AlertDialogTitle>Azzera le note operative</AlertDialogTitle>
            <AlertDialogDescription>
              Tutte le voci del {format(date, "d MMMM yyyy", { locale: it })} vengono cancellate.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              className="border-2 border-red-600 bg-background text-red-600 hover:border-red-600 hover:bg-background hover:text-red-600"
              onClick={resetDay}
            >
              Azzera
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
