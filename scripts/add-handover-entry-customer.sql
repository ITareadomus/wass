-- Cliente sulle voci delle Note Operative, come nelle Note Sospese.

ALTER TABLE app_handover_entry
  ADD COLUMN customer_name VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '';

UPDATE app_handover_entry e
INNER JOIN app_handover_value v ON v.entry_id = e.id
INNER JOIN app_handover_field f ON f.id = v.field_id AND f.kind = 'adam_code'
INNER JOIN app_structures s ON s.logistic_code = v.value
LEFT JOIN app_customers c ON c.id = s.customer_id
SET e.customer_name = TRIM(c.name)
WHERE e.customer_name = ''
  AND c.name IS NOT NULL
  AND TRIM(c.name) <> '';
