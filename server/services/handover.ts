import type { ResultSetHeader, RowDataPacket } from "mysql2";
import * as mysql from "mysql2/promise";
import { databaseConfig } from "../../config/database";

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
  name: string;
  quantity: number;
};

export type HandoverEntry = {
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

export type HandoverMaterial = { id: number; name: string };

export type HandoverDocument = {
  date: string;
  title: string;
  maxExtraCategories: number;
  materials: HandoverMaterial[];
  categories: HandoverCategory[];
};

type FieldRow = {
  id: number;
  categoryId: number;
  label: string;
  kind: HandoverFieldKind;
  required: boolean;
  visibleWhenOptionId: number | null;
  optionIds: Set<number>;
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
    `SELECT id, name FROM app_handover_material WHERE active = 1 ORDER BY sort_order, id`,
  );
  return rows.map((row) => ({ id: asNumber(row.id), name: String(row.name ?? "") }));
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

  const [entryRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, category_id FROM app_handover_entry WHERE handover_id = ? ORDER BY sort_order, id`,
    [handoverId],
  );
  const entriesByCategory = new Map<number, { id: number; values: Record<string, string>; materials: HandoverMaterialLine[] }[]>();
  const entryIds: number[] = [];
  for (const row of entryRows) {
    const entry = { id: asNumber(row.id), values: {}, materials: [] as HandoverMaterialLine[] };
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
      `SELECT entry_id, field_id, material_id, name, quantity
       FROM app_handover_entry_material
       WHERE entry_id IN (${marks})`,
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
        name: String(row.name ?? ""),
        quantity: asNumber(row.quantity),
      });
    }
  }

  return categories.map((category) => ({
    ...category,
    fields: fieldsByCategory.get(category.id) ?? [],
    entries: (entriesByCategory.get(category.id) ?? []).map(({ values, materials }) => ({ values, materials })),
  }));
}

export async function loadHandover(date: string): Promise<HandoverDocument> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  return withConn(async (conn) => {
    const handoverId = await ensureHandover(conn, date);
    const settings = await readSettings(conn);
    return {
      date,
      title: "Note Operative",
      maxExtraCategories: settings.maxExtraCategories,
      materials: await listMaterials(conn),
      categories: await loadCategories(conn, handoverId),
    };
  });
}

/** Lettura senza creare la riga del giorno. Serve alle card dei task. */
export async function peekHandover(date: string): Promise<HandoverDocument> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  return withConn(async (conn) => {
    const settings = await readSettings(conn);
    const [existing] = await conn.query<RowDataPacket[]>(`SELECT id FROM app_handover WHERE work_date = ?`, [date]);
    if (!existing[0]) {
      return {
        date,
        title: "Note Operative",
        maxExtraCategories: settings.maxExtraCategories,
        materials: [],
        categories: await loadCategories(conn, -1),
      };
    }
    return {
      date,
      title: "Note Operative",
      maxExtraCategories: settings.maxExtraCategories,
      materials: await listMaterials(conn),
      categories: await loadCategories(conn, asNumber(existing[0].id)),
    };
  });
}

export async function appendHandoverTask(
  date: string,
  categoryId: number,
  input: { code: string; street?: string | null; optionId?: number | null },
): Promise<{ ok: true }> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  const code = input.code.trim();
  if (!code) throw new HandoverError(400, "Manca il codice ADAM");
  return withTx(async (conn) => {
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
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO app_handover_entry (handover_id, category_id, sort_order) VALUES (?, ?, ?)`,
      [handoverId, categoryId, asNumber(maxRow[0]?.n) + 10],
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
    return { ok: true };
  });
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

function fieldIsVisible(field: FieldRow, values: Record<string, string>, optionOwner: Map<number, number>): boolean {
  if (field.visibleWhenOptionId == null) return true;
  const ownerFieldId = optionOwner.get(field.visibleWhenOptionId);
  if (ownerFieldId == null) return true;
  return values[String(ownerFieldId)] === String(field.visibleWhenOptionId);
}

async function resolveMaterial(
  conn: mysql.Connection,
  materialId: number | null,
  name: string,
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
      if (Number(rows[0].active ?? 1) === 0) {
        await conn.query(`UPDATE app_handover_material SET active = 1 WHERE id = ?`, [materialId]);
      }
      return { id: asNumber(rows[0].id), name: String(rows[0].name ?? trimmed) };
    }
  }
  const [byName] = await conn.query<RowDataPacket[]>(
    `SELECT id, name, active FROM app_handover_material WHERE name = ? LIMIT 1`,
    [trimmed],
  );
  if (byName[0]) {
    if (Number(byName[0].active) === 0) {
      await conn.query(`UPDATE app_handover_material SET active = 1 WHERE id = ?`, [byName[0].id]);
    }
    return { id: asNumber(byName[0].id), name: String(byName[0].name ?? trimmed) };
  }
  const [maxRow] = await conn.query<RowDataPacket[]>(`SELECT COALESCE(MAX(sort_order), 0) AS n FROM app_handover_material`);
  try {
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO app_handover_material (name, sort_order, active) VALUES (?, ?, 1)`,
      [trimmed, asNumber(maxRow[0]?.n) + 10],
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
  }));
  if (fields.length > 0) {
    const [optionRows] = await conn.query<RowDataPacket[]>(
      `SELECT id, field_id FROM app_handover_option WHERE field_id IN (${fields.map(() => "?").join(",")})`,
      fields.map((field) => field.id),
    );
    const byField = new Map(fields.map((field) => [field.id, field]));
    for (const row of optionRows) byField.get(asNumber(row.field_id))?.optionIds.add(asNumber(row.id));
  }
  for (const field of fields) {
    byCategory.get(field.categoryId)?.push(field);
  }
  return byCategory;
}

export async function saveHandover(date: string, body: unknown): Promise<{ materials: HandoverMaterial[] }> {
  if (!isWorkDate(date)) throw new HandoverError(400, "Data non valida");
  const payload = assertRecord(body, "Documento");
  const categories = payload.categories;
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new HandoverError(400, "Nessuna sezione da salvare");
  }

  return withTx(async (conn) => {
    const handoverId = await ensureHandover(conn, date);
    const fieldsByCategory = await readFieldMap(conn, handoverId);
    await conn.query(`DELETE FROM app_handover_entry WHERE handover_id = ?`, [handoverId]);

    for (const rawCategory of categories) {
      const category = assertRecord(rawCategory, "Sezione");
      const categoryId = parseId(category.id, "Sezione");
      const fields = fieldsByCategory.get(categoryId);
      if (!fields) throw new HandoverError(400, "Sezione sconosciuta");
      if (!Array.isArray(category.entries)) throw new HandoverError(400, "Voci non valide");
      if (category.entries.length > MAX_ENTRIES) throw new HandoverError(400, "Troppe voci in una sezione");

      const fieldById = new Map(fields.map((field) => [field.id, field]));
      const optionOwner = new Map<number, number>();
      for (const field of fields) {
        for (const optionId of field.optionIds) optionOwner.set(optionId, field.id);
      }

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
          if (!fieldIsVisible(field, values, optionOwner)) delete values[String(field.id)];
        }

        const [inserted] = await conn.query<ResultSetHeader>(
          `INSERT INTO app_handover_entry (handover_id, category_id, sort_order) VALUES (?, ?, ?)`,
          [handoverId, categoryId, index * 10],
        );
        const entryId = asNumber(inserted.insertId);
        for (const [fieldId, value] of Object.entries(values)) {
          await conn.query(`INSERT INTO app_handover_value (entry_id, field_id, value) VALUES (?, ?, ?)`, [
            entryId,
            Number(fieldId),
            value,
          ]);
        }

        if (!Array.isArray(rawEntry.materials)) continue;
        if (rawEntry.materials.length > MAX_MATERIALS) throw new HandoverError(400, "Troppi materiali");
        const seen = new Set<string>();
        for (const rawLine of rawEntry.materials) {
          const line = assertRecord(rawLine, "Materiale");
          const field = fieldById.get(parseId(line.fieldId, "Materiale"));
          if (!field || field.kind !== "materials" || !fieldIsVisible(field, values, optionOwner)) continue;
          const quantity = parseQuantity(line.quantity);
          const material = await resolveMaterial(
            conn,
            line.materialId == null || line.materialId === "" ? null : parseId(line.materialId, "Materiale"),
            String(line.name ?? ""),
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
      }
    }

    await conn.query(`UPDATE app_handover SET updated_at = NOW() WHERE id = ?`, [handoverId]);
    return { materials: await listMaterials(conn) };
  });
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
