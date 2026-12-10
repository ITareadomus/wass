import { useEffect, useRef, useState } from "react";
import { GripVertical, ListOrdered, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { isLogisticsRemovedLeftoverTask } from "@shared/logistics-removed-leftover";

export type LogisticsQueueDriver = {
  id: number;
  label: string;
  tasks: any[];
};

type QueueItem = {
  id: string;
  code: string;
  address: string;
  time: string;
  premium: boolean;
  straordinaria: boolean;
  finished: boolean;
};

function toQueue(tasks: any[]): QueueItem[] {
  return [...tasks]
    .filter((task) => !isLogisticsRemovedLeftoverTask(task))
    .sort((left, right) => Number(left?.sequence ?? 0) - Number(right?.sequence ?? 0))
    .map((task) => ({
      id: String(task.task_id ?? task.id ?? ""),
      code: String(task.logistic_code ?? task.task_id ?? ""),
      address: String(task.address ?? "").trim(),
      time: task.start_time != null ? String(task.start_time).slice(0, 5) : "",
      premium: Boolean(task.premium),
      straordinaria: Boolean(task.straordinaria),
      finished: Boolean(task.is_finished ?? task.isFinished),
    }))
    .filter((item) => item.id);
}

function signature(items: QueueItem[]): string {
  return items.map((item) => item.id).join("|");
}

function shiftGroup(items: QueueItem[], activeIds: string[], steps: number): QueueItem[] {
  if (steps === 0 || activeIds.length === 0) return items;
  const idSet = new Set(activeIds);
  const slots = items.flatMap((item, index) => (item.finished ? [] : [index]));
  const unfinished = slots.map((index) => items[index]);
  const picked = unfinished.filter((item) => idSet.has(item.id));
  if (picked.length === 0) return items;
  const first = unfinished.findIndex((item) => idSet.has(item.id));
  const start = Math.max(0, Math.min(unfinished.length - picked.length, first + steps));
  const nextUnfinished = unfinished.filter((item) => !idSet.has(item.id));
  nextUnfinished.splice(start, 0, ...picked);
  const next = items.slice();
  slots.forEach((slot, index) => {
    next[slot] = nextUnfinished[index];
  });
  return next;
}

export function LogisticsQueueReorderDialog({
  open,
  onOpenChange,
  workDate,
  drivers,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workDate: string;
  drivers: LogisticsQueueDriver[];
  onSaved: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const driversRef = useRef(drivers);
  driversRef.current = drivers;
  const [driverId, setDriverId] = useState<string>("");
  const [drafts, setDrafts] = useState<Record<string, QueueItem[]>>({});
  const [baselines, setBaselines] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dragIds, setDragIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const dragRef = useRef<{
    driverKey: string;
    ids: string[];
    pressedId: string;
    startY: number;
    origin: QueueItem[];
    rowHeight: number;
    moved: boolean;
  } | null>(null);
  const [choices, setChoices] = useState<LogisticsQueueDriver[]>([]);

  useEffect(() => {
    if (!open) return;
    const next = driversRef.current.filter((driver) => toQueue(driver.tasks).length > 1);
    const nextDrafts: Record<string, QueueItem[]> = {};
    const nextBaselines: Record<string, string> = {};
    for (const driver of next) {
      const queue = toQueue(driver.tasks);
      const key = String(driver.id);
      nextDrafts[key] = queue;
      nextBaselines[key] = signature(queue);
    }
    setChoices(next);
    setDrafts(nextDrafts);
    setBaselines(nextBaselines);
    setDriverId(String(next[0]?.id ?? ""));
    setDragIds([]);
    setSelected({});
  }, [open]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = event.clientY - drag.startY;
      if (!drag.moved && Math.abs(delta) < 6) return;
      drag.moved = true;
      const steps = Math.round(delta / drag.rowHeight);
      setDrafts((current) => {
        const next = shiftGroup(drag.origin, drag.ids, steps);
        if (signature(current[drag.driverKey] ?? []) === signature(next)) return current;
        return { ...current, [drag.driverKey]: next };
      });
    };
    const onUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragIds([]);
      if (!drag || drag.moved) return;
      setSelected((current) => {
        const list = current[drag.driverKey] ?? [];
        const next = list.includes(drag.pressedId)
          ? list.filter((id) => id !== drag.pressedId)
          : [...list, drag.pressedId];
        return { ...current, [drag.driverKey]: next };
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const items = drafts[driverId] ?? [];

  const changedDrivers = () =>
    Object.keys(drafts).filter((key) => signature(drafts[key] ?? []) !== (baselines[key] ?? ""));

  const close = async (nextOpen: boolean) => {
    if (nextOpen || saving) {
      if (nextOpen) onOpenChange(true);
      return;
    }
    const dirty = changedDrivers();
    if (dirty.length === 0) {
      onOpenChange(false);
      return;
    }
    setSaving(true);
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      for (const key of dirty) {
        const response = await fetch("/api/set-logistics-timeline-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: workDate,
            driverId: Number(key),
            taskIds: (drafts[key] ?? []).map((item) => item.id),
            modified_by: user.username || "unknown",
          }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({} as { message?: string }));
          throw new Error(body.message || "Riordino non salvato");
        }
      }
      await onSaved();
      onOpenChange(false);
    } catch (error) {
      toast({
        title: "Riordino",
        description: error instanceof Error ? error.message : "Riordino non salvato",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => void close(next)}>
      <DialogContent data-viewer-allow="" className="flex max-h-[85vh] max-w-lg flex-col gap-3">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListOrdered className="h-5 w-5 shrink-0" aria-hidden />
            <span>{choices.length === 1 ? choices[0]?.label : "Coda"}</span>
          </DialogTitle>
          <DialogDescription>
            Clicca per selezionarle, anche più di una. Trascina la riga da qualsiasi punto: il gruppo si sposta insieme. Il giro si ricalcola solo quando chiudi.
          </DialogDescription>
        </DialogHeader>
        {choices.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Nessun autista con più di una task.</p>
        ) : (
          <>
            {choices.length > 1 ? (
              <Select value={driverId} onValueChange={setDriverId} disabled={saving}>
                <SelectTrigger>
                  <SelectValue placeholder="Autista" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((driver) => (
                    <SelectItem key={driver.id} value={String(driver.id)}>
                      {driver.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {items.map((item, index) => {
                const isSelected = (selected[driverId] ?? []).includes(item.id);
                const isDragging = dragIds.includes(item.id);
                return (
                <li
                  key={item.id}
                  data-queue-id={item.finished ? undefined : item.id}
                  className={cn(
                    "flex touch-none select-none items-center gap-2 rounded-lg border bg-card px-2 py-2",
                    (isSelected || isDragging) && "border-custom-blue bg-custom-blue-light",
                    item.finished ? "cursor-not-allowed opacity-60" : "cursor-grab active:cursor-grabbing",
                  )}
                  onPointerDown={(event) => {
                    if (item.finished || saving || event.button !== 0) return;
                    event.preventDefault();
                    const rowHeight = Math.max(36, event.currentTarget.getBoundingClientRect().height + 6);
                    const chosen = (selected[driverId] ?? []).includes(item.id)
                      ? (selected[driverId] ?? []).filter((id) => items.some((row) => row.id === id && !row.finished))
                      : [item.id];
                    dragRef.current = {
                      driverKey: driverId,
                      ids: chosen,
                      pressedId: item.id,
                      startY: event.clientY,
                      origin: drafts[driverId] ?? [],
                      rowHeight,
                      moved: false,
                    };
                    setDragIds(chosen);
                  }}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground",
                      item.finished && "cursor-not-allowed",
                    )}
                    aria-hidden
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                  <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center rounded-lg border px-2.5 py-0.5 font-mono text-base font-bold",
                      item.straordinaria
                        ? "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300"
                        : item.premium
                          ? "border-yellow-600 bg-yellow-500/30 text-yellow-800 dark:border-yellow-400 dark:bg-yellow-500/40 dark:text-yellow-200"
                          : "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200",
                    )}
                  >
                    {item.code}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{item.address}</span>
                  {item.time ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{item.time}</span> : null}
                  {item.finished ? <span className="shrink-0 text-[11px] font-medium text-muted-foreground">Fatto</span> : null}
                </li>
                );
              })}
            </ul>
          </>
        )}
        <div className="flex items-center justify-end gap-2">
          {saving ? (
            <span className="mr-auto inline-flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Salvataggio…
            </span>
          ) : (selected[driverId] ?? []).length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="mr-auto h-9 w-9"
              aria-label="Esci dalla selezione"
              title="Esci dalla selezione"
              onClick={() => setSelected((current) => ({ ...current, [driverId]: [] }))}
            >
              <X className="h-4 w-4" />
            </Button>
          ) : null}
          <Button type="button" variant="outline" disabled={saving} onClick={() => void close(false)}>
            Chiudi
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
