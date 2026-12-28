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
  materials?: Array<{ fieldId: number; name: string; quantity: number }>;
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
  done?: boolean;
};

export type NoteOperativeDoc = {
  categories?: Category[];
  suspendedNotes?: NoteOperativeSuspendedNote[];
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

function entryView(category: Category, entry: Entry): { code: string; view: NoteOperativeEntryView } {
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
          .map((line) => (line.quantity > 1 ? `${line.name.trim()} × ${line.quantity}` : line.name.trim())),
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

export function noteOperativeHits(doc: NoteOperativeDoc | null | undefined, logisticCode: string): NoteOperativeHit[] {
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
    });
  }
  if (suspended.length) {
    hits.push({ categoryId: 0, category: "Note Sospese", dayOnly: false, entries: suspended });
  }
  if (!doc.categories) return hits;
  for (const category of doc.categories) {
    const entries: NoteOperativeEntryView[] = [];
    for (const entry of category.entries ?? []) {
      const read = entryView(category, entry);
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

/** Solo il testo del campo "Note" (operative e sospese aperte), senza formattazione né doppioni. */
export function noteOperativeTexts(doc: NoteOperativeDoc | null | undefined, logisticCode: string): string[] {
  const texts = noteOperativeHits(doc, logisticCode)
    .flatMap((hit) => hit.entries)
    .flatMap((entry) => entry.notes)
    .map((note) => stripNoteRichText(note))
    .filter(Boolean);
  return Array.from(new Set(texts));
}
