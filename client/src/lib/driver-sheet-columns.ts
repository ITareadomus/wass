import { useCallback, useState } from "react";

export type DriverSheetColumnId =
  | "seq"
  | "tipo"
  | "codice"
  | "cliente"
  | "indirizzo"
  | "finestra"
  | "outin"
  | "cleaner"
  | "telefono"
  | "divani"
  | "chiavi"
  | "noteOperative"
  | "note";

export type DriverSheetColumn = {
  id: DriverSheetColumnId;
  label: string;
  printLabel?: string;
  /** Larghezza in stampa (% del foglio). Le colonne note si dividono lo spazio che avanza. */
  printWidth: number;
  flexible?: boolean;
  locked?: boolean;
  hiddenByDefault?: boolean;
  headClass: string;
};

export const DRIVER_SHEET_COLUMNS: readonly DriverSheetColumn[] = [
  { id: "seq", label: "Seq.", printWidth: 4, locked: true, headClass: "driver-sheet-col-lead w-[52px] min-w-[52px] max-w-[52px] px-2 text-center" },
  { id: "tipo", label: "Tipo", printWidth: 4, headClass: "driver-sheet-col-lead w-[44px] min-w-[44px] max-w-[56px] px-1 text-center" },
  { id: "codice", label: "Codice adam", printLabel: "Codice", printWidth: 8, headClass: "driver-sheet-col-lead min-w-[88px] px-2 text-center" },
  { id: "cliente", label: "Cliente", printWidth: 8, headClass: "driver-sheet-col-lead min-w-[100px] px-2 text-center" },
  { id: "indirizzo", label: "Indirizzo", printWidth: 12, headClass: "driver-sheet-col-emphasis min-w-[140px] px-2 text-left" },
  { id: "finestra", label: "Finestra di lavoro cleaner", printLabel: "Fin. cleaner", printWidth: 7, hiddenByDefault: true, headClass: "min-w-[140px] px-2 text-center" },
  { id: "outin", label: "Check-out / Check-in", printLabel: "Out/In", printWidth: 7, headClass: "min-w-[120px] px-2 text-center" },
  { id: "cleaner", label: "Cleaner", printWidth: 7, headClass: "driver-sheet-col-emphasis min-w-[88px] px-2 text-center" },
  { id: "telefono", label: "Telefono", printWidth: 8, headClass: "min-w-[88px] px-2 text-center" },
  { id: "divani", label: "Divani", printWidth: 6, hiddenByDefault: true, headClass: "min-w-[100px] px-2 text-left" },
  { id: "chiavi", label: "Chiavi", printWidth: 5, headClass: "min-w-[72px] max-w-[120px] px-1 text-center" },
  { id: "noteOperative", label: "Note operative", printWidth: 19, flexible: true, headClass: "min-w-[160px] px-2 text-left" },
  { id: "note", label: "Note", printWidth: 18, flexible: true, headClass: "min-w-[160px] px-2 text-left" },
];

/** Larghezze di stampa che sommano sempre a 100, qualunque sia la scelta delle colonne. */
export function driverSheetPrintWidths(columns: readonly DriverSheetColumn[]): Map<DriverSheetColumnId, number> {
  const sum = (list: readonly DriverSheetColumn[]) => list.reduce((total, column) => total + column.printWidth, 0);
  const flexible = columns.filter((column) => column.flexible);
  const fixedTotal = sum(columns.filter((column) => !column.flexible));
  const flexibleTotal = sum(flexible);
  return new Map(
    columns.map((column) => {
      if (flexible.length === 0) return [column.id, (column.printWidth / fixedTotal) * 100];
      if (!column.flexible) return [column.id, column.printWidth];
      return [column.id, (column.printWidth / flexibleTotal) * (100 - fixedTotal)];
    }),
  );
}

const STORAGE_KEY = "wass.driverSheet.columns";

type Choices = Partial<Record<DriverSheetColumnId, boolean>>;

function readChoices(): Choices {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeChoices(choices: Choices) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
  } catch {
    /* la scelta vale comunque per la pagina aperta */
  }
}

export function useDriverSheetColumns() {
  const [choices, setChoices] = useState<Choices>(readChoices);

  const isVisible = useCallback(
    (column: DriverSheetColumn) => {
      if (column.locked) return true;
      const choice = choices[column.id];
      return typeof choice === "boolean" ? choice : !column.hiddenByDefault;
    },
    [choices],
  );

  const setVisible = useCallback(
    (id: DriverSheetColumnId, visible: boolean) => {
      const next = { ...choices, [id]: visible };
      setChoices(next);
      writeChoices(next);
    },
    [choices],
  );

  const reset = useCallback(() => {
    setChoices({});
    writeChoices({});
  }, []);

  return { isVisible, setVisible, reset };
}
