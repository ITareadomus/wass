import type { ResultSetHeader, RowDataPacket } from "mysql2";
import * as mysql from "mysql2/promise";
import { databaseConfig } from "../../config/database";
import { noteRichTextHtml, noteRichTextIsEmpty } from "../../shared/note-rich-text";
import { parseHandoverNoticeColor, type HandoverNoticeColor } from "../../shared/handover-notice-color";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_ENTRIES = 300;
const MAX_MATERIALS = 50;
const MAX_TEXT = 20000;

const DAY_FIELDS = [
  { label: "Codice ADAM", kind: "adam_code", sortOrder: 10 },
  { label: "Via", kind: "street", sortOrder: 20 },
  { label: "Note", kind: "long_text", sortOrder: 30 },
] as const;

export class HandoverError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type HandoverFieldKind =
  | "text"
  | "long_text"
  | "adam_code"
  | "street"
  | "time"
  | "yes_no"
  | "choice"
  | "materials";

export type HandoverOption = { id: number; label: string };

export type HandoverField = {
  id: number;
  label: string;
  kind: HandoverFieldKind;
  required: boolean;
  visibleWhenOptionId: number | null;
  options: HandoverOption[];
};

export type HandoverMaterialLine = {
  fieldId: number;
  materialId: number | null;
  packageId: number | null;
  name: string;
  quantity: number;
};

export type HandoverEntry = {
  id?: number;
  customerName: string;
  values: Record<string, string>;
  materials: HandoverMaterialLine[];
};

export type HandoverCategory = {
  id: number;
  name: string;
  dayOnly: boolean;
  fields: HandoverField[];
  entries: HandoverEntry[];
};

export type HandoverMaterial = { id: number; name: string; deletable: boolean };

export type HandoverPackageItem = { materialId: number; name: string; quantity: number };

export type HandoverPackage = { id: number; name: string; deletable: boolean; items: HandoverPackageItem[] };

export type HandoverSuspendedPriority = "base" | "importante" | "urgente";

export type HandoverSuspendedNote = {
  id: number;
  title: string;
  notes: string;
  customerName: string;
  adamCode: string;
  addressClient: string;
  priority: HandoverSuspendedPriority;
  pinned: boolean;
  sortOrder: number;
  requestedDate: string;
  completedDate: string | null;
  done: boolean;
};

export type HandoverNotice = {
  id: number;
  title: string;
  body: string;
  color: HandoverNoticeColor;
  sortOrder: number;
};

export type HandoverDocument = {
  date: string;
  title: string;
  maxExtraCategories: number;
  materials: HandoverMaterial[];
  packages: HandoverPackage[];
  categories: HandoverCategory[];
  suspendedNotes: HandoverSuspendedNote[];
  suspendedHistory: HandoverSuspendedNote[];
  notices: HandoverNotice[];
};

type FieldRow = {
  id: number;
  categoryId: number;
  label: string;
  kind: HandoverFieldKind;
  required: boolean;
  visibleWhenOptionId: number | null;
  optionIds: Set<number>;
  optionLabels: Map<number, string>;
};

export function isWorkDate(value: unknown): value is string {
  return typeof value === "string" && DATE_RE.test(value);
}

async function openAdam(): Promise<mysql.Connection> {
  return mysql.createConnection({
    host: databaseConfig.mysql.host,
    port: databaseConfig.mysql.port,
    user: databaseConfig.mysql.user,
    password: databaseConfig.mysql.password,
    database: databaseConfig.mysql.database,
    connectTimeout: 20000,
  });
}

async function withConn<T>(work: (conn: mysql.Connection) => Promise<T>): Promise<T> {
  const conn = await openAdam();
  try {
    return await work(conn);
  } finally {
    await conn.end();
  }
}

async function withTx<T>(work: (conn: mysql.Connection) => Promise<T>): Promise<T> {
  return withConn(async (conn) => {
    await conn.beginTransaction();
    try {
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    }
  });
}

function asNumber(value: unknown): number {
  const number = Number(value);
  if (!Number.isInteger(number)) throw new HandoverError(500, "Id non valido dal database");
  return number;
}

function asDateKey(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return null;
}

function isMissingTable(error: unknown): boolean {
  return (error as { code?: string }).code === "ER_NO_SUCH_TABLE";
}

function clipText(value: unknown, max: number, label: string): string {
  const text = value == null ? "" : String(value).trim();
  if (text.length > max) throw new HandoverError(400, `${label} troppo lungo`);
  return text;
}

function romeToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function asPriority(value: unknown): HandoverSuspendedPriority {
  const text = String(value ?? "").trim().toLocaleLowerCase("it");
  if (text === "importante" || text === "urgente") return text;
  return "base";
}

function mapSuspendedNote(row: RowDataPacket, fallbackDate: string): HandoverSuspendedNote {
  return {
    id: asNumber(row.id),
    title: String(row.title ?? ""),
    notes: String(row.notes ?? ""),
    customerName: String(row.customer_name ?? ""),
    adamCode: String(row.adam_code ?? ""),
    addressClient: String(row.address_client ?? ""),
    priority: asPriority(row.priority),
    pinned: Number(row.pinned) === 1,
    sortOrder: Number(row.sort_order) || 0,
    requestedDate: asDateKey(row.requested_date) ?? fallbackDate,
    completedDate: asDateKey(row.completed_date),
    done: Number(row.done) === 1,
  };
}

const SUSPENDED_SELECT = `SELECT id, title, notes, customer_name, adam_code, address_client, priority, pinned, sort_order,
              DATE_FORMAT(requested_date, '%Y-%m-%d') AS requested_date,
              DATE_FORMAT(completed_date, '%Y-%m-%d') AS completed_date,
              done
       FROM app_handover_suspended_note`;

function suspendedArchived(note: { done: boolean; completedDate: string | null }, today: string): boolean {
  return note.done && note.completedDate !== today;
}

async function listSuspendedNotes(conn: mysql.Connection, archived: boolean): Promise<HandoverSuspendedNote[]> {
  const today = romeToday();
  try {
    const [rows] = await conn.query<RowDataPacket[]>(
      `${SUSPENDED_SELECT}
       WHERE ${archived
         ? "done = 1 AND (completed_date IS NULL OR completed_date <> ?)"
         : "done = 0 OR (done = 1 AND completed_date = ?)"}
       ORDER BY ${archived ? "completed_date DESC, id DESC" : "pinned DESC, CASE priority WHEN 'urgente' THEN 0 WHEN 'importante' THEN 1 ELSE 2 END, requested_date DESC, id DESC"}`,
      [today],
    );
    return rows.map((row) => mapSuspendedNote(row, today));
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

async function listSuspendedBundle(conn: mysql.Connection): Promise<{
  suspendedNotes: HandoverSuspendedNote[];
  suspendedHistory: HandoverSuspendedNote[];
}> {
  return {
    suspendedNotes: await listSuspendedNotes(conn, false),
    suspendedHistory: await listSuspendedNotes(conn, true),
  };
}

function isMissingColumn(error: unknown): boolean {
  return (error as { code?: string }).code === "ER_BAD_FIELD_ERROR";
}

function mapNotice(row: RowDataPacket): HandoverNotice {
  return {
    id: asNumber(row.id),
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    color: parseHandoverNoticeColor(row.color),
    sortOrder: Number(row.sort_order) || 0,
  };
}

async function listNotices(conn: mysql.Connection): Promise<HandoverNotice[]> {
  try {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, title, body, color, sort_order
       FROM app_handover_notice
       ORDER BY sort_order, id`,
    );
    return rows.map(mapNotice);
  } catch (error) {
    if (isMissingTable(error)) return [];
    if (isMissingColumn(error)) {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, title, body, sort_order
         FROM app_handover_notice
         ORDER BY sort_order, id`,
      );
      return rows.map(mapNotice);
    }
    throw error;
  }
}

type NoticeDraft = {
  id: number | null;
  title: string;
  body: string;
  color: HandoverNoticeColor;
  sortOrder: number;
};

function noticeDraftEmpty(draft: NoticeDraft): boolean {
  return !draft.title && noteRichTextIsEmpty(draft.body);
}

function parseNoticeDrafts(raw: unknown): NoticeDraft[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw)) throw new HandoverError(400, "Avvisi non validi");
  if (raw.length > MAX_ENTRIES) throw new HandoverError(400, "Troppi avvisi");
  const drafts: NoticeDraft[] = [];
  for (const item of raw) {
    const row = assertRecord(item, "Avviso");
    const title = clipText(row.title, 255, "Titolo avviso");
    const body = noteRichTextHtml(clipText(row.body, MAX_TEXT, "Testo avviso"));
    const color = parseHandoverNoticeColor(row.color);
    const sortOrder = Number(row.sortOrder);
    const id = row.id == null || row.id === "" ? null : parseId(row.id, "Avviso");
    const draft = {
      id,
      title,
      body,
      color,
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
    };
    if (noticeDraftEmpty(draft) && id == null) continue;
    drafts.push(draft);
  }
  return drafts;
}

async function saveNotices(conn: mysql.Connection, raw: unknown, allowNoticeColor = false): Promise<HandoverNotice[]> {
  const drafts = parseNoticeDrafts(raw);
  if (drafts == null) return listNotices(conn);

  let current: HandoverNotice[];
  try {
    current = await listNotices(conn);
  } catch (error) {
    if (isMissingTable(error)) throw new HandoverError(500, "Tabella avvisi mancante");
    throw error;
  }
  const byId = new Map(current.map((notice) => [notice.id, notice]));
  const kept = new Set<number>();

  try {
    for (let index = 0; index < drafts.length; index += 1) {
      const draft = drafts[index];
      const empty = noticeDraftEmpty(draft);
      if (draft.id != null) {
        if (!byId.has(draft.id)) throw new HandoverError(400, "Avviso non trovato");
        if (empty) {
          await conn.query(`DELETE FROM app_handover_notice WHERE id = ?`, [draft.id]);
          continue;
        }
        const existing = byId.get(draft.id);
        const color = allowNoticeColor ? draft.color : existing?.color ?? "giallo";
        try {
          await conn.query(
            `UPDATE app_handover_notice
             SET title = ?, body = ?, color = ?, sort_order = ?
             WHERE id = ?`,
            [draft.title, draft.body, color, draft.sortOrder || (index + 1) * 10, draft.id],
          );
        } catch (error) {
          if (!isMissingColumn(error)) throw error;
          await conn.query(
            `UPDATE app_handover_notice
             SET title = ?, body = ?, sort_order = ?
             WHERE id = ?`,
            [draft.title, draft.body, draft.sortOrder || (index + 1) * 10, draft.id],
          );
        }
        kept.add(draft.id);
        continue;
      }
      if (empty) continue;
      const color = allowNoticeColor ? draft.color : "giallo";
      let inserted: ResultSetHeader;
      try {
        [inserted] = await conn.query<ResultSetHeader>(
          `INSERT INTO app_handover_notice (title, body, color, sort_order) VALUES (?, ?, ?, ?)`,
          [draft.title, draft.body, color, draft.sortOrder || (index + 1) * 10],
        );
      } catch (error) {
        if (!isMissingColumn(error)) throw error;
        [inserted] = await conn.query<ResultSetHeader>(
          `INSERT INTO app_handover_notice (title, body, sort_order) VALUES (?, ?, ?)`,
          [draft.title, draft.body, draft.sortOrder || (index + 1) * 10],
        );
      }
      kept.add(asNumber(inserted.insertId));
    }
    for (const notice of current) {
      if (!kept.has(notice.id)) {
        await conn.query(`DELETE FROM app_handover_notice WHERE id = ?`, [notice.id]);
      }
    }
  } catch (error) {
    if (error instanceof HandoverError) throw error;
    if (isMissingTable(error)) throw new HandoverError(500, "Tabella avvisi mancante");
    throw error;
  }

  return listNotices(conn);
}

type SuspendedDraft = {
  id: number | null;
  title: string;
  notes: string;
  customerName: string;
  adamCode: string;
  addressClient: string;
  priority: HandoverSuspendedPriority;
  pinned: boolean;
  sortOrder: number;
  requestedDate: string | null;
  done: boolean;
};

function suspendedDraftEmpty(draft: SuspendedDraft): boolean {
  return !draft.title && noteRichTextIsEmpty(draft.notes) && !draft.customerName && !draft.adamCode && !draft.addressClient;
}

function parseSuspendedDrafts(raw: unknown): SuspendedDraft[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw)) throw new HandoverError(400, "Note sospese non valide");
  if (raw.length > MAX_ENTRIES) throw new HandoverError(400, "Troppe note sospese");
  const drafts: SuspendedDraft[] = [];
  for (const item of raw) {
    const row = assertRecord(item, "Nota sospesa");
    const title = clipText(row.title, 255, "Titolo").toLocaleUpperCase("it");
    const notes = noteRichTextHtml(clipText(row.notes, MAX_TEXT, "Note"));
    const customerName = clipText(row.customerName, 255, "Cliente");
    const adamCode = clipText(row.adamCode, 64, "Codice ADAM");
    const addressClient = clipText(row.addressClient, 512, "Indirizzo");
    const done = row.done === true || row.done === 1 || row.done === "1";
    const pinned = row.pinned === true || row.pinned === 1 || row.pinned === "1";
    const sortOrder = Number(row.sortOrder);
    const id = row.id == null || row.id === "" ? null : parseId(row.id, "Nota sospesa");
    const requestedDate = parseOptionalRequestedDate(row.requestedDate);
    const draft = {
      id,
      title,
      notes,
      customerName,
      adamCode,
      addressClient,
      priority: asPriority(row.priority),
      pinned,
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
      requestedDate,
      done,
    };
    if (suspendedDraftEmpty(draft) && id == null) continue;
    drafts.push(draft);
  }
  return drafts;
}

function parseOptionalRequestedDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  const key = asDateKey(value);
  if (!key || !DATE_RE.test(key)) throw new HandoverError(400, "Data richiesta non valida");
  return key;
}

function requestedDateForSave(
  draft: SuspendedDraft,
  existing: HandoverSuspendedNote | undefined,
  today: string,
  allowCustomRequestedDate: boolean,
  completedDate: string | null,
): string {
  const requestedDate = allowCustomRequestedDate && draft.requestedDate
    ? draft.requestedDate
    : existing?.requestedDate ?? today;
  if (completedDate && requestedDate > completedDate) {
    throw new HandoverError(400, "La data richiesta non può essere dopo la data di completamento");
  }
  return requestedDate;
}

async function saveSuspendedNotes(
  conn: mysql.Connection,
  rawOpen: unknown,
  rawHistory: unknown,
  allowCustomRequestedDate = false,
): Promise<{ suspendedNotes: HandoverSuspendedNote[]; suspendedHistory: HandoverSuspendedNote[] }> {
  const openDrafts = parseSuspendedDrafts(rawOpen);
  const historyDrafts = parseSuspendedDrafts(rawHistory);
  if (openDrafts == null && historyDrafts == null) return listSuspendedBundle(conn);

  const today = romeToday();
  let current: HandoverSuspendedNote[];
  try {
    current = [...(await listSuspendedNotes(conn, false)), ...(await listSuspendedNotes(conn, true))];
  } catch (error) {
    if (isMissingTable(error)) throw new HandoverError(500, "Tabella note sospese mancante");
    throw error;
  }
  const byId = new Map(current.map((note) => [note.id, note]));
  const keptOpen = new Set<number>();
  const keptHistory = new Set<number>();

  const writeDraft = async (draft: SuspendedDraft, index: number, history: boolean) => {
    const empty = suspendedDraftEmpty(draft);
    if (draft.id != null) {
      const existing = byId.get(draft.id);
      if (!existing) throw new HandoverError(400, "Nota sospesa non trovata");
      if (empty) {
        await conn.query(`DELETE FROM app_handover_suspended_note WHERE id = ?`, [draft.id]);
        return;
      }
      const done = history ? true : draft.done;
      const completedDate = done ? existing.completedDate ?? today : null;
      const requestedDate = requestedDateForSave(draft, existing, today, allowCustomRequestedDate, completedDate);
      await conn.query(
        `UPDATE app_handover_suspended_note
         SET title = ?, notes = ?, customer_name = ?, adam_code = ?, address_client = ?,
             priority = ?, pinned = ?, done = ?, requested_date = ?, completed_date = ?, sort_order = ?
         WHERE id = ?`,
        [
          draft.title,
          draft.notes || null,
          draft.customerName,
          draft.adamCode,
          draft.addressClient,
          draft.priority,
          draft.pinned ? 1 : 0,
          done ? 1 : 0,
          requestedDate,
          completedDate,
          draft.sortOrder || index * 10,
          draft.id,
        ],
      );
      if (suspendedArchived({ done, completedDate }, today)) keptHistory.add(draft.id);
      else keptOpen.add(draft.id);
      return;
    }
    if (empty || history) return;
    const done = draft.done;
    const completedDate = done ? today : null;
    const requestedDate = requestedDateForSave(draft, undefined, today, allowCustomRequestedDate, completedDate);
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO app_handover_suspended_note
         (title, notes, customer_name, adam_code, address_client, priority, pinned,
          requested_date, completed_date, done, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        draft.title,
        draft.notes || null,
        draft.customerName,
        draft.adamCode,
        draft.addressClient,
        draft.priority,
        draft.pinned ? 1 : 0,
        requestedDate,
        completedDate,
        done ? 1 : 0,
        draft.sortOrder || index * 10,
      ],
    );
    const id = asNumber(inserted.insertId);
    keptOpen.add(id);
  };

  try {
    if (openDrafts) {
      for (let index = 0; index < openDrafts.length; index += 1) {
        await writeDraft(openDrafts[index], index, false);
      }
      const historyIds = new Set((historyDrafts ?? []).map((draft) => draft.id).filter((id): id is number => id != null));
      for (const note of current) {
        if (!suspendedArchived(note, today) && !keptOpen.has(note.id) && !keptHistory.has(note.id) && !historyIds.has(note.id)) {
          await conn.query(`DELETE FROM app_handover_suspended_note WHERE id = ?`, [note.id]);
        }
      }
    }
    if (historyDrafts) {
      for (let index = 0; index < historyDrafts.length; index += 1) {
        const draft = historyDrafts[index];
        if (draft.id == null) continue;
        await writeDraft({ ...draft, done: draft.done }, index, draft.done);
      }
      for (const note of current) {
        if (suspendedArchived(note, today) && !keptHistory.has(note.id) && !keptOpen.has(note.id)) {
          await conn.query(`DELETE FROM app_handover_suspended_note WHERE id = ?`, [note.id]);
        }
      }
    }
  } catch (error) {
    if (error instanceof HandoverError) throw error;
    if (isMissingTable(error)) throw new HandoverError(500, "Tabella note sospese mancante");
    throw error;
  }

  return listSuspendedBundle(conn);
}

function parseId(value: unknown, label: string): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isInteger(number) || number <= 0) throw new HandoverError(400, `${label} non valido`);
  return number;
}

function parseQuantity(value: unknown): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < 1 || number > 999) throw new HandoverError(400, "Quantità non valida");
  return number;
}

let entryCustomerColumnReady = false;

async function ensureEntryCustomerColumn(conn: mysql.Connection): Promise<void> {
  if (entryCustomerColumnReady) return;
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'app_handover_entry'
       AND COLUMN_NAME = 'customer_name'`,
  );
  if (rows.length === 0) {
    await conn.query(
      `ALTER TABLE app_handover_entry
       ADD COLUMN customer_name VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT ''`,
    );
    await conn.query(
      `UPDATE app_handover_entry e
       INNER JOIN app_handover_value v ON v.entry_id = e.id
       INNER JOIN app_handover_field f ON f.id = v.field_id AND f.kind = 'adam_code'
       INNER JOIN app_structures s ON s.logistic_code = v.value
       LEFT JOIN app_customers c ON c.id = s.customer_id
       SET e.customer_name = TRIM(c.name)
       WHERE e.customer_name = ''
         AND c.name IS NOT NULL
         AND TRIM(c.name) <> ''`,
    );
  }
  entryCustomerColumnReady = true;
}

async function customerNameForAdamCode(conn: mysql.Connection, code: string): Promise<string> {
  const logisticCode = code.trim();
  if (!logisticCode) return "";
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT c.name AS customer_name
     FROM app_structures s
     LEFT JOIN app_customers c ON c.id = s.customer_id
     WHERE s.logistic_code = ?
     ORDER BY s.active DESC, s.id DESC
     LIMIT 1`,
    [logisticCode],
  );
  return String(rows[0]?.customer_name ?? "").trim();
}

async function ensureHandover(conn: mysql.Connection, date: string): Promise<number> {
  const [existing] = await conn.query<RowDataPacket[]>(`SELECT id FROM app_handover WHERE work_date = ?`, [date]);
  if (existing[0]) return asNumber(existing[0].id);
  try {
    const [inserted] = await conn.query<ResultSetHeader>(`INSERT INTO app_handover (work_date) VALUES (?)`, [date]);
    return asNumber(inserted.insertId);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== "ER_DUP_ENTRY") throw error;
    const [again] = await conn.query<RowDataPacket[]>(`SELECT id FROM app_handover WHERE work_date = ?`, [date]);
    if (!again[0]) throw error;
    return asNumber(again[0].id);
  }
}

async function listMaterials(conn: mysql.Connection): Promise<HandoverMaterial[]> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT id, name, deletable FROM app_handover_material WHERE deleted_at IS NULL ORDER BY sort_order, id`,
  );
  return rows.map((row) => ({
    id: asNumber(row.id),
    name: String(row.name ?? ""),
    deletable: Number(row.deletable) === 1,
  }));
}

async function listPackages(conn: mysql.Connection): Promise<HandoverPackage[]> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT p.id, p.name, p.deletable, i.material_id, m.name AS material_name, i.quantity
     FROM app_handover_material_package p
     LEFT JOIN app_handover_material_package_item i ON i.package_id = p.id
     LEFT JOIN app_handover_material m ON m.id = i.material_id AND m.deleted_at IS NULL
     WHERE p.deleted_at IS NULL
     ORDER BY p.sort_order, p.id, i.id`,
  );
  const packages: HandoverPackage[] = [];
  const byId = new Map<number, HandoverPackage>();
  for (const row of rows) {
    const id = asNumber(row.id);
    let pack = byId.get(id);
    if (!pack) {
      pack = { id, name: String(row.name ?? ""), deletable: Number(row.deletable) === 1, items: [] };
      byId.set(id, pack);
      packages.push(pack);
    }
    if (row.material_id == null || row.material_name == null) continue;
    pack.items.push({
      materialId: asNumber(row.material_id),
      name: String(row.material_name),
      quantity: asNumber(row.quantity),
    });
  }
  return packages;
}

async function readSettings(conn: mysql.Connection): Promise<{ title: string; maxExtraCategories: number }> {
  const [rows] = await conn.query<RowDataPacket[]>(`SELECT setting_key, setting_value FROM app_handover_setting`);
  const map = new Map(rows.map((row) => [String(row.setting_key), String(row.setting_value ?? "")]));
  const parsed = Number(map.get("max_extra_categories"));
  return {
    title: map.get("title")?.trim() || "Note Operative",
    maxExtraCategories: Number.isInteger(parsed) && parsed >= 0 ? parsed : 5,
  };
}

async function loadCategories(conn: mysql.Connection, handoverId: number): Promise<HandoverCategory[]> {
  const [categoryRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, handover_id, name
     FROM app_handover_category
     WHERE active = 1 AND (handover_id IS NULL OR handover_id = ?)
     ORDER BY sort_order, id`,
    [handoverId],
  );
  const categories = categoryRows.map((row) => ({
    id: asNumber(row.id),
    name: String(row.name ?? ""),
    dayOnly: row.handover_id != null,
    fields: [] as HandoverField[],
    entries: [] as HandoverEntry[],
  }));
  if (categories.length === 0) return categories;

  const categoryIds = categories.map((category) => category.id);
  const [fieldRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, category_id, label, kind, required, visible_when_option_id
     FROM app_handover_field
     WHERE active = 1 AND category_id IN (${categoryIds.map(() => "?").join(",")})
     ORDER BY sort_order, id`,
    categoryIds,
  );
  const fieldsByCategory = new Map<number, HandoverField[]>();
  const fieldIds: number[] = [];
  for (const row of fieldRows) {
    const field: HandoverField = {
      id: asNumber(row.id),
      label: String(row.label ?? ""),
      kind: String(row.kind ?? "text") as HandoverFieldKind,
      required: Number(row.required) === 1,
      visibleWhenOptionId: row.visible_when_option_id == null ? null : asNumber(row.visible_when_option_id),
      options: [],
    };
    fieldIds.push(field.id);
    const list = fieldsByCategory.get(asNumber(row.category_id)) ?? [];
    list.push(field);
    fieldsByCategory.set(asNumber(row.category_id), list);
  }

  if (fieldIds.length > 0) {
    const [optionRows] = await conn.query<RowDataPacket[]>(
      `SELECT id, field_id, label
       FROM app_handover_option
       WHERE field_id IN (${fieldIds.map(() => "?").join(",")})
       ORDER BY sort_order, id`,
      fieldIds,
    );
    const optionsByField = new Map<number, HandoverOption[]>();
    for (const row of optionRows) {
      const list = optionsByField.get(asNumber(row.field_id)) ?? [];
      list.push({ id: asNumber(row.id), label: String(row.label ?? "") });
      optionsByField.set(asNumber(row.field_id), list);
    }
    for (const fields of fieldsByCategory.values()) {
      for (const field of fields) field.options = optionsByField.get(field.id) ?? [];
    }
  }

  await ensureEntryCustomerColumn(conn);
  const [entryRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, category_id, customer_name FROM app_handover_entry WHERE handover_id = ? ORDER BY sort_order, id`,
    [handoverId],
  );
  const entriesByCategory = new Map<number, { id: number; customerName: string; values: Record<string, string>; materials: HandoverMaterialLine[] }[]>();
  const entryIds: number[] = [];
  for (const row of entryRows) {
    const entry = {
      id: asNumber(row.id),
      customerName: String(row.customer_name ?? ""),
      values: {},
      materials: [] as HandoverMaterialLine[],
    };
    entryIds.push(entry.id);
    const list = entriesByCategory.get(asNumber(row.category_id)) ?? [];
    list.push(entry);
    entriesByCategory.set(asNumber(row.category_id), list);
  }

  if (entryIds.length > 0) {
    const marks = entryIds.map(() => "?").join(",");
    const [valueRows] = await conn.query<RowDataPacket[]>(
      `SELECT entry_id, field_id, value FROM app_handover_value WHERE entry_id IN (${marks})`,
      entryIds,
    );
    const [materialRows] = await conn.query<RowDataPacket[]>(
      `SELECT em.entry_id, em.field_id, em.material_id, em.package_id, COALESCE(p.name, em.name) AS name, em.quantity
       FROM app_handover_entry_material em
       LEFT JOIN app_handover_material m ON m.id = em.material_id
       LEFT JOIN app_handover_material_package p ON p.id = em.package_id AND p.deleted_at IS NULL
       WHERE em.entry_id IN (${marks})
         AND (em.material_id IS NULL OR m.deleted_at IS NULL)`,
      entryIds,
    );
    const entryById = new Map<number, { values: Record<string, string>; materials: HandoverMaterialLine[] }>();
    for (const list of entriesByCategory.values()) {
      for (const entry of list) entryById.set(entry.id, entry);
    }
    for (const row of valueRows) {
      const entry = entryById.get(asNumber(row.entry_id));
      if (!entry || row.value == null) continue;
      entry.values[String(asNumber(row.field_id))] = String(row.value);
    }
    for (const row of materialRows) {
      const entry = entryById.get(asNumber(row.entry_id));
      if (!entry) continue;
      entry.materials.push({
        fieldId: asNumber(row.field_id),
        materialId: row.material_id == null ? null : asNumber(row.material_id),
        packageId: row.package_id == null ? null : asNumber(row.package_id),
        name: String(row.name ?? ""),
        quantity: asNumber(row.quantity),
      });
    }
  }

  return categories.map((category) => ({
    ...category,
    fields: fieldsByCategory.get(category.id) ?? [],
    entries: (entriesByCategory.get(category.id) ?? []).map(({ id, customerName, values, materials }) => ({
      id,
      customerName,
      values,
      materials,
    })),
  }));
}

export async function loadHandover(date: string): Promise<HandoverDocument> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  return withConn(async (conn) => {
    await ensureEntryCustomerColumn(conn);
    const handoverId = await ensureHandover(conn, date);
    const settings = await readSettings(conn);
    return {
      date,
      title: "Note Operative",
      maxExtraCategories: settings.maxExtraCategories,
      materials: await listMaterials(conn),
      packages: await listPackages(conn),
      categories: await loadCategories(conn, handoverId),
      ...(await listSuspendedBundle(conn)),
      notices: await listNotices(conn),
    };
  });
}

/** Lettura senza creare la riga del giorno. Serve alle card dei task. */
export async function peekHandover(date: string): Promise<HandoverDocument> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  return withConn(async (conn) => {
    await ensureEntryCustomerColumn(conn);
    const settings = await readSettings(conn);
    const [existing] = await conn.query<RowDataPacket[]>(`SELECT id FROM app_handover WHERE work_date = ?`, [date]);
    if (!existing[0]) {
      return {
        date,
        title: "Note Operative",
        maxExtraCategories: settings.maxExtraCategories,
        materials: [],
        packages: await listPackages(conn),
        categories: await loadCategories(conn, -1),
        ...(await listSuspendedBundle(conn)),
        notices: await listNotices(conn),
      };
    }
    return {
      date,
      title: "Note Operative",
      maxExtraCategories: settings.maxExtraCategories,
      materials: await listMaterials(conn),
      packages: await listPackages(conn),
      categories: await loadCategories(conn, asNumber(existing[0].id)),
      ...(await listSuspendedBundle(conn)),
      notices: await listNotices(conn),
    };
  });
}

const CANCELLED_TASKS_CATEGORY = "Task Annullati";
const DUPLICATE_TASKS_CATEGORY = "Task doppi";

export function adamCodeKey(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const digits = trimmed.replace(/^0+/, "");
  return digits || trimmed;
}

async function listAdamCodesInCategory(date: string, categoryName: string): Promise<string[]> {
  if (!isWorkDate(date)) return [];
  return withConn(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT v.value
       FROM app_handover h
       JOIN app_handover_entry e ON e.handover_id = h.id
       JOIN app_handover_category c ON c.id = e.category_id AND c.active = 1 AND c.name = ?
       JOIN app_handover_value v ON v.entry_id = e.id
       JOIN app_handover_field f ON f.id = v.field_id AND f.kind = 'adam_code'
       WHERE h.work_date = ?`,
      [categoryName, date],
    );
    const keys = new Set<string>();
    for (const row of rows) {
      const key = adamCodeKey(String(row.value ?? ""));
      if (key) keys.add(key);
    }
    return [...keys];
  });
}

export async function listCancelledAdamCodes(date: string): Promise<string[]> {
  return listAdamCodesInCategory(date, CANCELLED_TASKS_CATEGORY);
}

export async function listDuplicateAdamCodes(date: string): Promise<string[]> {
  return listAdamCodesInCategory(date, DUPLICATE_TASKS_CATEGORY);
}

type HandoverLockSync = {
  lockedTaskIds: number[];
  releasedTaskIds: number[];
  lockedReasons: Record<number, string>;
};

async function categoryNameOf(categoryId: number): Promise<string> {
  return withConn(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT name FROM app_handover_category WHERE id = ? LIMIT 1`,
      [categoryId],
    );
    return String(rows[0]?.name ?? "");
  });
}

async function syncCancelledContainerLocks(date: string): Promise<HandoverLockSync> {
  try {
    const { pgDailyAssignmentsService } = await import("./pg-daily-assignments-service");
    const cancelled = await pgDailyAssignmentsService.ensureCancelledTaskContainerLocks(date);
    const releasedDuplicates = await pgDailyAssignmentsService.releaseDuplicateShortcutLocks(date);
    return {
      lockedTaskIds: cancelled.lockedTaskIds,
      releasedTaskIds: [...cancelled.releasedTaskIds, ...releasedDuplicates.releasedTaskIds],
      lockedReasons: cancelled.lockedReasons ?? {},
    };
  } catch (error) {
    console.warn("Lock Task Annullati non applicato", error);
    return { lockedTaskIds: [], releasedTaskIds: [], lockedReasons: {} };
  }
}

async function lockDuplicateFromQuickEntry(date: string, taskId: number | null): Promise<HandoverLockSync> {
  const base = await syncCancelledContainerLocks(date);
  if (taskId == null) return base;
  try {
    const { pgDailyAssignmentsService } = await import("./pg-daily-assignments-service");
    const locked = await pgDailyAssignmentsService.lockTaskFromDuplicateShortcut(date, taskId);
    return {
      lockedTaskIds: [...new Set([...base.lockedTaskIds, ...locked.lockedTaskIds])],
      releasedTaskIds: base.releasedTaskIds.filter((id) => !locked.lockedTaskIds.includes(id)),
      lockedReasons: { ...base.lockedReasons, ...locked.lockedReasons },
    };
  } catch (error) {
    console.warn("Lock Task doppi non applicato", error);
    return base;
  }
}

export async function appendHandoverTask(
  date: string,
  categoryId: number,
  input: { code: string; street?: string | null; optionId?: number | null; taskId?: number | null },
): Promise<{
  ok: true;
  categoryId: number;
  entryId: number;
  customerName: string;
  values: Record<string, string>;
  lockedTaskIds: number[];
  releasedTaskIds: number[];
  lockedReasons: Record<number, string>;
}> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  const code = input.code.trim();
  if (!code) throw new HandoverError(400, "Manca il codice ADAM");
  const saved = await withTx(async (conn) => {
    await ensureEntryCustomerColumn(conn);
    const handoverId = await ensureHandover(conn, date);
    const fields = (await readFieldMap(conn, handoverId)).get(categoryId);
    if (!fields) throw new HandoverError(400, "Sezione sconosciuta");
    const codeField = fields.find((field) => field.kind === "adam_code");
    const streetField = fields.find((field) => field.kind === "street");
    const choiceField = fields.find((field) => field.kind === "choice");
    if (choiceField && choiceField.optionIds.size > 0) {
      if (input.optionId == null || !choiceField.optionIds.has(input.optionId)) {
        throw new HandoverError(400, "Scegli il tipo");
      }
    }
    const [maxRow] = await conn.query<RowDataPacket[]>(
      `SELECT COALESCE(MAX(sort_order), 0) AS n FROM app_handover_entry WHERE handover_id = ? AND category_id = ?`,
      [handoverId, categoryId],
    );
    const customerName = await customerNameForAdamCode(conn, code);
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO app_handover_entry (handover_id, category_id, sort_order, customer_name) VALUES (?, ?, ?, ?)`,
      [handoverId, categoryId, asNumber(maxRow[0]?.n) + 10, customerName],
    );
    const entryId = asNumber(inserted.insertId);
    const values: Array<[number, string]> = [];
    if (codeField) values.push([codeField.id, code]);
    const street = input.street?.trim();
    if (streetField && street) values.push([streetField.id, street]);
    if (choiceField && input.optionId != null) values.push([choiceField.id, String(input.optionId)]);
    for (const [fieldId, value] of values) {
      await conn.query(`INSERT INTO app_handover_value (entry_id, field_id, value) VALUES (?, ?, ?)`, [
        entryId,
        fieldId,
        value,
      ]);
    }
    await conn.query(`UPDATE app_handover SET updated_at = NOW() WHERE id = ?`, [handoverId]);
    return {
      ok: true as const,
      categoryId,
      entryId,
      customerName,
      values: Object.fromEntries(values.map(([fieldId, value]) => [String(fieldId), value])),
    };
  });
  const categoryName = await categoryNameOf(categoryId);
  const taskId = input.taskId != null && Number.isInteger(input.taskId) && input.taskId > 0 ? input.taskId : null;
  const locks = categoryName.trim().toLocaleLowerCase("it") === DUPLICATE_TASKS_CATEGORY.toLocaleLowerCase("it")
    ? await lockDuplicateFromQuickEntry(date, taskId)
    : await syncCancelledContainerLocks(date);
  return { ...saved, ...locks };
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HandoverError(400, `${label} non valido`);
  return value as Record<string, unknown>;
}

function normalizeValue(field: FieldRow, raw: unknown): string | null {
  if (raw == null) return null;
  const value = String(raw).trim();
  if (!value) return null;
  if (field.kind === "materials") return null;
  if (field.kind === "time") {
    if (!TIME_RE.test(value)) throw new HandoverError(400, "Orario non valido");
    return value;
  }
  if (field.kind === "yes_no") {
    if (value !== "0" && value !== "1") throw new HandoverError(400, "Valore sì/no non valido");
    return value;
  }
  if (field.kind === "choice") {
    const optionId = Number(value);
    if (!field.optionIds.has(optionId)) throw new HandoverError(400, "Scelta non valida");
    return String(optionId);
  }
  if (value.length > MAX_TEXT) throw new HandoverError(400, "Testo troppo lungo");
  return value;
}

function choiceShowsBilling(label: string): boolean {
  const value = label.trim().toLocaleLowerCase("it");
  return value === "consegna" || value === "lavaggio on-site";
}

function fieldIsVisible(field: FieldRow, values: Record<string, string>, fields: FieldRow[]): boolean {
  if (field.visibleWhenOptionId == null) return true;
  const owner = fields.find((item) => item.optionIds.has(field.visibleWhenOptionId ?? -1));
  if (!owner) return true;
  const selected = Number(values[String(owner.id)]);
  if (!Number.isInteger(selected)) return false;
  if (field.kind === "yes_no") return choiceShowsBilling(owner.optionLabels.get(selected) ?? "");
  return selected === field.visibleWhenOptionId;
}

async function resolvePackage(conn: mysql.Connection, packageId: number): Promise<{ id: number; name: string }> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT id, name FROM app_handover_material_package WHERE id = ? AND deleted_at IS NULL`,
    [packageId],
  );
  if (!rows[0]) throw new HandoverError(400, "Pacchetto non trovato");
  return { id: asNumber(rows[0].id), name: String(rows[0].name ?? "") };
}

async function resolveMaterial(
  conn: mysql.Connection,
  materialId: number | null,
  name: string,
  deletable: boolean,
): Promise<{ id: number; name: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new HandoverError(400, "Materiale senza nome");
  if (trimmed.length > 255) throw new HandoverError(400, "Nome materiale troppo lungo");
  if (materialId != null) {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, name, active FROM app_handover_material WHERE id = ?`,
      [materialId],
    );
    if (rows[0]) {
      return { id: asNumber(rows[0].id), name: String(rows[0].name ?? trimmed) };
    }
  }
    const [byName] = await conn.query<RowDataPacket[]>(
    `SELECT id, name, active, deleted_at FROM app_handover_material WHERE name = ? LIMIT 1`,
    [trimmed],
  );
  if (byName[0]) {
    if (byName[0].deleted_at != null || Number(byName[0].active) === 0) {
      await conn.query(
        `UPDATE app_handover_material SET active = 1, deleted_at = NULL WHERE id = ?`,
        [byName[0].id],
      );
    }
    return { id: asNumber(byName[0].id), name: String(byName[0].name ?? trimmed) };
  }
  const [maxRow] = await conn.query<RowDataPacket[]>(`SELECT COALESCE(MAX(sort_order), 0) AS n FROM app_handover_material`);
  try {
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO app_handover_material (name, sort_order, active, created_at, deletable) VALUES (?, ?, 1, NOW(), ?)`,
      [trimmed, asNumber(maxRow[0]?.n) + 10, deletable ? 1 : 0],
    );
    return { id: asNumber(inserted.insertId), name: trimmed };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== "ER_DUP_ENTRY") throw error;
    const [again] = await conn.query<RowDataPacket[]>(
      `SELECT id, name FROM app_handover_material WHERE name = ? LIMIT 1`,
      [trimmed],
    );
    if (!again[0]) throw error;
    return { id: asNumber(again[0].id), name: String(again[0].name ?? trimmed) };
  }
}

async function readFieldMap(conn: mysql.Connection, handoverId: number): Promise<Map<number, FieldRow[]>> {
  const [categoryRows] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM app_handover_category WHERE active = 1 AND (handover_id IS NULL OR handover_id = ?)`,
    [handoverId],
  );
  const categoryIds = categoryRows.map((row) => asNumber(row.id));
  const byCategory = new Map<number, FieldRow[]>();
  for (const id of categoryIds) byCategory.set(id, []);
  if (categoryIds.length === 0) return byCategory;

  const [fieldRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, category_id, kind, visible_when_option_id
     FROM app_handover_field
     WHERE active = 1 AND category_id IN (${categoryIds.map(() => "?").join(",")})`,
    categoryIds,
  );
  const fields: FieldRow[] = fieldRows.map((row) => ({
    id: asNumber(row.id),
    categoryId: asNumber(row.category_id),
    label: "",
    kind: String(row.kind ?? "text") as HandoverFieldKind,
    required: false,
    visibleWhenOptionId: row.visible_when_option_id == null ? null : asNumber(row.visible_when_option_id),
    optionIds: new Set<number>(),
    optionLabels: new Map<number, string>(),
  }));
  if (fields.length > 0) {
    const [optionRows] = await conn.query<RowDataPacket[]>(
      `SELECT id, field_id, label FROM app_handover_option WHERE field_id IN (${fields.map(() => "?").join(",")})`,
      fields.map((field) => field.id),
    );
    const byField = new Map(fields.map((field) => [field.id, field]));
    for (const row of optionRows) {
      const field = byField.get(asNumber(row.field_id));
      const optionId = asNumber(row.id);
      field?.optionIds.add(optionId);
      field?.optionLabels.set(optionId, String(row.label ?? ""));
    }
  }
  for (const field of fields) {
    byCategory.get(field.categoryId)?.push(field);
  }
  return byCategory;
}

type KeptMaterialLine = {
  fieldId: number;
  materialId: number;
  name: string;
  quantity: number;
};

function materialEntryKey(fields: FieldRow[], values: Record<string, string>): string {
  return fields
    .filter((field) => field.kind === "adam_code" || field.kind === "street" || field.kind === "choice")
    .map((field) => `${field.kind}:${field.id}=${values[String(field.id)] ?? ""}`)
    .join("\n");
}

/** Righe di giornate già salvate il cui materiale ha deleted_at: non si vedono, ma il salvataggio le riscrive. */
async function snapshotDeletedMaterialLines(
  conn: mysql.Connection,
  handoverId: number,
  fieldsByCategory: Map<number, FieldRow[]>,
): Promise<Map<number, Array<{ key: string; lines: KeptMaterialLine[] }>>> {
  const byCategory = new Map<number, Array<{ key: string; lines: KeptMaterialLine[] }>>();
  const [entryRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, category_id FROM app_handover_entry WHERE handover_id = ? ORDER BY sort_order, id`,
    [handoverId],
  );
  if (entryRows.length === 0) return byCategory;
  const entryMeta = new Map<number, { categoryId: number; values: Record<string, string>; lines: KeptMaterialLine[] }>();
  const ids: number[] = [];
  for (const row of entryRows) {
    const id = asNumber(row.id);
    ids.push(id);
    entryMeta.set(id, { categoryId: asNumber(row.category_id), values: {}, lines: [] });
  }
  const marks = ids.map(() => "?").join(",");
  const [valueRows] = await conn.query<RowDataPacket[]>(
    `SELECT entry_id, field_id, value FROM app_handover_value WHERE entry_id IN (${marks})`,
    ids,
  );
  for (const row of valueRows) {
    const entry = entryMeta.get(asNumber(row.entry_id));
    if (!entry || row.value == null) continue;
    entry.values[String(asNumber(row.field_id))] = String(row.value);
  }
  const [lineRows] = await conn.query<RowDataPacket[]>(
    `SELECT em.entry_id, em.field_id, em.material_id, em.name, em.quantity
     FROM app_handover_entry_material em
     JOIN app_handover_material m ON m.id = em.material_id AND m.deleted_at IS NOT NULL
     WHERE em.entry_id IN (${marks})`,
    ids,
  );
  for (const row of lineRows) {
    const entry = entryMeta.get(asNumber(row.entry_id));
    if (!entry || row.material_id == null) continue;
    const quantity = asNumber(row.quantity);
    if (quantity < 1) continue;
    entry.lines.push({
      fieldId: asNumber(row.field_id),
      materialId: asNumber(row.material_id),
      name: String(row.name ?? ""),
      quantity,
    });
  }
  for (const row of entryRows) {
    const entry = entryMeta.get(asNumber(row.id));
    if (!entry || entry.lines.length === 0) continue;
    const list = byCategory.get(entry.categoryId) ?? [];
    list.push({ key: materialEntryKey(fieldsByCategory.get(entry.categoryId) ?? [], entry.values), lines: entry.lines });
    byCategory.set(entry.categoryId, list);
  }
  return byCategory;
}

export async function saveHandover(
  date: string,
  body: unknown,
  deletable = false,
  allowCustomRequestedDate = false,
  allowNoticeColor = false,
): Promise<{
  materials: HandoverMaterial[];
  suspendedNotes: HandoverSuspendedNote[];
  suspendedHistory: HandoverSuspendedNote[];
  notices: HandoverNotice[];
  lockedTaskIds: number[];
  releasedTaskIds: number[];
  lockedReasons: Record<number, string>;
}> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  const payload = assertRecord(body, "Documento");
  const categories = payload.categories;
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new HandoverError(400, "Nessuna sezione da salvare");
  }

  const saved = await withTx(async (conn) => {
    await ensureEntryCustomerColumn(conn);
    const handoverId = await ensureHandover(conn, date);
    const fieldsByCategory = await readFieldMap(conn, handoverId);
    const keptDeletedLines = await snapshotDeletedMaterialLines(conn, handoverId, fieldsByCategory);
    await conn.query(`DELETE FROM app_handover_entry WHERE handover_id = ?`, [handoverId]);

    for (const rawCategory of categories) {
      const category = assertRecord(rawCategory, "Sezione");
      const categoryId = parseId(category.id, "Sezione");
      const fields = fieldsByCategory.get(categoryId);
      if (!fields) throw new HandoverError(400, "Sezione sconosciuta");
      if (!Array.isArray(category.entries)) throw new HandoverError(400, "Voci non valide");
      if (category.entries.length > MAX_ENTRIES) throw new HandoverError(400, "Troppe voci in una sezione");

      const fieldById = new Map(fields.map((field) => [field.id, field]));

      for (let index = 0; index < category.entries.length; index += 1) {
        const rawEntry = assertRecord(category.entries[index], "Voce");
        const rawValues = rawEntry.values == null ? {} : assertRecord(rawEntry.values, "Valori");
        const values: Record<string, string> = {};
        for (const [key, raw] of Object.entries(rawValues)) {
          const field = fieldById.get(Number(key));
          if (!field) continue;
          const normalized = normalizeValue(field, raw);
          if (normalized) values[String(field.id)] = normalized;
        }
        for (const field of fields) {
          if (!fieldIsVisible(field, values, fields)) delete values[String(field.id)];
        }

        const customerName = String(rawEntry.customerName ?? "").trim().slice(0, 255);
        const [inserted] = await conn.query<ResultSetHeader>(
          `INSERT INTO app_handover_entry (handover_id, category_id, sort_order, customer_name) VALUES (?, ?, ?, ?)`,
          [handoverId, categoryId, index * 10, customerName],
        );
        const entryId = asNumber(inserted.insertId);
        for (const [fieldId, value] of Object.entries(values)) {
          await conn.query(`INSERT INTO app_handover_value (entry_id, field_id, value) VALUES (?, ?, ?)`, [
            entryId,
            Number(fieldId),
            value,
          ]);
        }

        const rawMaterials = Array.isArray(rawEntry.materials) ? rawEntry.materials : [];
        if (rawMaterials.length > MAX_MATERIALS) throw new HandoverError(400, "Troppi materiali");
        const seen = new Set<string>();
        for (const rawLine of rawMaterials) {
          const line = assertRecord(rawLine, "Materiale");
          const field = fieldById.get(parseId(line.fieldId, "Materiale"));
          if (!field || field.kind !== "materials" || !fieldIsVisible(field, values, fields)) continue;
          const quantity = parseQuantity(line.quantity);
          const rawPackageId = line.packageId;
          const packageId = rawPackageId == null || rawPackageId === "" ? null : parseId(rawPackageId, "Pacchetto");
          if (packageId != null) {
            const pack = await resolvePackage(conn, packageId);
            const dedupe = `${field.id}:p:${pack.id}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            await conn.query(
              `INSERT INTO app_handover_entry_material (entry_id, field_id, material_id, package_id, name, quantity, material_key)
               VALUES (?, ?, NULL, ?, ?, ?, 'x')`,
              [entryId, field.id, pack.id, pack.name, quantity],
            );
            continue;
          }
          const material = await resolveMaterial(
            conn,
            line.materialId == null || line.materialId === "" ? null : parseId(line.materialId, "Materiale"),
            String(line.name ?? ""),
            deletable,
          );
          const dedupe = `${field.id}:m:${material.id}`;
          if (seen.has(dedupe)) continue;
          seen.add(dedupe);
          await conn.query(
            `INSERT INTO app_handover_entry_material (entry_id, field_id, material_id, name, quantity, material_key)
             VALUES (?, ?, ?, ?, ?, 'x')`,
            [entryId, field.id, material.id, material.name, quantity],
          );
        }

        const keptQueue = keptDeletedLines.get(categoryId);
        if (keptQueue) {
          const matchIndex = keptQueue.findIndex((item) => item.key === materialEntryKey(fields, values));
          if (matchIndex >= 0) {
            const [match] = keptQueue.splice(matchIndex, 1);
            for (const line of match.lines) {
              const field = fieldById.get(line.fieldId);
              if (!field || field.kind !== "materials" || !fieldIsVisible(field, values, fields)) continue;
              const dedupe = `${field.id}:m:${line.materialId}`;
              if (seen.has(dedupe)) continue;
              seen.add(dedupe);
              await conn.query(
                `INSERT INTO app_handover_entry_material (entry_id, field_id, material_id, name, quantity, material_key)
                 VALUES (?, ?, ?, ?, ?, 'x')`,
                [entryId, field.id, line.materialId, line.name, line.quantity],
              );
            }
          }
        }
      }
    }

    const suspended = await saveSuspendedNotes(conn, payload.suspendedNotes, payload.suspendedHistory, allowCustomRequestedDate);
    const notices = await saveNotices(conn, payload.notices, allowNoticeColor);
    await conn.query(`UPDATE app_handover SET updated_at = NOW() WHERE id = ?`, [handoverId]);
    return { materials: await listMaterials(conn), ...suspended, notices };
  });
  const locks = await syncCancelledContainerLocks(date);
  return { ...saved, ...locks };
}

async function uniqueDayName(conn: mysql.Connection, handoverId: number, wanted: string): Promise<string> {
  const base = wanted.trim() || "Nuova categoria";
  if (base.length > 255) throw new HandoverError(400, "Nome troppo lungo");
  const [rows] = await conn.query<RowDataPacket[]>(`SELECT name FROM app_handover_category WHERE handover_id = ?`, [handoverId]);
  const taken = new Set(rows.map((row) => String(row.name ?? "").toLocaleLowerCase("it")));
  if (!taken.has(base.toLocaleLowerCase("it"))) return base;
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base} ${index}`;
    if (!taken.has(candidate.toLocaleLowerCase("it"))) return candidate;
  }
  throw new HandoverError(400, "Nome già usato");
}

async function readOneCategory(conn: mysql.Connection, handoverId: number, categoryId: number): Promise<HandoverCategory> {
  const categories = await loadCategories(conn, handoverId);
  const category = categories.find((item) => item.id === categoryId);
  if (!category) throw new HandoverError(404, "Categoria non trovata");
  return category;
}

export async function createDayCategory(date: string, name: unknown): Promise<HandoverCategory> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  return withTx(async (conn) => {
    const handoverId = await ensureHandover(conn, date);
    const settings = await readSettings(conn);
    const [countRows] = await conn.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM app_handover_category WHERE handover_id = ?`,
      [handoverId],
    );
    if (asNumber(countRows[0]?.n) >= settings.maxExtraCategories) {
      throw new HandoverError(400, `Puoi aggiungere al massimo ${settings.maxExtraCategories} categorie`);
    }
    const label = await uniqueDayName(conn, handoverId, typeof name === "string" ? name : "");
    const [maxRow] = await conn.query<RowDataPacket[]>(
      `SELECT COALESCE(MAX(sort_order), 0) AS n FROM app_handover_category WHERE handover_id IS NULL OR handover_id = ?`,
      [handoverId],
    );
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO app_handover_category (handover_id, name, sort_order, active, scope_key) VALUES (?, ?, ?, 1, 'g')`,
      [handoverId, label, asNumber(maxRow[0]?.n) + 10],
    );
    const categoryId = asNumber(inserted.insertId);
    for (const field of DAY_FIELDS) {
      await conn.query(
        `INSERT INTO app_handover_field (category_id, label, kind, sort_order) VALUES (?, ?, ?, ?)`,
        [categoryId, field.label, field.kind, field.sortOrder],
      );
    }
    return readOneCategory(conn, handoverId, categoryId);
  });
}

export async function renameDayCategory(date: string, categoryId: number, name: unknown): Promise<{ id: number; name: string }> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  if (!Number.isInteger(categoryId) || categoryId <= 0) throw new HandoverError(400, "Categoria non valida");
  const label = typeof name === "string" ? name.trim() : "";
  if (!label) throw new HandoverError(400, "Scrivi un nome");
  if (label.length > 255) throw new HandoverError(400, "Nome troppo lungo");
  return withTx(async (conn) => {
    const handoverId = await ensureHandover(conn, date);
    try {
      const [result] = await conn.query<ResultSetHeader>(
        `UPDATE app_handover_category SET name = ? WHERE id = ? AND handover_id = ?`,
        [label, categoryId, handoverId],
      );
      if (result.affectedRows === 0) {
        const [rows] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM app_handover_category WHERE id = ? AND handover_id = ? AND name = ?`,
          [categoryId, handoverId, label],
        );
        if (!rows[0]) throw new HandoverError(404, "Categoria non trovata");
      }
    } catch (error) {
      if (error instanceof HandoverError) throw error;
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") throw new HandoverError(409, "Esiste già una categoria con questo nome");
      throw error;
    }
    return { id: categoryId, name: label };
  });
}

export async function deleteDayCategory(date: string, categoryId: number): Promise<void> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  if (!Number.isInteger(categoryId) || categoryId <= 0) throw new HandoverError(400, "Categoria non valida");
  await withTx(async (conn) => {
    const handoverId = await ensureHandover(conn, date);
    const [result] = await conn.query<ResultSetHeader>(
      `DELETE FROM app_handover_category WHERE id = ? AND handover_id = ?`,
      [categoryId, handoverId],
    );
    if (result.affectedRows === 0) throw new HandoverError(404, "Categoria non trovata");
  });
}

/** Non cancella la riga: segna deleted_at così non compare più in elenco. */
export async function retireHandoverMaterial(materialId: number): Promise<void> {
  if (!Number.isInteger(materialId) || materialId <= 0) throw new HandoverError(400, "Materiale non valido");
  await withTx(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, deleted_at, deletable FROM app_handover_material WHERE id = ?`,
      [materialId],
    );
    if (!rows[0]) throw new HandoverError(404, "Materiale non trovato");
    if (Number(rows[0].deletable) !== 1) throw new HandoverError(403, "Questo materiale non si può eliminare dalla maschera");
    if (rows[0].deleted_at != null) return;
    await conn.query(`UPDATE app_handover_material SET deleted_at = NOW() WHERE id = ?`, [materialId]);
  });
}

function readPackageDraft(name: unknown, rawItems: unknown): { label: string; items: { materialId: number; quantity: number }[] } {
  const label = typeof name === "string" ? name.trim() : "";
  if (!label) throw new HandoverError(400, "Scrivi il nome del pacchetto");
  if (label.length > 255) throw new HandoverError(400, "Nome troppo lungo");
  if (!Array.isArray(rawItems)) throw new HandoverError(400, "Materiali non validi");
  if (rawItems.length > MAX_MATERIALS) throw new HandoverError(400, "Troppi materiali");
  const items: { materialId: number; quantity: number }[] = [];
  const seen = new Set<number>();
  for (const raw of rawItems) {
    const line = assertRecord(raw, "Materiale");
    const materialId = parseId(line.materialId, "Materiale");
    if (seen.has(materialId)) continue;
    seen.add(materialId);
    items.push({ materialId, quantity: parseQuantity(line.quantity) });
  }
  return { label, items };
}

async function materialNames(conn: mysql.Connection, items: { materialId: number }[]): Promise<Map<number, string>> {
  if (items.length === 0) return new Map();
  const [materials] = await conn.query<RowDataPacket[]>(
    `SELECT id, name FROM app_handover_material WHERE deleted_at IS NULL AND id IN (${items.map(() => "?").join(",")})`,
    items.map((item) => item.materialId),
  );
  if (materials.length !== items.length) throw new HandoverError(400, "Materiale non trovato");
  return new Map(materials.map((row) => [asNumber(row.id), String(row.name ?? "")]));
}

async function replacePackageItems(
  conn: mysql.Connection,
  packageId: number,
  items: { materialId: number; quantity: number }[],
): Promise<void> {
  await conn.query(`DELETE FROM app_handover_material_package_item WHERE package_id = ?`, [packageId]);
  for (const item of items) {
    await conn.query(
      `INSERT INTO app_handover_material_package_item (package_id, material_id, quantity) VALUES (?, ?, ?)`,
      [packageId, item.materialId, item.quantity],
    );
  }
}

export async function createHandoverPackage(name: unknown, rawItems: unknown, deletable = false): Promise<HandoverPackage> {
  const { label, items } = readPackageDraft(name, rawItems);

  return withTx(async (conn) => {
    const names = await materialNames(conn, items);

    const [existing] = await conn.query<RowDataPacket[]>(
      `SELECT id, deleted_at, deletable FROM app_handover_material_package WHERE name = ? LIMIT 1`,
      [label],
    );
    let packageId: number;
    let canDelete = deletable;
    if (existing[0]) {
      if (existing[0].deleted_at == null) throw new HandoverError(409, "Esiste già un pacchetto con questo nome");
      packageId = asNumber(existing[0].id);
      canDelete = Number(existing[0].deletable) === 1;
      await conn.query(`UPDATE app_handover_material_package SET active = 1, deleted_at = NULL, name = ? WHERE id = ?`, [label, packageId]);
    } else {
      const [maxRow] = await conn.query<RowDataPacket[]>(
        `SELECT COALESCE(MAX(sort_order), 0) AS n FROM app_handover_material_package`,
      );
      const [inserted] = await conn.query<ResultSetHeader>(
        `INSERT INTO app_handover_material_package (name, sort_order, active, created_at, deletable) VALUES (?, ?, 1, NOW(), ?)`,
        [label, asNumber(maxRow[0]?.n) + 10, deletable ? 1 : 0],
      );
      packageId = asNumber(inserted.insertId);
    }

    await replacePackageItems(conn, packageId, items);

    return {
      id: packageId,
      name: label,
      deletable: canDelete,
      items: items.map((item) => ({
        materialId: item.materialId,
        name: names.get(item.materialId) ?? "",
        quantity: item.quantity,
      })),
    };
  });
}

export async function updateHandoverPackage(packageId: number, name: unknown, rawItems: unknown): Promise<HandoverPackage> {
  if (!Number.isInteger(packageId) || packageId <= 0) throw new HandoverError(400, "Pacchetto non valido");
  const { label, items } = readPackageDraft(name, rawItems);
  return withTx(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, deleted_at, deletable FROM app_handover_material_package WHERE id = ?`,
      [packageId],
    );
    if (!rows[0] || rows[0].deleted_at != null) throw new HandoverError(404, "Pacchetto non trovato");
    const names = await materialNames(conn, items);
    try {
      await conn.query(`UPDATE app_handover_material_package SET name = ? WHERE id = ?`, [label, packageId]);
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") throw new HandoverError(409, "Esiste già un pacchetto con questo nome");
      throw error;
    }
    await replacePackageItems(conn, packageId, items);
    return {
      id: packageId,
      name: label,
      deletable: Number(rows[0].deletable) === 1,
      items: items.map((item) => ({
        materialId: item.materialId,
        name: names.get(item.materialId) ?? "",
        quantity: item.quantity,
      })),
    };
  });
}

export async function retireHandoverPackage(packageId: number): Promise<void> {
  if (!Number.isInteger(packageId) || packageId <= 0) throw new HandoverError(400, "Pacchetto non valido");
  await withTx(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, deleted_at, deletable FROM app_handover_material_package WHERE id = ?`,
      [packageId],
    );
    if (!rows[0]) throw new HandoverError(404, "Pacchetto non trovato");
    if (Number(rows[0].deletable) !== 1) throw new HandoverError(403, "Questo pacchetto non si può eliminare dalla maschera");
    if (rows[0].deleted_at != null) return;
    await conn.query(`UPDATE app_handover_material_package SET deleted_at = NOW() WHERE id = ?`, [packageId]);
  });
}

export async function clearHandover(date: string): Promise<HandoverDocument> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  await withTx(async (conn) => {
    const handoverId = await ensureHandover(conn, date);
    await conn.query(`DELETE FROM app_handover_entry WHERE handover_id = ?`, [handoverId]);
    await conn.query(`DELETE FROM app_handover_category WHERE handover_id = ?`, [handoverId]);
    await conn.query(`UPDATE app_handover SET updated_at = NOW() WHERE id = ?`, [handoverId]);
  });
  return loadHandover(date);
}
