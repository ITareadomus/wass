import { readFileSync } from "fs";
import { resolve } from "path";
import * as mysql from "mysql2/promise";
import { databaseConfig } from "../config/database";

async function columnExists(conn: mysql.Connection, column: string): Promise<boolean> {
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'app_handover_notice'
       AND COLUMN_NAME = ?`,
    [column],
  );
  return rows.length > 0;
}

async function main() {
  const conn = await mysql.createConnection({
    host: databaseConfig.mysql.host,
    port: databaseConfig.mysql.port,
    user: databaseConfig.mysql.user,
    password: databaseConfig.mysql.password,
    database: databaseConfig.mysql.database,
    multipleStatements: true,
  });
  try {
    const sql = readFileSync(resolve(process.cwd(), "scripts/add-handover-notices.sql"), "utf8")
      .replace(/ALTER TABLE app_handover_notice[\s\S]*?;/, "");
    await conn.query(sql);
    if (!(await columnExists(conn, "color"))) {
      await conn.query(
        `ALTER TABLE app_handover_notice
         ADD COLUMN color VARCHAR(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'giallo' AFTER body`,
      );
    }
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT id, title, color, sort_order FROM app_handover_notice ORDER BY sort_order, id`,
    );
    console.log(rows.map((row) => `${row.id}:${row.title}:${row.color}`).join(", ") || "nessun avviso");
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
