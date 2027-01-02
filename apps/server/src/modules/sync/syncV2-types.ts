// ============================================================================
// SyncV2 Types — Stage 1 рефакторингу syncV2.ts
// ============================================================================

export type SyncV2Outcome =
  | "ok"
  | "empty"
  | "partial"
  | "conflict"
  | "invalid"
  | "too_large"
  | "unauthorized"
  | "error";

// Reject reasons — 55 значень, докуменовані в metrics.md §4
export const APPLY_REJECT_REASONS = [
  // CRDT / per-row state invariants
  "lww_conflict",
  /**
   * ВИВЕДЕНО З ОБІГУ на шляху запису — жоден apply-хендлер більше цього не
   * повертає. Значення лишається в enum навмисно: у клієнтів у локальному
   * `sync_op_outbox` уже лежать рядки з `reject_reason='tombstoned'` від
   * старого сервера, і їх читає `syncOpOutboxLifecycle` / dev-панель.
   *
   * Прибрано разом із перевіркою `deleted_at !== null` — повне обґрунтування
   * в `guardUuidPkApply` (`applySync-helpers.ts`). Коротко: перевірка стояла
   * після LWW, тож ловила лише записи, НОВІШІ за видалення, — тобто ті, що
   * за LWW мають вигравати. Через неї undo після видалення мовчки не
   * доїжджав на сервер (`SERGEANT-WEB-T`).
   *
   * Не додавай сюди нових продюсерів.
   */
  "tombstoned",
  "not_found",
  "delete_not_supported",
  // finyk_prefs: повний рядок без `prefs_delta` (стара вкладка) над рядком зі
  // злитими мітками; нова вкладка просить оновити сторінку (рішення 2026-11-29).
  "client_outdated",
  // Authorization
  "user_id_mismatch",
  "missing_user_id",
  "fk_violation",
  // Required payload fields
  "missing_id",
  "missing_name",
  "missing_name_uk",
  "missing_ext_id",
  "missing_tx_id",
  "missing_category_id",
  "missing_data_json",
  "missing_exercise_id",
  "missing_workout_id",
  "missing_workout_item_id",
  "missing_pantry_id",
  "missing_date_key",
  "missing_note_key",
  // Хвиля 4 — `routine_habit_skips` (третій стан дня, канон routine.md §5).
  "missing_skip_key",
  "invalid_at",
  // Field validation — timestamps
  "invalid_completed_at",
  "invalid_deleted_at",
  "invalid_created_at",
  "invalid_started_at",
  "invalid_ended_at",
  "invalid_last_completed_at",
  "invalid_last_used_at",
  "invalid_entry_at",
  "invalid_measured_at",
  "invalid_eaten_at",
  // Field validation — anthropometry
  "invalid_weight_kg",
  "invalid_waist_cm",
  "invalid_chest_cm",
  "invalid_hips_cm",
  "invalid_bicep_cm",
  // Міграція 146: решта полів веб-форми заміру.
  "invalid_body_fat_pct",
  "invalid_neck_cm",
  "invalid_bicep_l_cm",
  "invalid_bicep_r_cm",
  "invalid_forearm_l_cm",
  "invalid_forearm_r_cm",
  "invalid_thigh_l_cm",
  "invalid_thigh_r_cm",
  "invalid_calf_l_cm",
  "invalid_calf_r_cm",
  "invalid_sleep_hours",
  "invalid_networth",
  // Field validation — nutrition
  "invalid_kcal",
  "invalid_protein_g",
  "invalid_fat_g",
  "invalid_carbs_g",
  "invalid_amount_g",
  "invalid_qty",
  // Field validation — wellbeing / mood
  "invalid_mood",
  "invalid_energy",
  "invalid_energy_level",
  "invalid_sleep_quality",
  // Field validation — workout metrics
  "invalid_distance_m",
  "invalid_chosen_variant",
  "invalid_duration_sec",
  "invalid_reps",
  "invalid_rpe",
  // Field validation — calendar
  "invalid_month",
  // Field validation — PN-counter primitive (PR #042b)
  "missing_delta",
  "invalid_delta",
  // Append-only invariant (W1-ROUTINE-APPEND, стадія 1)
  // `routine_completion_events` приймає ЛИШЕ `op='insert'`. `update` /
  // `delete` означають спробу переписати історію — відхиляємо явно, а не
  // ховаємо під `delete_not_supported`, щоб метрика показувала саме
  // порушення append-only-інваріанта.
  "append_only_violation",
  // Append-only ledger комори (W1-PANTRY-APPEND, стадія 1).
  // `nutrition_pantry_events.kind` — закритий enum ('consume' | 'replenish'
  // | 'adjust' | 'initial'); чужий kind означає клієнта з іншого контракту,
  // і ховати це під загальний `apply_failed` (який виглядає як збій БД)
  // не можна.
  "invalid_event_kind",
  // Подія-дельта мусить нести `delta_qty`, подія-чекпойнт — `abs_qty`.
  // Рядок без жодного з них не згортається в число, тож пускати його в
  // журнал = створювати позицію з невідомим залишком назавжди.
  "missing_delta_or_abs",
  // Append-only журнал цілей КБЖВ (W1-KBJU-APPEND, стадія 1).
  // `nutrition_goal_periods.origin` — закритий enum ('manual' | 'preset' |
  // 'tdee' | 'backfill'). Окремий reason, а не спільний з
  // `invalid_event_kind`: там валідується `kind` події комори, і злиття
  // двох різних колонок в один лейбл зробило б метрику нечитаною.
  "invalid_goal_origin",
  // Позначка травми (ADR-0083) без зони — рядок, який нічого не блокує.
  // Окремий reason, а не `missing_name`: `site` — це ключ у keyspace
  // `InjurySiteId`, і сплутати його з людською назвою в метриці означало б
  // не побачити, що клієнт шле позначки без зони взагалі.
  "missing_site",
  // `cleared_at` — саме та колонка, NULL у якій означає «травма активна».
  // Нерозбірна дата тут не може тихо стати `clientTs`: це зняло б позначку
  // й повернуло травмовану зону в поради. Краще відхилити операцію.
  "invalid_cleared_at",
  // Pre-beta input-boundaries audit (beta-input-boundaries.md, Фаза 3 —
  // сервер): user-supplied name/label/note/text fields in sync payloads had
  // NO length bound at all — a `curl` could push a multi-MB string into
  // `nutrition_meals.name`. One shared reason across every bounded text
  // field (see `isWithinTextBound()` in `syncV2-core.ts`), rather than a
  // per-field `invalid_name`/`invalid_label`/`invalid_notes` fan-out — the
  // metric doesn't need per-column granularity for "this string is too
  // long", only per-table (already carried by the `table` label).
  "text_too_long",
  // `tz_offset_min` (migration 109, ADR-0078 device-local day boundary) had
  // no range check at all — any integer sailed through. A present value
  // outside the real UTC-offset range [-840, 840] minutes is now rejected
  // rather than silently accepted or nulled (CodeRabbit PR #627,
  // `parseOptionalTzOffsetMin()` in `syncV2-core.ts`).
  "invalid_tz_offset_min",
  // Аудит 2026-10-01 (rel-01): `routine_habits.recurrence/start_date/end_date`
  // — TEXT без CHECK, а sweep нагадувань кидав на `parseDateKey` для рядка
  // `start_date = "2000"` і глушив нагадування ВСІМ. Невалідне (не enum /
  // не реальна дата `YYYY-MM-DD`) відхиляється до запису; окремі причини,
  // бо це три різні колонки (`applyRoutineHabits`).
  "invalid_recurrence",
  "invalid_start_date",
  "invalid_end_date",
  // Аудит 2026-10-01 (data-04): `nutrition_prefs` із `prefs_merge: true`
  // мусить нести `prefs_json` як JSON-обʼєкт (патч верхніх ключів). Масив,
  // скаляр чи нерозбірний рядок злити нема з чим.
  "invalid_prefs_patch",
  // Міграція 170 (Р-1 (а) і (в), Рутина): лічильник і автовідмітка звички.
  // `count_target` — ціле ≥ 1 або null; `count_unit` — рядок або null;
  // `auto_mark_source` — закритий список трьох джерел або null
  // (`habitCounterFields.ts`). `routine_habit_counts`: `count` — ціле ≥ 0,
  // `id` мусить дорівнювати `habit_id__date_key` (`applyHabitCounts.ts`).
  "invalid_count_target",
  "invalid_count_unit",
  "invalid_auto_mark_source",
  "invalid_count",
  "invalid_count_key",
  // Міграція 171 (Фізрук, П-10): `program_id` / `program_slot` тренування —
  // обидва NULL або рядок + ціле ≥ 0 (хендлер `fizruk/applySync.ts`).
  "invalid_program_ref",
  // Міграція 172 (Фізрук, тип виміру): `measure` вправи поза
  // `EXERCISE_MEASURES` (`fizruk/setMeasureFields.ts`). Секунди й метри
  // підходу йдуть наявними `invalid_duration_sec` / `invalid_distance_m`.
  "invalid_measure",
  // Міграція 192 (Фізрук): нотатка до вправи порожня чи довша за 200 знаків.
  "invalid_note",
  // Міграція 193 (Фізрук): `program_run` не JSON потрібної форми.
  "invalid_program_run",
  // Міграція 196 (Фізрук): ключ налаштування довший за 200 знаків або
  // значення не JSON до 2000 знаків.
  "invalid_setting",
  // Міграція 176 (Фізрук, Фз-3 (в)): `done` підходу не boolean / 0 / 1 / null
  // і `set_type` поза `WORKOUT_SET_TYPES` (`fizruk/setMeasureFields.ts`).
  "invalid_done",
  "invalid_set_type",
] as const;

export type ApplyRejectReason = (typeof APPLY_REJECT_REASONS)[number];

export const ENGINE_REJECT_REASONS = [
  "clock_skew",
  "table_not_allowed",
  "apply_failed",
  "duplicate",
  "op_not_supported",
  /**
   * Сам apply пройшов (або й не потрібен був), а запис рядка в `sync_op_log`
   * упав. Окрема причина, а не спільна з `apply_failed`: та каже «хендлер
   * таблиці не зміг», а ця — «журнал не прийняв», і лікуються вони в різних
   * місцях. Раніше типовий тригер — `U+0000` у рядковому полі `row` (zod його
   * пропускає, Postgres `jsonb` ні) — тепер відсікається ДО apply з
   * `invalid_text_encoding`; ця причина лишилась для решти збоїв запису, і
   * apply такого опа відкочується. Доти така помилка йшла в зовнішній catch
   * і робила ROLLBACK УСЬОГО батча (500 на сотню рядків через один оп); тепер
   * вона локальна — див. savepoint `op_log_write` у `syncV2.ts`.
   */
  "oplog_write_failed",
  /**
   * Рядок `row` містить `U+0000` або одинокий UTF-16 сурогат (назва, обрізана
   * `.slice()` посеред емодзі). Postgres `jsonb` такого не приймає, тож
   * відхиляємо оп ДО apply: тихо "лагодити" ввід користувача не можна, а
   * пустити apply без запису в журнал означало б фантомний серверний стан
   * (аудит 2026-10-01, `data-17`). Для клієнта це термінальна відмова.
   */
  "invalid_text_encoding",
  /**
   * `increment`, старший за вікно журналу `SYNC_OP_LOG_APPLIED_RETENTION_DAYS`
   * (ADR-0105 §2): його ключ ідемпотентності чистка могла вже видалити, і
   * повтор подвоїв би лічильник (`staleIncrementGuard.ts`). Діє лише за
   * увімкненої чистки; для клієнта це термінальна відмова.
   */
  "stale_increment",
] as const;

export type EngineRejectReason = (typeof ENGINE_REJECT_REASONS)[number];
export type RejectReason = ApplyRejectReason | EngineRejectReason;

/**
 * `retry` — оп застосувати ще не можна, але й відхиляти назавжди не можна:
 * apply нічого не записав, у журнал оп не йде, клієнт повторить його згодом
 * (той самий шлях, що й транзієнтні SQLSTATE).
 */
export interface AppliedFollowUp {
  table: string;
  /** PK рядка без `user_id`-незалежності: ключ збірки follow-up-ів у батчі. */
  pk: Record<string, string>;
  /** Підсумок на момент apply оп-а; ФІНАЛЬНИЙ стан читає `finalizeFollowUps`. */
  row: Record<string, unknown>;
}

export type AppliedStatus =
  | {
      status: "applied";
      /**
       * Рядок, який піде в `sync_op_log` ЗАМІСТЬ `op.row` (і в SSE). Для оп-ів,
       * чий результат залежить від стану сервера (дельта води): pull інших
       * пристроїв читає журнал, і їм потрібен підсумок, а не вхідна дельта.
       */
      logRow?: Record<string, unknown>;
      /**
       * Серверний оп-наслідок (origin NULL, ключ `srv:<ключ оп-а>`). Пишеться
       * ОДИН на PK наприкінці батча з ФІНАЛЬНОГО стану рядка, а серверний
       * `updated_at` піднімається до тієї самої мітки (`finalizeFollowUps`):
       * інакше клієнтський і серверний LWW порівнюють різні мітки й розходяться.
       * Доставляє результат ВСІМ пристроям, зокрема автору.
       */
      followUp?: AppliedFollowUp;
    }
  | { status: "rejected"; reason: ApplyRejectReason }
  | { status: "retry"; reason: "prefs_patch_without_base" };

// Re-export
export type { SyncV2Op } from "../../http/schemas.js";
