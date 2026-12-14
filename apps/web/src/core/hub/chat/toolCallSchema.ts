import { z } from "zod";

/**
 * Audit 03 F3 (severity: critical, perspective: security).
 *
 * `useChatSend` accepts `data.tool_calls` from the Anthropic-proxy and feeds
 * each entry straight into `executeActions` — which routes by `name` and
 * destructures `input` into LocalStorage mutators (`create_transaction`,
 * `mark_habit_done`, `log_meal`, `create_habit`, …). Without runtime
 * validation a contract drift between server↔client (or a model that emits
 * `input: null`, `name: 42`, or a missing `id`) reaches the executor and
 * either crashes the turn or performs a mutation with a corrupted payload.
 *
 * This schema is the **structural firewall**: every entry must have
 * `id: string`, `name: string`, `input: object` before any handler runs.
 * Per-tool strict variants below validate mutator payloads before
 * `executeActions` runs — on failure the whole batch is rejected, the user
 * sees a toast, and we fall back to plain-text rendering (no silent mutation
 * with corrupted data).
 *
 * AI-CONTEXT: if `safeParse` fails we DO NOT execute any tool from the batch.
 * The caller surfaces a "Не вдалося виконати дію" toast and falls back to
 * rendering `data.text` (or the raw assistant turn) without mutations.
 */
export const ToolCallEnvelopeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  input: z.record(z.string(), z.unknown()),
});

export type ToolCallEnvelope = z.infer<typeof ToolCallEnvelopeSchema>;

export const ToolCallsArraySchema = z.array(ToolCallEnvelopeSchema);

// ─── Per-tool strict input schemas (mutators only) ────────────────────────────
// Read-only tools (search, totals, summaries) are not validated here because
// they cannot corrupt user data; corrupt read-only payloads produce harmless
// empty results. Mutator tools write to LocalStorage, so malformed payloads
// must be caught before the handler fires.

const numOrStr = z.union([z.number(), z.string()]);

// finyk mutators
const CreateTransactionInputSchema = z.object({
  amount: numOrStr,
  type: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  date: z.string().optional(),
});

const ChangeCategoryInputSchema = z.object({
  tx_id: z.string().min(1),
  category_id: z.string().min(1),
});

const HideTransactionInputSchema = z.object({
  tx_id: z.string().min(1),
  mode: z.string().optional(),
});

const SetBudgetLimitInputSchema = z.object({
  category_id: z.string().min(1),
  limit: numOrStr,
});

const SetMonthlyPlanInputSchema = z.object({
  income: numOrStr.nullable().optional(),
  expense: numOrStr.nullable().optional(),
  savings: numOrStr.nullable().optional(),
});

const CreateDebtInputSchema = z.object({
  name: z.string().min(1),
  amount: numOrStr,
  due_date: z.string().optional(),
  emoji: z.string().optional(),
});

const CreateReceivableInputSchema = z.object({
  name: z.string().min(1),
  amount: numOrStr,
});

// routine mutators
const MarkHabitDoneInputSchema = z.object({
  habit_id: z.string().min(1),
  date: z.string().optional(),
});

const CreateHabitInputSchema = z.object({
  name: z.string().min(1),
  emoji: z.string().optional(),
  recurrence: z.string().optional(),
  weekdays: z.array(z.number()).optional(),
  time_of_day: z.string().optional(),
});

const ArchiveHabitInputSchema = z.object({
  habit_id: z.string().min(1),
  archived: z.boolean().optional(),
});

const EditHabitInputSchema = z.object({
  habit_id: z.string().min(1),
  name: z.string().optional(),
  emoji: z.string().optional(),
  recurrence: z.string().optional(),
  weekdays: z.array(z.number()).optional(),
  time_of_day: z.string().optional(),
  weekly_target: numOrStr.optional(),
});

const DeleteHabitInputSchema = z.object({ habit_id: z.string().min(1) });

const DeleteMealInputSchema = z.object({
  date: z.string().min(1),
  meal_id: z.string().min(1),
});

const CompleteHabitForDateInputSchema = z.object({
  habit_id: z.string().min(1),
  date: z.string().min(1),
  completed: z.boolean().optional(),
});

// nutrition mutators
const LogMealInputSchema = z.object({
  name: z.string().optional(),
  kcal: numOrStr.optional(),
  protein_g: numOrStr.optional(),
  fat_g: numOrStr.optional(),
  carbs_g: numOrStr.optional(),
  date: z.string().optional(),
});

const LogWaterInputSchema = z.object({
  amount_ml: numOrStr,
  date: z.string().optional(),
});

const AddToShoppingListInputSchema = z.object({
  name: z.string().min(1),
  quantity: z.string().optional(),
  note: z.string().optional(),
  category: z.string().optional(),
});

// fizruk mutators
const LogSetInputSchema = z.object({
  exercise_name: z.string().min(1),
  reps: numOrStr,
  weight_kg: numOrStr.optional(),
  sets: numOrStr.optional(),
});

const LogWeightInputSchema = z.object({
  weight_kg: numOrStr,
  date: z.string().optional(),
});

const StartWorkoutInputSchema = z.object({
  note: z.string().optional(),
  date: z.string().optional(),
  time: z.string().optional(),
});

// cross mutators
// Дзеркало серверного `save_note` (`toolDefs/utility.ts`) і `SaveNoteAction`:
// `{ text, tag? }`. Раніше схема вимагала `{ content, title }` — форму, якої
// ніхто не слав, тож кожен справжній `save_note` валив усю пачку tool_calls.
const SaveNoteInputSchema = z.object({
  text: z.string().min(1),
  tag: z.string().optional(),
});

/**
 * Дзеркало серверного визначення `remember`
 * (`apps/server/src/modules/chat/toolDefs/memory.ts`) — `{ fact, category }`.
 *
 * Схема довго вимагала `{ key, value }` — форму, якої не виробляв ніхто:
 * ні промпт, ні тип `RememberAction`, ні хендлер `crossActions/memoryHandlers`.
 * Модель слала правильний `{fact, category}`, фаєрвол відкидав ВСЮ пачку
 * tool_calls, і користувач бачив тост «Не вдалося виконати дію» плюс
 * «Немає відповіді». Тобто «Запамʼятай…» не міг спрацювати жодного разу.
 *
 * `category` тут не звужується до enum навмисно: серверне визначення йде
 * зі `strict: true`, тож grammar-constrained sampling уже гарантує значення
 * зі списку, а дубль enum-у на клієнті став би другим місцем, яке треба
 * синхронізувати при кожній новій категорії — рівно тією розсинхронізацією,
 * що й спричинила цей баг.
 */
const BuildShoppingListInputSchema = z.object({
  source: z.string().optional(),
  recipes: z.array(z.string()).optional(),
});

/** Запис у зовнішній кошик: кривий `items` не має пройти навіть до згоди. */
const AddToSilpoCartInputSchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        quantity: numOrStr.optional(),
      }),
    )
    .optional(),
});

const RememberInputSchema = z.object({
  fact: z.string().min(1),
  category: z.string().optional(),
});

/**
 * Audit `2026-05-13-consolidated-page-audit.md` C1 (severity: critical,
 * perspective: security).
 *
 * The envelope firewall above only proves a tool call is *shaped* like
 * `{id, name, input}` — it does not prove the `name` is one this client
 * knows how to dispatch. `executeActions` routes by `name` and its
 * `ChatAction` union ends in a wide-open `{ name: string; ... }` fallback,
 * so a prompt-injected model reply could name an arbitrary tool and have it
 * dispatched with the user's full Better Auth cookie context.
 *
 * This is the **name allow-list**: every dispatchable tool name, mirrored
 * from the `ChatAction` discriminated union in `core/lib/chatActions/types.ts`
 * (and the `ASYNC_CHAT_ACTION_NAMES` set in `serverActions.ts`). A tool call
 * whose `name` is not in this set is rejected — the whole batch is dropped,
 * the caller logs the offending name and falls back to plain-text rendering.
 * Keep this in sync when adding a new tool to the union.
 */
export const KNOWN_TOOL_NAMES: ReadonlySet<string> = new Set([
  // finyk
  "change_category",
  "find_transaction",
  "batch_categorize",
  "create_debt",
  "create_receivable",
  "hide_transaction",
  "set_budget_limit",
  "set_monthly_plan",
  "create_transaction",
  "delete_transaction",
  "update_budget",
  "mark_debt_paid",
  "add_asset",
  "import_monobank_range",
  "split_transaction",
  "recurring_expense",
  "export_report",
  "update_transaction",
  "delete_debt",
  "delete_receivable",
  "settle_receivable",
  "annotate_transaction",
  "merchant_rule",
  "edit_subscription",
  "edit_asset",
  // fizruk
  "plan_workout",
  "log_set",
  "start_workout",
  "finish_workout",
  "log_measurement",
  "log_wellbeing",
  "log_weight",
  "suggest_workout",
  "copy_workout",
  "compare_progress",
  "delete_workout",
  "calculate_1rm",
  "log_workout",
  "edit_set",
  "save_workout_template",
  "mark_injury",
  "set_active_program",
  // routine
  "mark_habit_done",
  "create_habit",
  "create_reminder",
  "complete_habit_for_date",
  "archive_habit",
  "add_calendar_event",
  "edit_habit",
  "reorder_habits",
  "habit_stats",
  "set_habit_schedule",
  "pause_habit",
  "delete_habit",
  "skip_habit",
  "add_habit_note",
  "remove_reminder",
  "mark_all_habits_done",
  "habit_trend",
  // nutrition
  "log_meal",
  "log_water",
  "add_recipe",
  "add_to_shopping_list",
  "consume_from_pantry",
  "clear_pantry",
  "set_daily_plan",
  "suggest_meal",
  "copy_meal_from_date",
  "plan_meals_for_day",
  "delete_meal",
  "update_meal",
  "delete_recipe",
  "log_recipe",
  "favorite_food",
  "add_to_pantry",
  "apply_receipt_to_pantry",
  "check_shopping_item",
  "remove_shopping_item",
  "build_shopping_list",
  "add_to_silpo_cart",
  // cross
  "morning_briefing",
  "weekly_summary",
  "set_goal",
  "spending_trend",
  "weight_chart",
  "category_breakdown",
  "detect_anomalies",
  "compare_weeks",
  "convert_units",
  "get_daily_series",
  "save_note",
  "list_notes",
  "delete_note",
  "export_module_data",
  "remember",
  "forget",
  "my_profile",
  "set_profile",
  "notification_settings",
  "undo_last_action",
  "set_one_time_reminder",
  "one_time_reminders",
  // talk-to-your-data read-only query tools (PR #3598). Defined server-side
  // in `apps/server/src/modules/chat/toolDefs/query*.ts` and dispatched by the
  // `handleQuery*Action` executors through `hubChatActions.dispatch`. They are
  // read-only, so they need no `MUTATOR_INPUT_SCHEMAS` entry — the envelope
  // firewall plus this allow-list line are sufficient. Omitting them here was a
  // PR #3598 oversight: every read/query call failed the Step 2 name check, the
  // whole batch was dropped, and (because the first-turn response carries
  // `text: null` next to a tool_use) the user saw the bare "Немає відповіді."
  // fallback in `useChatSend`. Writes worked only because they were already
  // listed. Keep in sync with the `query*` tool defs and executors.
  // finyk
  "query_transactions",
  "aggregate_spending",
  "compare_periods",
  "list_finyk_items",
  // routine
  "query_habits",
  "habit_correlation",
  // fizruk
  "query_workouts",
  "exercise_progress",
  "training_stats",
  "query_body_log",
  "list_fizruk_items",
  // nutrition
  "query_nutrition",
  "nutrition_averages",
  "query_pantry",
  "query_recipes",
  "query_foods",
  "query_shopping_list",
  // async (server-side) — ASYNC_CHAT_ACTION_NAMES in serverActions.ts
  "recall_memory",
]);

/**
 * Map of tool names to their strict input schema.
 * Tools absent from this map are treated as read-only and pass through
 * after the structural firewall (envelope-level check) succeeds.
 */
const MUTATOR_INPUT_SCHEMAS: Record<string, z.ZodTypeAny> = {
  // finyk
  create_transaction: CreateTransactionInputSchema,
  change_category: ChangeCategoryInputSchema,
  hide_transaction: HideTransactionInputSchema,
  set_budget_limit: SetBudgetLimitInputSchema,
  set_monthly_plan: SetMonthlyPlanInputSchema,
  create_debt: CreateDebtInputSchema,
  create_receivable: CreateReceivableInputSchema,
  // routine
  mark_habit_done: MarkHabitDoneInputSchema,
  create_habit: CreateHabitInputSchema,
  archive_habit: ArchiveHabitInputSchema,
  edit_habit: EditHabitInputSchema,
  complete_habit_for_date: CompleteHabitForDateInputSchema,
  delete_habit: DeleteHabitInputSchema,
  // nutrition
  delete_meal: DeleteMealInputSchema,
  log_meal: LogMealInputSchema,
  log_water: LogWaterInputSchema,
  add_to_shopping_list: AddToShoppingListInputSchema,
  build_shopping_list: BuildShoppingListInputSchema,
  add_to_silpo_cart: AddToSilpoCartInputSchema,
  // fizruk
  log_set: LogSetInputSchema,
  log_weight: LogWeightInputSchema,
  start_workout: StartWorkoutInputSchema,
  // cross
  save_note: SaveNoteInputSchema,
  remember: RememberInputSchema,
};

export function parseToolCalls(
  value: unknown,
): { ok: true; value: ToolCallEnvelope[] } | { ok: false; issues: string[] } {
  // Step 1: structural firewall — envelope shape for all entries.
  const parsed = ToolCallsArraySchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((iss) => `${iss.path.join(".") || "<root>"}: ${iss.message}`);
    return { ok: false, issues };
  }

  // Step 2: name allow-list — reject any tool the client cannot dispatch.
  // A valid envelope is not enough: the name must be one we know, or a
  // prompt-injected reply could invoke an arbitrary action. Unknown names
  // fail the whole batch (caller logs them and falls back to plain text).
  const allIssues: string[] = [];
  for (const tc of parsed.data) {
    if (!KNOWN_TOOL_NAMES.has(tc.name)) {
      allIssues.push(`${tc.name}: unknown tool (not in allow-list)`);
    }
  }
  if (allIssues.length > 0) {
    return { ok: false, issues: allIssues };
  }

  // Step 3: per-tool strict input validation for known mutators.
  for (const tc of parsed.data) {
    const schema = MUTATOR_INPUT_SCHEMAS[tc.name];
    if (!schema) continue; // read-only tool — envelope check is sufficient
    const inputParsed = schema.safeParse(tc.input);
    if (!inputParsed.success) {
      const toolIssues = inputParsed.error.issues
        .slice(0, 3)
        .map(
          (iss) =>
            `${tc.name}.input.${iss.path.join(".") || "<root>"}: ${iss.message}`,
        );
      allIssues.push(...toolIssues);
    }
  }

  if (allIssues.length > 0) {
    return { ok: false, issues: allIssues };
  }

  return { ok: true, value: parsed.data };
}
