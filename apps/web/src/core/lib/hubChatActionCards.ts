// Lightweight mapper з tool-call result у структуровану action-картку.
// За специфікацією `docs/design/specs/archive/2026-04-24-assistant-quick-actions-v1-design.md` §3.
//
// Без змін у `executeAction`/Anthropic протоколі — карти будуються
// поруч і додаються до assistant-message як metadata. Якщо tool
// невідомий мапперу — повертаємо `null`, і UI лишає текстовий fallback.

import {
  isRiskyTool as isRiskyToolShared,
  isStateMutatingTool,
} from "@sergeant/shared";

import type { ChatAction } from "./chatActions/types";
import { moduleFor } from "./hubChatActionCardsHelpers";
import { iconFor } from "./hubChatActionCardsHelpers";
import { titleFor } from "./hubChatActionCardsHelpers";
import { summaryFor } from "./hubChatActionCardsSummary";

export type ChatActionCardModule =
  "finyk" | "fizruk" | "routine" | "nutrition" | "hub";

export type ChatActionCardStatus = "completed" | "failed";

export interface ChatActionCard {
  id: string;
  toolName: string;
  status: ChatActionCardStatus;
  title: string;
  summary: string;
  module: ChatActionCardModule;
  /** Іконка з shared Icon registry. Опційно — UI має fallback. */
  icon?: string | undefined;
  /**
   * Маркер ризикової дії (delete/forget/import). v1 лише підсвічує
   * картку, повний confirmation flow — у v2.
   */
  risky?: boolean | undefined;
  /**
   * Дія ВИДАЛИЛА дані (рішення власника 2026-11-25, FULL-20261125-UX-1).
   * `risky` означає «потребувала підтвердження» і охоплює також створення
   * (`create_transaction`, `remember`); danger-стиль й іконка кошика
   * належать лише `destructive`.
   */
  destructive?: boolean | undefined;
  /**
   * Маркер "data result" — read-only query/analytics tool ("talk to
   * your data", PR4). UI (`ChatMessage`) рендерить таку картку через
   * `DataResultCard` (структурований розбір `summary`), а не звичайний
   * `ActionCard`. Текстовий fallback лишається для всіх інших карток.
   */
  data?: boolean | undefined;
}

/**
 * Read-only query/analytics tools ("talk to your data", PR1-3). Їхній
 * результат — числові відповіді / агрегації / порівняння періодів, тож
 * UI рендерить структуровану `DataResultCard` замість плоского
 * `ActionCard`. Жоден з них не мутує дані — отже й не risky.
 */
const QUERY_TOOLS: ReadonlySet<string> = new Set([
  // Finyk (PR1)
  "query_transactions",
  "aggregate_spending",
  "compare_periods",
  "list_finyk_items",
  // Fizruk (PR2)
  "query_workouts",
  "exercise_progress",
  "training_stats",
  "query_body_log",
  "list_fizruk_items",
  // Routine + Nutrition (PR3)
  "query_habits",
  "habit_correlation",
  "query_nutrition",
  "nutrition_averages",
  "query_pantry",
  "query_shopping_list",
  "query_recipes",
  "query_foods",
]);

/**
 * Інструменти, що видаляють дані. Окремо від `TOOL_RISK`: там `destructive`
 * означає «гейт підтвердження» і включає створення (`create_transaction`,
 * `remember`) та перезапис (`batch_categorize`), які не є видаленням.
 */
const DELETION_TOOLS: ReadonlySet<string> = new Set([
  "delete_transaction",
  "forget",
  "clear_pantry",
  "delete_habit",
  "delete_meal",
  "delete_recipe",
]);

/** Чи інструмент справді щось видаляє (червона кнопка лише для таких). */
export function isDeletionTool(name: string): boolean {
  return DELETION_TOOLS.has(name);
}

/**
 * Розширений сабсет tool names, для яких v1 малює картку.
 * Ціль: покрити всі tools з action cards.
 */
const KNOWN_TOOLS: ReadonlySet<string> = new Set([
  // Finyk
  "create_transaction",
  "find_transaction",
  "batch_categorize",
  "change_category",
  "delete_transaction",
  "hide_transaction",
  "set_budget_limit",
  "set_monthly_plan",
  "create_debt",
  "create_receivable",
  "update_budget",
  "mark_debt_paid",
  "add_asset",
  "split_transaction",
  "recurring_expense",
  "export_report",
  "import_monobank_range",
  "update_transaction",
  "delete_debt",
  "delete_receivable",
  "settle_receivable",
  "annotate_transaction",
  "merchant_rule",
  "edit_subscription",
  "edit_asset",
  // Routine
  "mark_habit_done",
  "create_habit",
  "create_reminder",
  "complete_habit_for_date",
  "archive_habit",
  "add_calendar_event",
  "edit_habit",
  "set_habit_schedule",
  "pause_habit",
  "reorder_habits",
  "habit_stats",
  "delete_habit",
  "skip_habit",
  "add_habit_note",
  "remove_reminder",
  "mark_all_habits_done",
  // Nutrition
  "log_water",
  "log_meal",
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
  "add_to_pantry",
  "apply_receipt_to_pantry",
  "check_shopping_item",
  "remove_shopping_item",
  "build_shopping_list",
  "add_to_silpo_cart",
  "delete_recipe",
  "log_recipe",
  "favorite_food",
  // Fizruk
  "start_workout",
  "log_set",
  "plan_workout",
  "finish_workout",
  "log_measurement",
  "log_wellbeing",
  "log_weight",
  "suggest_workout",
  "copy_workout",
  "compare_progress",
  "delete_workout",
  "log_workout",
  "edit_set",
  "save_workout_template",
  "mark_injury",
  "set_active_program",
  // Cross-module
  "morning_briefing",
  "weekly_summary",
  "compare_weeks",
  "set_goal",
  "spending_trend",
  "weight_chart",
  "category_breakdown",
  "detect_anomalies",
  "habit_trend",
  "get_daily_series",
  // Utility
  "calculate_1rm",
  "convert_units",
  "save_note",
  "list_notes",
  "delete_note",
  "export_module_data",
  // Memory
  "remember",
  "forget",
  "my_profile",
  "set_profile",
  "notification_settings",
  "undo_last_action",
  "set_one_time_reminder",
  "one_time_reminders",
  "recall_memory",
  // Query / analytics ("talk to your data", PR1-3) — rendered as a
  // structured DataResultCard (see QUERY_TOOLS).
  ...QUERY_TOOLS,
]);

interface CardInput {
  /** Назва tool-а від Anthropic — `action.name`. */
  name: string;
  /** Сирий input до tool-а (для генерації summary). */
  input: ChatAction["input"] | Record<string, unknown>;
  /** Текстовий результат `executeAction` — fallback summary. */
  result: string;
  /** Структурна ознака провалу (`ok: false` з `executeActions`). */
  failed?: boolean;
}

// Виконавці відмовляють рядком, а не винятком, тож `dispatch` бачить відмову
// як успіх; без розпізнавання тексту картка писала б «Операцію видалено»
// під «Потрібен tx_id» чи «Дані Фініка ще завантажуються».
const FAILURE_RE =
  /^(Помилка|Не вдалося|Не вдалось|Не можу|Невідом|Дію не виконано|Увійди|Потріб(ен|н)|Некоректн|Дані \S+ ще завантажуються|Для \S+ потріб)/;

// Лише для мутаторів: у запиту «не знайдено» чи «Немає …» означає порожню
// вибірку, а в мутатора це «нічого не змінено».
// Відмови `undo_last_action` (`crossActions/undoHandlers.ts`) теж тут: без них
// картка писала «Скасування · Виконано» під «Скасовувати нічого» (живий QA
// чату 2026-12-08).
const MUTATION_REFUSAL_RE =
  /не знайдено|не видалено|Не знайшов|Не впізнав|Нічого не записано|ма(є|ють) бути|не може бути|^Немає |Забагато|занадто велик|Вже є активне|не відмічаю|поза межами|немає записів|^Скасовувати нічого|^Остання дія (?:застаріла|вже скасована|не має автоматичного відкату)/;

/**
 * Чи результат виконавця — відмова. Без `toolName` перевіряє лише
 * загальні префікси (гейт «✓» у `useChatSend`).
 */
export function isFailureResult(result: string, toolName?: string): boolean {
  if (FAILURE_RE.test(result)) return true;
  return (
    toolName !== undefined &&
    isStateMutatingTool(toolName) &&
    MUTATION_REFUSAL_RE.test(result)
  );
}

/**
 * Будує картку для одного tool-call. Якщо tool не у KNOWN_TOOLS —
 * повертає `null` (UI лишає лише текстовий fallback).
 */
export function buildActionCard(input: CardInput): ChatActionCard | null {
  if (!KNOWN_TOOLS.has(input.name)) return null;

  const status: ChatActionCardStatus =
    input.failed || isFailureResult(input.result, input.name)
      ? "failed"
      : "completed";
  const inputObj = (input.input || {}) as Record<string, unknown>;
  const title = titleFor(input.name, status);
  const summary = summaryFor(input.name, inputObj, input.result);
  const module = moduleFor(input.name);
  const icon = iconFor(input.name);
  const risky = isRiskyToolShared(input.name);
  const data = QUERY_TOOLS.has(input.name);

  return {
    id: `card_${input.name}_${crypto.randomUUID()}`,
    toolName: input.name,
    status,
    title,
    summary,
    module,
    icon,
    ...(risky ? { risky: true } : {}),
    ...(DELETION_TOOLS.has(input.name) ? { destructive: true } : {}),
    ...(data ? { data: true } : {}),
  };
}

/**
 * Реекспорт спільного гейта. Локальний набір жив тут із власною копією
 * списку і встиг розійтися і з каталогом, і з мобільним клієнтом (деталі —
 * докстрінг `toolRisk.ts`). Тримаємо тонку обгортку, щоб не переписувати
 * десятки call-site-ів.
 */
export function isRiskyTool(name: string): boolean {
  return isRiskyToolShared(name);
}

/**
 * `true` для read-only query/analytics tool-ів, чию картку UI рендерить
 * як структуровану `DataResultCard` ("talk to your data", PR4).
 */
export function isDataResultTool(name: string): boolean {
  return QUERY_TOOLS.has(name);
}
