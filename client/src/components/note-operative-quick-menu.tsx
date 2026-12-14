import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { noteCategoryTone, noteIndexChipLabel } from "@/lib/note-operative-tone";
import { cn } from "@/lib/utils";

export type NoteQuickCategory = {
  id: number;
  name: string;
  dayOnly: boolean;
  options: Array<{ id: number; label: string }>;
};

export function NoteOperativeQuickMenu({
  x,
  y,
  categories,
  busy,
  onClose,
  onPick,
}: {
  x: number;
  y: number;
  categories: NoteQuickCategory[];
  busy: boolean;
  onClose: () => void;
  onPick: (categoryId: number, optionId: number | null) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const selected = categories.find((category) => category.id === categoryId) ?? null;

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const left = Math.min(x, window.innerWidth - 240);
  const top = Math.min(y, window.innerHeight - 280);

  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      className="fixed z-[10000] w-56 rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <p className="px-2 pb-1 pt-0.5 text-[11px] font-extrabold uppercase tracking-wide text-muted-foreground">
        Note operative
      </p>
      {categories.length === 0 ? (
        <p className="px-2 py-2 text-sm text-muted-foreground">Nessuna categoria.</p>
      ) : (
        <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {categories.map((category) => {
            const tone = noteCategoryTone(category.name, category.dayOnly);
            const open = category.id === categoryId;
            return (
              <div key={category.id}>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  className={cn(
                    "flex w-full items-center rounded-full border px-2.5 py-1 text-left text-xs font-semibold hover:opacity-80 disabled:opacity-50",
                    tone.chip,
                  )}
                  onClick={() => {
                    if (category.options.length > 0) {
                      setCategoryId(category.id);
                      return;
                    }
                    onPick(category.id, null);
                  }}
                >
                  {noteIndexChipLabel(category.name)}
                </button>
                {open && category.options.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1 px-1 pb-1">
                    {category.options.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        disabled={busy}
                        className="rounded border border-border bg-background px-2 py-0.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
                        onClick={() => onPick(category.id, option.id)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {busy ? (
        <p className="flex items-center gap-1.5 px-2 pt-1 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          Inserimento…
        </p>
      ) : selected ? (
        <p className="px-2 pt-1 text-xs text-muted-foreground">Scegli il tipo.</p>
      ) : (
        <p className="px-2 pt-1 text-xs text-muted-foreground">Scegli la categoria.</p>
      )}
    </div>,
    document.body,
  );
}
