import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DriverSheetColumn, DriverSheetColumnId } from "@/lib/driver-sheet-columns";

export function DriverSheetColumnsButton({
  columns,
  isVisible,
  onChange,
  onReset,
}: {
  columns: readonly DriverSheetColumn[];
  isVisible: (column: DriverSheetColumn) => boolean;
  onChange: (id: DriverSheetColumnId, visible: boolean) => void;
  onReset: () => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-viewer-allow=""
          className="flex h-7 shrink-0 items-center gap-1 border-2 border-custom-blue px-2 text-[10px] font-semibold print:hidden"
          title="Scegli le colonne da mostrare e stampare"
        >
          <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden />
          Personalizza
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3 print:hidden" data-viewer-allow="">
        <p className="text-sm font-semibold">Colonne da stampare</p>
        <div className="mt-2 max-h-[60vh] space-y-0.5 overflow-y-auto">
          {columns
            .filter((column) => !column.locked)
            .map((column) => (
              <label
                key={column.id}
                className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted"
              >
                <Checkbox
                  data-viewer-allow=""
                  checked={isVisible(column)}
                  onCheckedChange={(checked) => onChange(column.id, checked === true)}
                />
                {column.label}
              </label>
            ))}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-viewer-allow=""
          className="mt-2 h-7 w-full text-xs"
          onClick={onReset}
        >
          Ripristina predefinite
        </Button>
      </PopoverContent>
    </Popover>
  );
}
