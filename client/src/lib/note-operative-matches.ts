import { stripNoteRichText } from "@shared/note-rich-text";

export type NoteOperativeEntryView = {
  choice: string | null;
  street: string | null;
  time: string | null;
  billing: "Sì" | "No" | null;
  reasons: Array<{ label: string; text: string }>;
  materials: string[];
  notes: string[];
};

export type NoteOperativeHit = {
  categoryId: number;
  category: string;
  dayOnly: boolean;
  entries: NoteOperativeEntryView[];
};

type Field = {
  id: number;
  label: string;
  kind: string;
  visibleWhenOptionId: number | null;
  options: Array<{ id: number; label: string }>;
};

type Entry = {
  customerName?: string;
  values?: Record<string, string>;
  materials?: Array<{ fieldId: number; packageId?: number | null; name: string; quantity: number }>;
};

type Category = {
  id?: number;
  name: string;
  dayOnly?: boolean;
  fields?: Field[];
  entries?: Entry[];
};

export type NoteOperativeSuspendedNote = {
  title?: string;
  adamCode?: string;
  addressClient?: string;
  customerName?: string;
  notes?: string;
  requestedDate?: string;
  priority?: string;
  pinned?: boolean;
  done?: boolean;
};

export type NoteOperativeDoc = {
  categories?: Category[];
  suspendedNotes?: NoteOperativeSuspendedNote[];
  packages?: Array<{ id: number; name: string; items?: Array<{ name: string; quantity: number }> }>;
};

function codeKey(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const digits = trimmed.replace(/^0+/, "");
  return digits || trimmed;
}

function textOf(entry: Entry, fieldId: number): string {
  return String(entry.values?.[String(fieldId)] ?? "").trim();
}

function fieldVisible(field: Field, entry: Entry, fields: Field[]): boolean {
  if (field.visibleWhenOptionId == null) return true;
  const owner = fields.find((item) => item.options.some((option) => option.id === field.visibleWhenOptionId));
  if (!owner) return false;
  const selected = owner.options.find((option) => String(option.id) === textOf(entry, owner.id));
  if (!selected) return false;
  if (field.kind === "yes_no") {
    const label = selected.label.trim().toLocaleLowerCase("it");
    return label === "consegna" || label === "lavaggio on-site";
  }
  return String(selected.id) === String(field.visibleWhenOptionId);
}

function materialLabel(line: { packageId?: number | null; name: string; quantity: number }, packages: NoteOperativeDoc["packages"]): string {
  const label = countLabel(line.name, line.quantity);
  const pack = line.packageId != null ? packages?.find((item) => item.id === line.packageId) : undefined;
  const items = (pack?.items ?? []).map((item) => countLabel(item.name, item.quantity));
  return items.length > 0 ? `${label} (${items.join(", ")})` : label;
}

function countLabel(name: string, quantity: number): string {
  return quantity > 1 ? `${name.trim()} × ${quantity}` : name.trim();
}

/** Campi della sospesa che nel dialog del task non servono: indirizzo, priorità (se impostata) e data richiesta. */
function suspendedExtras(note: NoteOperativeSuspendedNote): Pick<NoteOperativeEntryView, "street" | "reasons"> {
  const priority = note.priority === "urgente" ? "Urgente" : note.priority === "importante" ? "Importante" : "";
  const [year, month, day] = String(note.requestedDate ?? "").slice(0, 10).split("-");
  return {
    street: String(note.addressClient ?? "").trim() || null,
    reasons: [
      { label: "Cliente", text: String(note.customerName ?? "").trim() },
      { label: "Priorità", text: priority },
      { label: "Richiesta", text: year && month && day ? `${day}/${month}/${year}` : "" },
    ].filter((reason) => reason.text),
  };
}

function entryView(
  category: Category,
  entry: Entry,
  packages?: NoteOperativeDoc["packages"],
): { code: string; view: NoteOperativeEntryView } {
  const fields = category.fields ?? [];
  const visible = fields.filter((field) => fieldVisible(field, entry, fields));
  const codeField = visible.find((field) => field.kind === "adam_code");
  const view: NoteOperativeEntryView = {
    choice: null,
    street: null,
    time: null,
    billing: null,
    reasons: [],
    materials: [],
    notes: [],
  };
  for (const field of visible) {
    if (field.kind === "adam_code") continue;
    if (field.kind === "materials") {
      view.materials.push(
        ...(entry.materials ?? [])
          .filter((line) => line.fieldId === field.id && line.quantity > 0 && line.name.trim())
          .map((line) => materialLabel(line, packages)),
      );
      continue;
    }
    const value = textOf(entry, field.id);
    if (!value) continue;
    if (field.kind === "choice") {
      view.choice = field.options.find((option) => String(option.id) === value)?.label ?? null;
      continue;
    }
    if (field.kind === "yes_no") {
      view.billing = value === "1" ? "Sì" : value === "0" ? "No" : null;
      continue;
    }
    if (field.kind === "time") {
      view.time = value;
      continue;
    }
    if (field.kind === "street") {
      view.street = value;
      continue;
    }
    if (field.kind === "long_text") {
      view.notes.push(value);
      continue;
    }
    if (field.kind === "text") view.reasons.push({ label: field.label, text: value });
  }
  return { code: codeField ? textOf(entry, codeField.id) : "", view };
}

/** Con `full` aggiunge ciò che il dialog del task non mostra: dati della sospesa e contenuto dei pacchetti. */
export function noteOperativeHits(
  doc: NoteOperativeDoc | null | undefined,
  logisticCode: string,
  { full = false }: { full?: boolean } = {},
): NoteOperativeHit[] {
  const wanted = codeKey(logisticCode);
  if (!wanted || !doc) return [];
  const hits: NoteOperativeHit[] = [];
  const suspended: NoteOperativeEntryView[] = [];
  for (const note of doc.suspendedNotes ?? []) {
    if (note.done) continue;
    const code = String(note.adamCode ?? "").trim();
    if (!code || codeKey(code) !== wanted) continue;
    const title = String(note.title ?? "").trim();
    const notes = String(note.notes ?? "").trim();
    suspended.push({
      choice: title || null,
      street: null,
      time: null,
      billing: null,
      reasons: [],
      materials: [],
      notes: notes ? [notes] : [],
      ...(full ? suspendedExtras(note) : {}),
    });
  }
  if (suspended.length) {
    hits.push({ categoryId: 0, category: "Note Sospese", dayOnly: false, entries: suspended });
  }
  if (!doc.categories) return hits;
  for (const category of doc.categories) {
    const entries: NoteOperativeEntryView[] = [];
    for (const entry of category.entries ?? []) {
      const read = entryView(category, entry, full ? doc.packages : undefined);
      if (!read.code || codeKey(read.code) !== wanted) continue;
      const customer = String(entry.customerName ?? "").trim();
      entries.push(
        customer
          ? { ...read.view, reasons: [{ label: "Cliente", text: customer }, ...read.view.reasons] }
          : read.view,
      );
    }
    if (entries.length) hits.push({ categoryId: category.id ?? 0, category: category.name, dayOnly: category.dayOnly === true, entries });
  }
  return hits;
}

/**
 * Categorie che servono agli autisti, per ID perché i nomi cambiano tra dev e produzione:
 * 3 Restituzioni Strutture, 4 Pulizie Straordinarie, 5 Logistiche Varie, 10 Gestione Tessili.
 */
const DRIVER_SHEET_CATEGORY_IDS = new Set([3, 4, 5, 10]);

/** Stampa autisti: solo il testo del campo "Note" delle categorie che li riguardano, senza formattazione né doppioni. */
export function driverSheetNoteTexts(doc: NoteOperativeDoc | null | undefined, logisticCode: string): string[] {
  const texts = noteOperativeHits(doc, logisticCode)
    .filter((hit) => DRIVER_SHEET_CATEGORY_IDS.has(hit.categoryId))
    .flatMap((hit) => hit.entries)
    .flatMap((entry) => entry.notes)
    .map((note) => stripNoteRichText(note))
    .filter(Boolean);
  return Array.from(new Set(texts));
}
