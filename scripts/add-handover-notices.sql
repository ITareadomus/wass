-- Avvisi delle note: indipendenti dalla data del foglio e dalle note sospese.
-- Si possono avere più avvisi. Il primo è PREMIUM.

CREATE TABLE IF NOT EXISTS app_handover_notice (
  id INT NOT NULL AUTO_INCREMENT,
  title VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  body TEXT COLLATE utf8mb4_unicode_ci NOT NULL,
  color VARCHAR(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'giallo',
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY handover_notice_sort_idx (sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO app_handover_notice (title, body, sort_order)
SELECT
  'PREMIUM',
  'PREMIUM – CONTROLLO DOTAZIONI OBBLIGATORIO

* Dispenser: verificare presenza e livello dei refill.
* Profumatore: verificare presenza e livello dei refill.
* Set cortesia: verificare che sia completo, compresi i biscotti.
* Dotazioni: controllare che tutto sia presente, pulito e in ordine.
* Foto: inviare una foto di conferma a fine pulizia.
* Mancanze: se manca una qualsiasi dotazione o un prodotto, segnalarlo immediatamente in chat per organizzare il ripristino.

NOTA DA INSERIRE NEI TASK DEI PREMIUM : PREMIUM: controllare dispenser e refill, profumatore, set cortesia e biscotti. Verificare tutte le dotazioni e inviare foto a fine pulizia. Segnalare immediatamente in chat eventuali mancanze.',
  10
WHERE NOT EXISTS (
  SELECT 1 FROM app_handover_notice WHERE title = 'PREMIUM'
);

ALTER TABLE app_handover_notice
  ADD COLUMN color VARCHAR(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'giallo' AFTER body;
