import type { RowDataPacket } from "mysql2";
import * as mysql from "mysql2/promise";
import { databaseConfig } from "../../config/database";
import { query } from "../../shared/pg-db";

/**
 * Ultimo intervento completato prima della giornata, per tutti i codici ADAM housekeeping del giorno.
 * Stesse regole di GET /api/structure-last-intervention, che lavora su un task alla volta.
 */
export async function listDayLastInterventions(workDate: string): Promise<Record<string, string>> {
  const day = await query(
    `SELECT DISTINCT btrim(CAST(logistic_code AS TEXT)) AS code FROM (
       SELECT logistic_code FROM daily_containers
       WHERE work_date = $1 AND (scope = 'housekeeping' OR scope IS NULL)
       UNION
       SELECT logistic_code FROM daily_assignments_current
       WHERE work_date = $1 AND (scope = 'housekeeping' OR scope IS NULL)
     ) src
     WHERE logistic_code IS NOT NULL`,
    [workDate],
  );
  const codes = day.rows.map((row: { code: string }) => String(row.code ?? "")).filter(Boolean);
  if (codes.length === 0) return {};

  const connection = await mysql.createConnection({
    host: databaseConfig.mysql.host,
    port: databaseConfig.mysql.port,
    user: databaseConfig.mysql.user,
    password: databaseConfig.mysql.password,
    database: databaseConfig.mysql.database,
    connectTimeout: 20000,
  });
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT s.logistic_code AS code, DATE_FORMAT(MAX(h.checkout), '%Y-%m-%d') AS last_intervention
       FROM app_structures s
       INNER JOIN app_housekeeping h ON h.structure_id = s.id
       WHERE s.logistic_code IN (?)
         AND h.cleaned = 1
         AND h.checkout IS NOT NULL
         AND h.checkout < ?
         AND h.deleted_at IS NULL
         AND h.deleted_at_client IS NULL
       GROUP BY s.logistic_code`,
      [codes, workDate],
    );
    const result: Record<string, string> = {};
    for (const row of rows) {
      const code = String(row.code ?? "").trim();
      const last = String(row.last_intervention ?? "").trim();
      if (code && last) result[code] = last;
    }
    return result;
  } finally {
    await connection.end();
  }
}
