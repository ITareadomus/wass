import { query } from "../../shared/pg-db";

const PREASSIGNED_REASONS = ["preassigned_enable_wass", "preassigned_enable_wass_readonly"];
const UNMANAGED_REASONS = ["preassigned_enable_wass_readonly"];

/**
 * I preassegnati non gestiti da WASS restano sul cleaner della giornata
 * housekeeping. Non rientrano nei contenitori della prova.
 */
export async function pinAlgTestProtectedTasks(workDate: string): Promise<number> {
  const columns = await query(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'alg_test_assignments'
        AND column_name <> 'id'
      ORDER BY ordinal_position
    `,
  );
  const names = columns.rows
    .map((row) => String(row.column_name || ""))
    .filter((name) => /^[a-z_][a-z0-9_]*$/i.test(name));
  if (!names.includes("task_id") || !names.includes("work_date") || !names.includes("scope")) return 0;

  const insertList = names.map((name) => `"${name}"`).join(", ");
  const selectList = names
    .map((name) => (name === "scope" ? `'alg-test'` : `a."${name}"`))
    .join(", ");
  const inserted = await query(
    `
      INSERT INTO alg_test_assignments (${insertList})
      SELECT ${selectList}
      FROM daily_assignments_current a
      WHERE a.work_date = $1::date
        AND (a.scope = 'housekeeping' OR a.scope IS NULL)
        AND COALESCE(a.reasons, ARRAY[]::text[]) && $2::text[]
        AND NOT EXISTS (
          SELECT 1
          FROM alg_test_assignments t
          WHERE t.work_date = a.work_date
            AND t.task_id = a.task_id
        )
    `,
    [workDate, UNMANAGED_REASONS],
  );

  await query(
    `
      DELETE FROM alg_test_containers c
      WHERE c.work_date = $1::date
        AND EXISTS (
          SELECT 1
          FROM alg_test_assignments a
          WHERE a.work_date = c.work_date
            AND a.task_id = c.task_id
            AND COALESCE(a.reasons, ARRAY[]::text[]) && $2::text[]
        )
    `,
    [workDate, UNMANAGED_REASONS],
  );

  return inserted.rowCount ?? 0;
}

/**
 * Contenitori della prova algoritmo: copia su PostgreSQL dei task della giornata
 * housekeeping, anche di un giorno passato. Il cleaner dell'assegnazione non viene copiato.
 */
export async function refillAlgTestContainersFromDb(
  workDate: string,
  options?: { copyCleaners?: boolean },
): Promise<{ taskCount: number }> {
  await query(
    `DELETE FROM alg_test_assignments WHERE work_date = $1::date`,
    [workDate],
  );
  await query(
    `DELETE FROM alg_test_containers WHERE work_date = $1::date`,
    [workDate],
  );

  const inserted = await query(
    `
    INSERT INTO alg_test_containers (
      scope, work_date, priority,
      task_id, logistic_code, client_id, premium, address, lat, lng,
      cleaning_time, checkin_date, checkout_date, checkin_time, checkout_time,
      pax_in, pax_out, small_equipment, operation_id, confirmed_operation,
      straordinaria, type_apt, alias, customer_name, customer_note, customer_note_history,
      reasons, customer_reference, locked, locked_reason
    )
    SELECT
      'alg-test',
      src.work_date,
      CASE
        WHEN src.priority IN ('early_out', 'early-out', 'eo') THEN 'early_out'
        WHEN src.priority IN ('high_priority', 'high', 'hp') THEN 'high_priority'
        ELSE 'low_priority'
      END,
      src.task_id,
      src.logistic_code,
      src.client_id,
      COALESCE(src.premium, false),
      src.address,
      src.lat,
      src.lng,
      COALESCE(src.cleaning_time, 0),
      src.checkin_date,
      src.checkout_date,
      src.checkin_time,
      src.checkout_time,
      src.pax_in,
      src.pax_out,
      COALESCE(src.small_equipment, false),
      src.operation_id,
      COALESCE(src.confirmed_operation, false),
      COALESCE(src.straordinaria, false),
      src.type_apt,
      src.alias,
      src.customer_name,
      src.customer_note,
      COALESCE(src.customer_note_history, '[]'::jsonb),
      COALESCE(src.reasons, ARRAY[]::text[]),
      src.customer_reference,
      COALESCE(locks.locked, false),
      locks.locked_reason
    FROM (
      SELECT DISTINCT ON (task_id)
        work_date, task_id, logistic_code, client_id, premium, address, lat, lng,
        cleaning_time, checkin_date, checkout_date, checkin_time, checkout_time,
        pax_in, pax_out, small_equipment, operation_id, confirmed_operation,
        straordinaria, type_apt, alias, customer_name, customer_note, customer_note_history,
        COALESCE(
          ARRAY(
            SELECT reason
            FROM unnest(COALESCE(reasons, ARRAY[]::text[])) AS reason
            WHERE reason <> ALL ($2::text[])
          ),
          ARRAY[]::text[]
        ) AS reasons,
        customer_reference,
        priority
      FROM (
        SELECT
          work_date, task_id::bigint, logistic_code::bigint, client_id::bigint, premium::boolean,
          address::text, lat::numeric, lng::numeric,
          cleaning_time::integer, checkin_date::date, checkout_date::date, checkin_time::text, checkout_time::text,
          pax_in::integer, pax_out::integer, small_equipment::boolean, operation_id::integer, confirmed_operation::boolean,
          straordinaria::boolean, type_apt::text, alias::text, customer_name::text, customer_note::text, customer_note_history::jsonb,
          reasons::text[], customer_reference::text, priority::text, 0 AS source_rank
        FROM daily_assignments_current
        WHERE work_date = $1::date AND (scope = 'housekeeping' OR scope IS NULL)
        UNION ALL
        SELECT
          work_date, task_id::bigint, logistic_code::bigint, client_id::bigint, premium::boolean,
          address::text, lat::numeric, lng::numeric,
          cleaning_time::integer, checkin_date::date, checkout_date::date, checkin_time::text, checkout_time::text,
          pax_in::integer, pax_out::integer, small_equipment::boolean, operation_id::integer, confirmed_operation::boolean,
          straordinaria::boolean, type_apt::text, alias::text, customer_name::text, customer_note::text, customer_note_history::jsonb,
          reasons::text[], customer_reference::text, priority::text, 1 AS source_rank
        FROM daily_containers
        WHERE work_date = $1::date AND (scope = 'housekeeping' OR scope IS NULL)
        UNION ALL
        SELECT
          work_date, task_id::bigint, logistic_code::bigint, client_id::bigint, premium::boolean,
          address::text, lat::numeric, lng::numeric,
          cleaning_time::integer, checkin_date::date, checkout_date::date, checkin_time::text, checkout_time::text,
          pax_in::integer, pax_out::integer, small_equipment::boolean, operation_id::integer, confirmed_operation::boolean,
          straordinaria::boolean, type_apt::text, alias::text, customer_name::text, customer_note::text, customer_note_history::jsonb,
          reasons::text[], customer_reference::text, priority::text, 2 AS source_rank
        FROM daily_assignments_history
        WHERE work_date = $1::date
          AND (scope = 'housekeeping' OR scope IS NULL)
          AND revision = (
            SELECT MAX(revision)
            FROM daily_assignments_history
            WHERE work_date = $1::date AND (scope = 'housekeeping' OR scope IS NULL)
          )
      ) merged
      ORDER BY task_id, source_rank
    ) src
    LEFT JOIN daily_task_locks locks
      ON locks.work_date = src.work_date AND locks.task_id = src.task_id
    `,
    [workDate, PREASSIGNED_REASONS],
  );

  if (options?.copyCleaners) {
    await query(
      `
      DELETE FROM alg_test_selected_cleaners
      WHERE work_date = $1::date
        AND COALESCE(cardinality(cleaners), 0) = 0
      `,
      [workDate],
    );
    await query(
      `
      INSERT INTO alg_test_selected_cleaners (work_date, cleaners, scope, created_at, updated_at)
      SELECT work_date, cleaners, 'alg-test', NOW(), NOW()
      FROM daily_selected_cleaners
      WHERE work_date = $1::date
        AND (scope = 'housekeeping' OR scope IS NULL)
        AND NOT EXISTS (
          SELECT 1 FROM alg_test_selected_cleaners existing
          WHERE existing.work_date = $1::date
        )
      `,
      [workDate],
    );
  }

  return { taskCount: inserted.rowCount ?? 0 };
}

/** Ricarica la giornata originale della prova: contenitori pieni, restano solo i non gestiti. */
export async function regenerateAlgTestDay(workDate: string): Promise<{ taskCount: number; pinned: number }> {
  await query(
    `DELETE FROM alg_test_selected_cleaners WHERE work_date = $1::date`,
    [workDate],
  );
  const refilled = await refillAlgTestContainersFromDb(workDate, { copyCleaners: true });
  const pinned = await pinAlgTestProtectedTasks(workDate);
  return { taskCount: refilled.taskCount, pinned };
}
