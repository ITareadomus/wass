import * as mysql from "mysql2/promise";
import { databaseConfig } from "../config/database";

async function columnExists(conn: mysql.Connection, column: string): Promise<boolean> {
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'app_handover_suspended_note'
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
  });
  try {
    const [tables] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT TABLE_NAME
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_handover_suspended_note'`,
    );
    if (tables.length === 0) {
      await conn.query(`
        CREATE TABLE app_handover_suspended_note (
          id INT NOT NULL AUTO_INCREMENT,
          title VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
          notes TEXT COLLATE utf8mb4_unicode_ci,
          customer_name VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
          adam_code VARCHAR(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
          address_client VARCHAR(512) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
          priority ENUM('base', 'importante', 'urgente') NOT NULL DEFAULT 'base',
          pinned TINYINT(1) NOT NULL DEFAULT 0,
          requested_date DATE NOT NULL,
          completed_date DATE DEFAULT NULL,
          done TINYINT(1) NOT NULL DEFAULT 0,
          sort_order INT NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY suspended_note_open_idx (done, pinned, priority, requested_date),
          KEY suspended_note_completed_idx (done, completed_date, id),
          CONSTRAINT suspended_note_done_chk CHECK (done IN (0, 1)),
          CONSTRAINT suspended_note_pinned_chk CHECK (pinned IN (0, 1)),
          CONSTRAINT suspended_note_completed_chk CHECK (
            (done = 0 AND completed_date IS NULL)
            OR (done = 1 AND completed_date IS NOT NULL)
          ),
          CONSTRAINT suspended_note_dates_chk CHECK (
            completed_date IS NULL OR completed_date >= requested_date
          )
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      console.log("created app_handover_suspended_note");
      return;
    }

    if (!(await columnExists(conn, "title"))) {
      await conn.query(`ALTER TABLE app_handover_suspended_note ADD COLUMN title VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' AFTER id`);
    }
    if (!(await columnExists(conn, "customer_name"))) {
      await conn.query(`ALTER TABLE app_handover_suspended_note ADD COLUMN customer_name VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' AFTER notes`);
    }
    if (!(await columnExists(conn, "priority"))) {
      await conn.query(`ALTER TABLE app_handover_suspended_note ADD COLUMN priority ENUM('base', 'importante', 'urgente') NOT NULL DEFAULT 'base' AFTER address_client`);
    }
    if (!(await columnExists(conn, "pinned"))) {
      await conn.query(`ALTER TABLE app_handover_suspended_note ADD COLUMN pinned TINYINT(1) NOT NULL DEFAULT 0 AFTER priority`);
    }

    await conn.query(`
      UPDATE app_handover_suspended_note
      SET title = UPPER(TRIM(notes))
      WHERE title = '' AND notes IS NOT NULL AND TRIM(notes) <> '' AND CHAR_LENGTH(TRIM(notes)) <= 80
    `);
    await conn.query(`
      UPDATE app_handover_suspended_note
      SET title = 'NOTA SOSPESA'
      WHERE title = ''
    `);

    const [cols] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_handover_suspended_note'
       ORDER BY ORDINAL_POSITION`,
    );
    console.log(cols.map((row) => row.COLUMN_NAME).join(", "));
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
