import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { addDays, format, startOfDay } from "date-fns";
import { it } from "date-fns/locale";
import { CalendarIcon, ChevronLeft, ChevronRight, ClipboardList, Eraser, FileText, Loader2, Package, Pencil, Pin, PinOff, Plus, Trash2, X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { usePassaggioConsegneEnabled } from "@/lib/passaggio-consegne-enabled";
import { noteOperativeOpenDate, useNoteOperativeOpenToken } from "@/lib/note-operative-open";
import {
  NOTE_OPERATIVE_DOCK_MAX_PX,
  NOTE_OPERATIVE_DOCK_MIN_PX,
  readNoteOperativeDockWidth,
  registerNoteOperativeDockHost,
  setNoteOperativeLayout,
  setNoteOperativeOpen,
  useNoteOperativeDockHost,
  useNoteOperativeDockVisible,
  useNoteOperativeLayout,
  useNoteOperativeOpen,
  useNoteOperativeWideEnough,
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
import { noteCategoryTone, noteChoiceChipClass, noteChoiceShowsBilling, noteDeadlineChipClass, noteIndexChipLabel } from "@/lib/note-operative-tone";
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

type HandoverDoc = {
  date: string;
  title: string;
  maxExtraCategories: number;
  materials: CatalogMaterial[];
  packages: MaterialPackage[];
  categories: HandoverCategory[];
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

const fieldClass = "h-9 border-border/70 bg-background text-sm shadow-none";

type ActiveStructure = {
  logisticCode: string;
  address: string;
  alias: string;
  premium?: boolean;
};

const ActiveStructuresContext = createContext<ActiveStructure[]>([]);
const ListHostContext = createContext<HTMLElement | null>(null);

function structureDetail(row: ActiveStructure): string {
  return [row.address, row.alias].map((part) => String(part ?? "").trim()).filter(Boolean).join(" — ");
}

function AdamCodeField({
  value,
  onCodice,
}: {
  value: string;
  onCodice: (codice: string, via: string | null) => void;
}) {
  const structures = useContext(ActiveStructuresContext);
  const host = useContext(ListHostContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [openList, setOpenList] = useState(false);
  const [box, setBox] = useState<{ top: number; bottom: number; left: number; width: number; openUp: boolean } | null>(null);
  const query = value.trim().toLowerCase();
  const suggestions = useMemo(() => {
    if (!query) return [];
    return structures.filter((row) => row.logisticCode.toLowerCase().startsWith(query));
  }, [structures, query]);

  const apply = (codice: string) => {
    const match = structures.find((row) => row.logisticCode.toLowerCase() === codice.trim().toLowerCase());
    const detail = match ? structureDetail(match) : "";
    onCodice(codice, detail || null);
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
                    apply(row.logisticCode);
                    setOpenList(false);
                  }}
                >
                  <span className="text-sm font-medium">{row.logisticCode}</span>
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
        value={value}
        className={fieldClass}
        autoComplete="off"
        onChange={(event) => apply(event.target.value)}
        onFocus={() => setOpenList(true)}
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

export function PassaggioConsegneButton({ workDate }: { workDate: Date }) {
  const enabled = usePassaggioConsegneEnabled();
  const queryClient = useQueryClient();
  const openToken = useNoteOperativeOpenToken();
  const seenToken = useRef(0);
  const open = useNoteOperativeOpen();
  const dateKey = format(workDate, "yyyy-MM-dd");
  useEffect(() => {
    if (!enabled || openToken === 0 || openToken === seenToken.current) return;
    if (noteOperativeOpenDate() !== dateKey) return;
    seenToken.current = openToken;
    setNoteOperativeOpen(true);
  }, [enabled, openToken, dateKey]);

  if (!enabled) return null;

  return (
    <>
      <button
        type="button"
        data-testid="button-passaggio-consegne"
        data-viewer-allow=""
        title="Note Operative"
        aria-label="Note Operative"
        onClick={() => setNoteOperativeOpen(true)}
        className="inline-flex h-10 w-10 items-center justify-center rounded-md border-2 border-custom-blue bg-background text-black transition-colors hover:bg-muted dark:text-white"
      >
        <ClipboardList className="h-4 w-4 shrink-0" aria-hidden />
      </button>
      <PassaggioConsegneDialog
        open={open}
        onOpenChange={(next) => {
          setNoteOperativeOpen(next);
          if (!next) void queryClient.invalidateQueries({ queryKey: ["/api/handover", "peek", dateKey] });
        }}
        workDate={workDate}
      />
    </>
  );
}

export function NoteOperativeDockSlot({ alignTop = false }: { alignTop?: boolean }) {
  const visible = useNoteOperativeDockVisible();
  const [width, setWidth] = useState(readNoteOperativeDockWidth);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    registerNoteOperativeDockHost(visible ? hostRef.current : null);
    return () => registerNoteOperativeDockHost(null);
  }, [visible]);

  if (!visible) return null;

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

  return (
    <aside
      className={cn(
        "sticky top-0 flex shrink-0 flex-col self-start print:!hidden",
        alignTop && "mt-[17px]",
      )}
      style={{ width }}
    >
      <div className="relative h-[calc(100vh-1rem)] shrink-0">
        <div
          className="absolute inset-y-0 -left-2 z-30 flex w-4 cursor-ew-resize items-center justify-center"
          title="Trascina per ridimensionare le note"
          aria-label="Ridimensiona le note operative"
          onPointerDown={resize}
        >
          <span className="h-10 w-1 rounded-full bg-custom-blue/70" />
        </div>
        <div ref={hostRef} className="h-full min-h-0" />
      </div>
    </aside>
  );
}

function readEntry(category: HandoverCategory, entry: HandoverEntry, packages: MaterialPackage[] = []) {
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
    street: streetField ? textOf(streetField) || null : null,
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

function entryHasContent(bits: ReturnType<typeof readEntry>): boolean {
  return Boolean(bits.choice || bits.code || bits.street || bits.time || bits.billing || bits.reasons.length || bits.notes.length || bits.materials.length);
}

function handoverIsEmpty(doc: HandoverDoc): boolean {
  return !doc.categories.some((category) => category.entries.some((entry) => entryHasContent(readEntry(category, entry))));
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

function ReadSheet({ doc }: { doc: HandoverDoc }) {
  const structures = useContext(ActiveStructuresContext);
  const premiumByCode = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const row of structures) {
      if (row.premium) map.set(row.logisticCode.trim().toLowerCase(), true);
    }
    return map;
  }, [structures]);
  const sections = withNotesLast(
    doc.categories.map((category) => ({
      category,
      name: category.name,
      entries: groupFlow(
        category.name,
        category.entries
          .map((entry) => ({ entry, bits: readEntry(category, entry, doc.packages) }))
          .filter((item) => entryHasContent(item.bits)),
      ),
    })),
  ).filter((section) => section.entries.length > 0);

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

  if (sections.length === 0) {
    return (
      <div className="mt-4 rounded-2xl border border-dashed border-border/80 bg-card px-6 py-14 text-center">
        <p className="text-sm font-medium text-foreground">Nessuna voce per questa data</p>
        <p className="mt-1 text-sm text-muted-foreground">Premi Modifica per compilare il foglio.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <nav className="sticky top-0 z-10 -mx-5 border-b border-border/70 bg-background/95 px-5 py-2 backdrop-blur">
        <div ref={indexRef} className="scrollbar-hide flex gap-1.5 overflow-x-auto">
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
      {sections.map(({ category, entries }) => (
        <section id={`handover-cat-${category.id}`} key={category.id} className={cn("scroll-mt-14 overflow-hidden rounded-2xl border-2 bg-card shadow-sm", noteCategoryTone(category.id, category.dayOnly).border)}>
          <header className={cn("flex items-center justify-between gap-3 border-b px-4 py-2.5", noteCategoryTone(category.id, category.dayOnly).header, noteCategoryTone(category.id, category.dayOnly).border)}>
            <h3 className={cn("text-base font-semibold", noteCategoryTone(category.id, category.dayOnly).title)}>{category.name}</h3>
            <span className="rounded-full bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border/80">
              {entries.length}
            </span>
          </header>
          {entries.length === 0 ? (
            <p className="px-4 py-5 text-sm text-muted-foreground">Nessuna nota per questa data.</p>
          ) : (
          <ul>
            {entries.map(({ entry, bits }) => {
              const straordinaria = category.name.toLocaleLowerCase("it").includes("straordinar");
              const premium = bits.code ? premiumByCode.has(bits.code.trim().toLowerCase()) : false;
              const clock = bits.time ? bits.time.replace(/^0(\d:)/, "$1") : null;
              const deadline = clock ? `entro le ${clock}` : null;
              return (
              <li key={entry.id ?? entry.key} className="border-b border-border/50 px-4 py-3.5 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  {bits.code ? (
                    <span
                      className={cn(
                        "inline-flex items-center rounded-lg border px-3 py-1 font-mono text-lg font-bold tracking-wide",
                        straordinaria
                          ? "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300"
                          : premium
                            ? "border-yellow-600 bg-yellow-500/30 text-yellow-800 dark:border-yellow-400 dark:bg-yellow-500/40 dark:text-yellow-200"
                            : "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200",
                      )}
                    >
                      {bits.code}
                    </span>
                  ) : null}
                  {bits.choice ? (
                    <span
                      className={cn(
                        "inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase",
                        noteChoiceChipClass(bits.choice),
                      )}
                    >
                      {bits.choice}
                    </span>
                  ) : null}
                  {deadline ? (
                    <span
                      className={cn(
                        "inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold",
                        noteDeadlineChipClass(bits.choice, noteCategoryTone(category.id, category.dayOnly).chip),
                      )}
                    >
                      {deadline}
                    </span>
                  ) : null}
                  {bits.billing ? (
                    <span
                      className={cn(
                        "inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase",
                        bits.billing === "Sì"
                          ? "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200"
                          : "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300",
                      )}
                    >
                      {bits.billing === "Sì" ? "Da fatturare" : "Da non fatturare"}
                    </span>
                  ) : null}
                </div>
                {bits.street ? <p className="mt-2 text-sm leading-5 text-foreground/80">{bits.street}</p> : null}
                {bits.reasons.map((reason) => (
                  <p key={reason.label} className="mt-2 text-sm leading-5 text-foreground">
                    <span className="text-muted-foreground">{reason.label}: </span>
                    {reason.text}
                  </p>
                ))}
                {bits.materials.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {bits.materials.map((item) =>
                      item.items ? (
                        <Popover key={item.key}>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center rounded border border-yellow-600 bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 hover:bg-yellow-200 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200 dark:hover:bg-yellow-900"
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
                {bits.notes.map((note) => (
                  <p key={note} className="mt-2.5 whitespace-pre-wrap rounded-xl bg-muted/60 px-3 py-2 text-sm leading-5 text-foreground">
                    {note}
                  </p>
                ))}
              </li>
              );
            })}
          </ul>
          )}
        </section>
      ))}
    </div>
  );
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
        values: entry.values ?? {},
        materials: (entry.materials ?? []).map((line) => ({ ...line, packageId: line.packageId ?? null })),
      })),
    })),
  };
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

function toPayload(doc: HandoverDoc) {
  return {
    date: doc.date,
    categories: doc.categories.map((category) => ({
      id: category.id,
      entries: category.entries.map((entry) => ({
        values: Object.fromEntries(
          category.fields
            .filter((field) => field.kind !== "materials" && isFieldVisible(field, entry, category.fields))
            .map((field) => [String(field.id), entry.values[String(field.id)] ?? ""] as const)
            .filter(([, value]) => value.trim() !== ""),
        ),
        materials: entry.materials.filter((line) => {
          const field = category.fields.find((item) => item.id === line.fieldId);
          return Boolean(field && field.kind === "materials" && isFieldVisible(field, entry, category.fields) && line.quantity >= 1 && line.name.trim());
        }),
      })),
    })),
  };
}

function blankEntry(preset?: { fieldId: number; optionId: number }): HandoverEntry {
  return {
    key: uid(),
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
  const setValue = (fieldId: number, value: string) => {
    onEntry({ ...entry, values: { ...entry.values, [String(fieldId)]: value } });
  };

  return (
    <>
      {category.fields.filter((field) => isFieldVisible(field, entry, category.fields)).map((field) => {
        const value = entry.values[String(field.id)] ?? "";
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
        if (field.kind === "street" || field.kind === "text") {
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workDate: Date;
}) {
  const { toast } = useToast();
  const [date, setDate] = useState<Date>(() => startOfDay(workDate));
  const [mode, setMode] = useState<"read" | "edit">("read");
  const wasOpen = useRef(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [dialogNode, setDialogNode] = useState<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<HandoverDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<"saving" | "saved" | "error" | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const preferEdit = useRef(false);
  const layout = useNoteOperativeLayout();
  const wideEnough = useNoteOperativeWideEnough();
  const dockHost = useNoteOperativeDockHost();
  const wantsDock = open && layout === "docked" && wideEnough;
  const docked = wantsDock && dockHost != null;
  const key = dateKey(date);
  const keyRef = useRef(key);
  keyRef.current = key;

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
  const structuresQuery = useQuery<{ structures: ActiveStructure[] }>({
    queryKey: ["/api/active-adam-structures", "alias", "premium"],
    enabled: open,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/active-adam-structures");
      return response.json();
    },
  });
  const structures = structuresQuery.data?.structures ?? [];

  const enqueue = (task: () => Promise<unknown>) => {
    const run = tail.current.then(task, task);
    tail.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const persist = async (snapshot: HandoverDoc): Promise<boolean> => {
    setStatus("saving");
    try {
      const response = await apiRequest("PUT", "/api/handover", toPayload(snapshot));
      const body = (await response.json()) as {
        materials?: CatalogMaterial[];
        lockedTaskIds?: number[];
        releasedTaskIds?: number[];
      };
      const materials = Array.isArray(body.materials) ? body.materials : snapshot.materials;
      window.dispatchEvent(new CustomEvent("wass-cancelled-task-locks", {
        detail: {
          date: snapshot.date,
          lockedTaskIds: Array.isArray(body.lockedTaskIds) ? body.lockedTaskIds : [],
          releasedTaskIds: Array.isArray(body.releasedTaskIds) ? body.releasedTaskIds : [],
        },
      }));
      const apply = (current: HandoverDoc | null) => (current && current.date === snapshot.date ? mergeCatalog(current, materials) : current);
      latest.current = apply(latest.current);
      setDoc((current) => apply(current));
      setStatus("saved");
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
        const ok = await persist(snapshot);
        if (editGen.current !== gen && latest.current?.date === snapshot.date) {
          scheduleSave();
          return;
        }
        if (!ok) dirty.current = true;
      });
    }, 600);
  };

  const writeDoc = (recipe: (current: HandoverDoc) => HandoverDoc, save: boolean) => {
    if (!latest.current) return;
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
        const category = decorate({ date, title: "", maxExtraCategories: 0, materials: [], packages: [], categories: [((await response.json()) as HandoverCategory)] }).categories[0];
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
        if (handoverIsEmpty(data)) setMode("read");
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
  const dayIsEmpty = doc != null && handoverIsEmpty(doc);
  const statusLabel = status === "saving" ? "Salvataggio…" : status === "saved" ? "Salvato" : status === "error" ? "Non salvato" : "";

  const requestLeave = (target: { kind: "read" } | { kind: "close" } | { kind: "date"; date: Date } | { kind: "tomorrow" }) => {
    if (dirty.current && latest.current) {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
      const snapshot = latest.current;
      dirty.current = false;
      editGen.current += 1;
      void enqueue(() => persist(snapshot));
    }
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

  const sheet = (
    <>
          <DialogHeader className="space-y-4 border-b bg-card px-5 py-4 text-left">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-custom-blue text-white">
                  <ClipboardList className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  {docked ? (
                    <h2 className="text-lg font-semibold">Note Operative</h2>
                  ) : (
                    <DialogTitle className="text-lg font-semibold">Note Operative</DialogTitle>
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
                <Button type="button" variant="ghost" size="icon" aria-label="Chiudi" onClick={() => requestLeave({ kind: "close" })}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="flex items-center gap-2">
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
              {!dayIsEmpty || mode === "edit" ? (
                <div className="ml-auto flex shrink-0 items-center justify-end gap-2">
                  {mode === "read" && !dayIsEmpty ? (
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
                  {dayIsEmpty ? null : (
                    <Button
                      type="button"
                      size="sm"
                      className="h-8"
                      onClick={() => requestLeave({ kind: "tomorrow" })}
                    >
                      Prepara per domani
                    </Button>
                  )}
                  {mode === "edit" ? (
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
                </div>
              ) : null}
            </div>
          </DialogHeader>

          <ListHostContext.Provider value={dialogNode}>
            <ActiveStructuresContext.Provider value={structures}>
              <div className={cn("min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/20 px-5 pb-4", mode === "read" ? "pt-0" : "pt-4")}>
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
                ) : doc && dayIsEmpty && mode === "read" ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-border/80 bg-card px-6 py-14 text-center">
                    <p className="text-sm font-medium text-foreground">Le note operative sono vuote</p>
                    <p className="mt-1 text-sm text-muted-foreground">Non c’è ancora nulla per questa data.</p>
                    <Button
                      type="button"
                      className="mt-4"
                      onClick={() => setMode("edit")}
                    >
                      Compila
                    </Button>
                  </div>
                ) : doc && mode === "read" ? (
                  <ReadSheet doc={doc} />
                ) : doc ? (
                  <>
                    {globals.map((category) => {
                      const choice = category.fields.find((field) => field.kind === "choice" && field.options.length > 0);
                      return (
                        <Section
                          key={category.id}
                          categoryId={category.id}
                          title={category.name}
                          hint=""
                          count={category.entries.length}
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
                        >
                          <CategoryEntries
                            category={category}
                            catalog={doc.materials}
                            packages={doc.packages}
                            onEntry={(entryKey, next) => patchEntry(category.id, entryKey, () => next)}
                            onRemove={(entryKey) => removeEntry(category.id, entryKey)}
                            onRemoveCatalog={removeCatalogMaterial}
                            onCreatePackage={createPackage}
                            onUpdatePackage={updatePackage}
                            onRemovePackage={removePackage}
                          />
                        </Section>
                      );
                    })}
                    <section className="overflow-hidden rounded-2xl border border-dashed border-border/80 bg-card shadow-sm">
                      <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3">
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
                          {custom.map((category) => (
                            <div key={category.id} className={cn("overflow-hidden rounded-md border-2", noteCategoryTone(category.id, true).border)}>
                              <div className={cn("flex items-center gap-2 px-3 py-2", noteCategoryTone(category.id, true).header)}>
                                <Input
                                  value={category.name}
                                  className="h-9 bg-background text-sm font-medium"
                                  onChange={(event) => renameCategory(category.id, event.target.value)}
                                />
                                <Button type="button" variant="ghost" size="icon" aria-label="Elimina categoria" onClick={() => removeCategory(category.id)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                              {category.entries.length === 0 ? (
                                <p className="px-3 py-3 text-sm text-muted-foreground">Nessuna voce in questa categoria.</p>
                              ) : (
                                <CategoryEntries
                                  category={category}
                                  catalog={doc.materials}
                                  packages={doc.packages}
                                  onEntry={(entryKey, next) => patchEntry(category.id, entryKey, () => next)}
                                  onRemove={(entryKey) => removeEntry(category.id, entryKey)}
                                  onRemoveCatalog={removeCatalogMaterial}
                                  onCreatePackage={createPackage}
                                  onUpdatePackage={updatePackage}
                                  onRemovePackage={removePackage}
                                />
                              )}
                              <div className="border-t px-3 py-2">
                                <AddButton onClick={() => addEntry(category.id)}>Voce</AddButton>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                    {notes.map((category) => (
                      <Section
                        key={category.id}
                        categoryId={category.id}
                        title={category.name}
                        hint=""
                        count={category.entries.length}
                        actions={<AddButton onClick={() => addEntry(category.id)}>Aggiungi</AddButton>}
                      >
                        <CategoryEntries
                          category={category}
                          catalog={doc.materials}
                          packages={doc.packages}
                          onEntry={(entryKey, next) => patchEntry(category.id, entryKey, () => next)}
                          onRemove={(entryKey) => removeEntry(category.id, entryKey)}
                          onCreatePackage={createPackage}
                          onUpdatePackage={updatePackage}
                          onRemovePackage={removePackage}
                        />
                      </Section>
                    ))}
                  </>
                ) : null}
              </div>
            </ActiveStructuresContext.Provider>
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
              {sheet}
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
            {sheet}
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
