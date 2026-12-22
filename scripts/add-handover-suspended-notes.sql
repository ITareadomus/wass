-- Note Sospese: indipendenti dalla data del foglio.
-- Aperte finché non si preme Fatto; le completate restano nello storico.

CREATE TABLE IF NOT EXISTS app_handover_suspended_note (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
