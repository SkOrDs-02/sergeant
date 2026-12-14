// Assistant capability catalogue — single source of truth for the assistant's
// user-facing capabilities. Drives the catalogue UI, in-chat quick-action
// chips, and (post follow-up PR) the system prompt's tool list.
//
// Spec: docs/design/design/specs/2026-04-25-assistant-capability-catalogue-design.md
//
// Invariants (enforced by assistantCatalogue.test.ts):
//   - all `id` values are unique;
//   - `requiresInput: true` ⇒ `prompt` ends with ": " (caller will prefill input,
//     not auto-send);
//   - every `module` has at least one entry;
//   - all `risky` ids are also listed in client `RISKY_TOOLS`.
//
// AI-NOTE: when adding a new server tool definition under
// apps/server/src/modules/chat/toolDefs/, add a matching entry here too.
// Without an entry the capability is invisible to the user and absent
// from /help, even though the model can still call it.

import { kyivCalendarDaysBetween } from "../utils/date";
import { foldApostrophes } from "../utils/ukApostrophe";

export type CapabilityModule =
  | "finyk"
  | "fizruk"
  | "routine"
  | "nutrition"
  | "cross"
  | "analytics"
  | "utility"
  | "memory";

export interface AssistantCapability {
  /** Stable, snake_case. Matches AI tool name where possible. */
  id: string;
  /** UI grouping in the catalogue. */
  module: CapabilityModule;

  /** Full label for catalogue and chip (desktop). */
  label: string;
  /** Short label for mobile chip-strip. Falls back to `label` if absent. */
  shortLabel?: string;
  /**
   * Що Сержант робить, поки клієнт виконує цей інструмент: 1-ша особа,
   * теперішній час («Шукаю операцію»). Показується в бульбашці очікування
   * чату лише на час реального виконання (С-1 (б), рішення власника
   * 2026-11-18). Є в кожного запису з інструментом, немає в prompt-only.
   * У системний промпт не йде, тож кеш префікса й касети tool-eval не чіпає.
   */
  progressLabel?: string;
  /** Icon name from `@shared/components/ui/Icon`. */
  icon: string;

  /** 1-2 sentence description shown in the catalogue card. */
  description: string;
  /** Example phrasings; first is reused in the system prompt. */
  examples: readonly string[];

  /**
   * Text sent to the chat when the user activates this capability.
   * If it ends with ": ", the catalogue prefills it into the input
   * instead of auto-sending. `requiresInput` must agree.
   */
  prompt: string;
  /** True ⇒ opens detail modal with prefill flow; false ⇒ auto-sends. */
  requiresInput: boolean;

  /** Destructive — shown with a warning badge. */
  risky?: boolean;
  /**
   * Дата (`YYYY-MM-DD`, календарна — той самий Kyiv-режим, що й
   * `WhatsNewRelease.date` у `core/whatsNew/releases.ts`), відколи
   * можливість додана. `isRecentCapability()` рахує «Новинка» як
   * «`since` молодше {@link ASSISTANT_CAPABILITY_NEW_WINDOW_DAYS} днів» —
   * бейдж знімається сам, руками нічого прибирати не треба.
   *
   * Замінює колишній `isNew: boolean` (founder-ux-review round 2, O3):
   * той знімався тільки руками, і чіп на `compare_weeks` провисів ≈4,5
   * місяця від специфікації каталогу (2026-04-25) до 2026-09-11, поки
   * його не спіймав тест легенди.
   */
  since?: string;
  /** Surfaced as a chip below the chat input. */
  isQuickAction?: boolean;
  /** Lower number sorts higher among quick-action chips. */
  quickActionPriority?: number;
  /** Disabled when offline (Anthropic-bound). */
  requiresOnline?: boolean;
  /** Extra search keywords (not displayed). */
  keywords?: readonly string[];

  /**
   * Server tool name for system-prompt generation.
   * - `undefined` (default): `id` IS the server tool name (validated against
   *   the actual TOOLS array on the server).
   * - `string`: explicit override when capability `id` diverges from the
   *   server tool name.
   * - `null`: prompt-only capability — no backing server tool. The model
   *   answers from the injected ДАНІ block (e.g. budget risk analysis,
   *   daily summary derived from numbers already in context).
   */
  serverTool?: string | null;
  /**
   * Optional terse hint emitted next to the tool name in the generated
   * system prompt (e.g. "dry_run спершу", "ручні записи"). Helps the
   * model pick the right tool without bloating the prompt.
   */
  aiHint?: string;
}

/** Display order of modules in the catalogue UI. */
export const CAPABILITY_MODULE_ORDER: readonly CapabilityModule[] = [
  "finyk",
  "fizruk",
  "routine",
  "nutrition",
  "cross",
  "analytics",
  "utility",
  "memory",
];

/** Module display titles + icons — used by the catalogue UI. */
export const CAPABILITY_MODULE_META: Record<
  CapabilityModule,
  { title: string; icon: string }
> = {
  finyk: { title: "Фінік", icon: "wallet" },
  fizruk: { title: "Фізрук", icon: "dumbbell" },
  routine: { title: "Рутина", icon: "check" },
  nutrition: { title: "Їжа", icon: "utensils" },
  cross: { title: "Кросмодульні", icon: "sparkles" },
  analytics: { title: "Аналітика", icon: "bar-chart" },
  utility: { title: "Утиліти", icon: "tool" },
  memory: { title: "Памʼять", icon: "brain" },
};

// AI-NOTE: counts in section comments below match `ASSISTANT_CAPABILITIES`.
// Update them when adding/removing entries; tests assert per-module totals.
export const ASSISTANT_CAPABILITIES: readonly AssistantCapability[] = [
  // ───── Фінік (21) ─────────────────────────────────────────────────────
  {
    id: "create_transaction",
    module: "finyk",
    label: "Записати витрату або дохід",
    progressLabel: "Записую операцію",
    shortLabel: "Витрата",
    icon: "credit-card",
    description: "Швидко записати витрату або дохід, готівкою чи карткою.",
    examples: [
      "додай витрату 200 грн на каву",
      "витратив 350 на таксі вчора",
      "+5000 зарплата сьогодні",
    ],
    prompt: "Додай витрату: ",
    requiresInput: true,
    // Пише на сервер без undo; чат питає згоду перед виконанням (B21).
    risky: true,
    isQuickAction: true,
    quickActionPriority: 10,
    requiresOnline: true,
    keywords: ["expense", "транзакція", "операція", "income"],
  },
  {
    id: "change_category",
    module: "finyk",
    label: "Змінити категорію",
    progressLabel: "Змінюю категорію",
    icon: "tag",
    description: "Перенести існуючу операцію в іншу категорію.",
    examples: [
      "перенеси останню операцію в їжу",
      "зміни категорію m_42 на транспорт",
    ],
    prompt: "Зміни категорію операції: ",
    requiresInput: true,
    // Перезаписує категорію без підтвердження (рішення founder-а #8: режим
    // `reversible` у toolRisk.ts) — виконавець повертає `undo`, що
    // відновлює попередню категорію.
    risky: true,
    requiresOnline: true,
  },
  {
    id: "find_transaction",
    module: "finyk",
    label: "Знайти операцію",
    progressLabel: "Шукаю операцію",
    icon: "search",
    description: "Знайти операцію за описом, магазином, сумою чи датою.",
    examples: [
      "знайди покупку в АТБ",
      "операція на 450 грн позавчора",
      "що було в Сільпо за тиждень",
    ],
    prompt: "Знайди операцію: ",
    requiresInput: true,
    requiresOnline: true,
    keywords: ["search", "пошук", "merchant"],
  },
  {
    id: "batch_categorize",
    module: "finyk",
    label: "Категоризувати масово",
    progressLabel: "Змінюю категорії операцій",
    icon: "tags",
    description:
      "Перенести багато операцій в одну категорію за шаблоном. Спершу асистент покаже, що зміниться, і застосує лише після підтвердження.",
    examples: [
      "віднеси все Сільпо в продукти",
      "категоризуй всі АЗС на транспорт",
    ],
    prompt: "Категоризуй масово: ",
    requiresInput: true,
    // Перезаписує категорії до 50 транзакцій без збереження попередніх —
    // «перезапис» у термінах рішення founder-а #8. Режим — `destructive`
    // у `toolRisk.ts`.
    risky: true,
    requiresOnline: true,
    aiHint: "dry_run спершу",
    keywords: ["batch", "масово", "категорія"],
  },
  {
    id: "hide_transaction",
    module: "finyk",
    label: "Приховати операцію",
    progressLabel: "Приховую операцію",
    icon: "eye-off",
    description: "Прибрати операцію зі статистики (без видалення).",
    examples: ["сховай операцію m_42 зі звіту"],
    prompt: "Сховай операцію: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
    // Без підказки модель на «видали» ручного запису з серверним UUID
    // обирала приховування (прогін prod-2026-11-30, P7c).
    aiHint: "банківські",
  },
  {
    id: "delete_transaction",
    module: "finyk",
    label: "Видалити операцію",
    progressLabel: "Видаляю операцію",
    icon: "trash",
    description: "Видалити ручну операцію. Банківські операції не видаляються.",
    examples: ["видали останню операцію", "прибери m_42"],
    prompt: "Видали операцію: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
    aiHint: "ручні записи",
  },
  {
    id: "update_transaction",
    module: "finyk",
    label: "Виправити операцію",
    progressLabel: "Виправляю операцію",
    icon: "edit",
    description: "Змінити суму, опис, дату чи категорію ручної операції.",
    examples: ["виправ суму на 250", "змін дату тієї витрати на вчора"],
    prompt: "Виправ операцію: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "delete_debt",
    module: "finyk",
    label: "Видалити борг",
    progressLabel: "Видаляю борг",
    icon: "trash",
    description: "Видалити запис боргу (можна скасувати).",
    examples: ["видали борг Олегу"],
    prompt: "Видали борг: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "delete_receivable",
    module: "finyk",
    label: "Видалити дебіторку",
    progressLabel: "Видаляю дебіторку",
    icon: "trash",
    description: "Видалити запис про борг, який винні тобі (можна скасувати).",
    examples: ["видали дебіторку Іри"],
    prompt: "Видали дебіторку: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "settle_receivable",
    module: "finyk",
    label: "Дебіторку повернули",
    progressLabel: "Записую повернення",
    icon: "check",
    description: "Записати, що тобі повернули гроші (повністю чи частково).",
    examples: ["Іра повернула 800", "Олег віддав усе"],
    prompt: "Мені повернули: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "create_debt",
    module: "finyk",
    label: "Створити борг",
    progressLabel: "Записую борг",
    icon: "arrow-up-right",
    description: "Записати, що ти комусь винен.",
    examples: ["я винен Олегу 500 грн", "створи борг Тарас 1200 до 1 травня"],
    prompt: "Я винен: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "create_receivable",
    module: "finyk",
    label: "Записати дебіторку",
    progressLabel: "Записую дебіторку",
    icon: "arrow-down-left",
    description: "Записати, що тобі хтось винен.",
    examples: ["мені винен Олег 500 грн", "Іра має повернути 800"],
    prompt: "Мені винні: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "mark_debt_paid",
    module: "finyk",
    label: "Погасити борг",
    progressLabel: "Записую погашення боргу",
    icon: "check",
    description: "Позначити борг погашеним, зокрема той, що винні тобі.",
    examples: ["оплатив борг Олегу", "віддав 500 з боргу"],
    prompt: "Погасив борг: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "budget_risks",
    module: "finyk",
    label: "Ліміт бюджету",
    shortLabel: "Бюджет",
    icon: "target",
    description: "Аналіз поточних лімітів і відхилень по категоріях.",
    examples: ["покажи ризики по бюджету", "де виходжу за ліміт"],
    prompt: "Покажи ризики по бюджетах і що варто змінити.",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 20,
    requiresOnline: true,
    keywords: ["budget", "ліміт", "risk"],
    serverTool: null,
  },
  {
    id: "set_budget_limit",
    module: "finyk",
    label: "Встановити ліміт",
    progressLabel: "Ставлю ліміт",
    icon: "target",
    description: "Створити або змінити місячний ліміт для категорії.",
    examples: ["встанови ліміт на їжу 3000 грн", "ліміт на розваги 1500"],
    prompt: "Постав ліміт: ",
    requiresInput: true,
    // Перезаписує ліміт без підтвердження (рішення founder-а #8: режим
    // `reversible` у toolRisk.ts) — виконавець повертає `undo`, що
    // відновлює попереднє значення.
    risky: true,
    requiresOnline: true,
  },
  {
    id: "update_budget",
    module: "finyk",
    label: "Оновити бюджет або ціль",
    progressLabel: "Оновлюю бюджет",
    icon: "refresh-cw",
    description: "Змінити наявний ліміт або ціль заощаджень.",
    examples: [
      "підніми ліміт на їжу до 4000",
      "переіменуй ціль 'Авто' в 'Машина'",
    ],
    prompt: "Онови бюджет: ",
    requiresInput: true,
    // Перезаписує ліміт/ціль без підтвердження (рішення founder-а #8:
    // режим `reversible` у toolRisk.ts) — виконавець повертає `undo`, що
    // відновлює попередній запис бюджету.
    risky: true,
    requiresOnline: true,
    aiHint: "ліміт або ціль",
  },
  {
    id: "set_monthly_plan",
    module: "finyk",
    label: "Фінплан на місяць",
    progressLabel: "Оновлюю фінплан",
    icon: "clipboard",
    description: "Задати плановий дохід, витрати чи заощадження.",
    examples: [
      "встанови дохід 30000, витрати 20000",
      "план на місяць: дохід 25к, заощадження 5к",
    ],
    prompt: "Фінплан: ",
    requiresInput: true,
    // Перезаписує фінплан без підтвердження (рішення founder-а #8: режим
    // `reversible` у toolRisk.ts) — виконавець повертає `undo`, що
    // відновлює попередній фінплан.
    risky: true,
    requiresOnline: true,
  },
  {
    id: "add_asset",
    module: "finyk",
    label: "Додати актив",
    progressLabel: "Додаю актив",
    icon: "package",
    description: "Записати депозит, готівку чи інвестицію.",
    examples: ["додай актив Депозит 50000", "запиши готівку 10000 USD"],
    prompt: "Додай актив: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "import_monobank_range",
    module: "finyk",
    label: "Імпорт Monobank",
    progressLabel: "Імпортую операції Monobank",
    icon: "download",
    description:
      "Підтягнути вже отримані операції Monobank за вибраний період. Нову історію з банку не запитує.",
    examples: ["завантаж операції за квітень", "імпорт з 1 по 15 травня"],
    prompt: "Імпортуй Monobank за період: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "annotate_transaction",
    module: "finyk",
    label: "Нотатка до операції",
    progressLabel: "Записую нотатку",
    icon: "tag",
    description: "Додати нотатку чи мітки до операції.",
    examples: [
      "додай до кави нотатку «з Олею»",
      "познач цю покупку тегом #подарунок",
    ],
    prompt: "Нотатка до операції: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "merchant_rule",
    module: "finyk",
    label: "Правило для продавця",
    progressLabel: "Налаштовую правило",
    icon: "tags",
    description:
      "Завжди відносити магазин до обраної категорії або прибрати таке правило.",
    examples: ["усі покупки в АТБ у продукти", "видали правило для Bolt"],
    prompt: "Правило для продавця: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "edit_subscription",
    module: "finyk",
    label: "Змінити підписку",
    progressLabel: "Змінюю підписку",
    icon: "repeat",
    description:
      "Змінити назву, суму чи день списання підписки або видалити її.",
    examples: ["Netflix тепер 300 грн", "видали підписку на спортзал"],
    prompt: "Підписка: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "edit_asset",
    module: "finyk",
    label: "Змінити актив",
    progressLabel: "Змінюю актив",
    icon: "wallet",
    description: "Змінити назву чи суму активу або видалити його.",
    examples: ["депозит тепер 60000", "видали актив Готівка"],
    prompt: "Актив: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "list_finyk_items",
    module: "finyk",
    label: "Підписки, активи, правила",
    progressLabel: "Дивлюсь списки",
    shortLabel: "Списки",
    icon: "list",
    description:
      "Показати підписки, активи, правила для магазинів і приховані операції.",
    examples: ["які в мене підписки", "покажи приховані операції"],
    prompt: "Покажи: ",
    requiresInput: true,
    requiresOnline: true,
    keywords: ["підписки", "активи", "правила", "приховані"],
  },
  {
    id: "split_transaction",
    module: "finyk",
    label: "Розділити операцію",
    progressLabel: "Розділяю операцію",
    icon: "scissors",
    description: "Розбити одну покупку на кілька категорій.",
    examples: ["розділи покупку: 200 їжа, 100 побут"],
    prompt: "Розділи операцію: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "recurring_expense",
    module: "finyk",
    label: "Підписка / регулярний платіж",
    progressLabel: "Записую регулярний платіж",
    icon: "repeat",
    description: "Додати щомісячний автоматичний платіж.",
    examples: ["додай підписку Спортзал 500 грн 1-го числа"],
    prompt: "Додай регулярний платіж: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "export_report",
    module: "finyk",
    label: "Звіт по фінансах",
    progressLabel: "Готую звіт по фінансах",
    icon: "file-text",
    description: "Скласти звіт за тиждень, місяць чи інший період.",
    examples: ["зроби звіт за тиждень", "експортуй квітень в PDF"],
    prompt: "Зроби звіт за: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "query_transactions",
    module: "finyk",
    label: "Запит по операціях",
    progressLabel: "Шукаю операції",
    shortLabel: "Запит",
    icon: "search",
    description:
      "Добрати операції за текстом, категорією, сумою, типом чи датою й показати підсумок.",
    examples: [
      "покажи всі покупки в АТБ більше 200 грн",
      "скільки операцій на каву за квітень",
      "усі доходи за травень",
    ],
    prompt: "Знайди по операціях: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "read-only вибірка",
    keywords: ["query", "запит", "вибірка", "data", "транзакції", "операції"],
  },
  {
    id: "aggregate_spending",
    module: "finyk",
    label: "Агрегувати витрати",
    progressLabel: "Рахую витрати",
    shortLabel: "Агрегація",
    icon: "pie-chart",
    description:
      "Порахувати витрати або доходи за період із розбивкою за категоріями, днями, тижнями, місяцями чи магазинами.",
    examples: [
      "скільки я витратив на транспорт за квартал",
      "розбий витрати по категоріях за травень",
      "витрати по тижнях за останній місяць",
    ],
    prompt: "Агрегуй витрати: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "сума по групах",
    keywords: ["aggregate", "сума", "групування", "category", "merchant"],
  },
  {
    id: "compare_periods",
    module: "finyk",
    label: "Порівняти періоди",
    progressLabel: "Порівнюю періоди",
    shortLabel: "Періоди",
    icon: "bar-chart",
    description:
      "Порівняти два періоди за витратами, доходом чи кількістю операцій: різниця в гривнях і відсотках.",
    examples: [
      "порівняй витрати березня і квітня",
      "наскільки більше я витратив цього місяця",
      "дохід за минулий квартал проти позаминулого",
    ],
    prompt: "Порівняй періоди: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "2 періоди",
    keywords: ["compare", "порівняння", "період", "різниця"],
  },

  // ───── Фізрук (14) ────────────────────────────────────────────────────
  {
    id: "start_workout",
    module: "fizruk",
    label: "Почати тренування",
    progressLabel: "Починаю тренування",
    shortLabel: "Тренування",
    icon: "dumbbell",
    description: "Стартувати сесію за програмою на сьогодні.",
    examples: ["почни тренування", "стартуй ноги"],
    prompt: "Почни тренування на сьогодні.",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 10,
    requiresOnline: true,
    keywords: ["workout", "gym"],
  },
  {
    id: "log_set",
    module: "fizruk",
    label: "Додати підхід",
    progressLabel: "Записую підхід",
    shortLabel: "Підхід",
    icon: "plus",
    description: "Записати вагу й кількість повторень для вправи.",
    examples: ["жим 80кг 8 повторень", "присід 100 на 5"],
    prompt: "Додай підхід: ",
    requiresInput: true,
    isQuickAction: true,
    quickActionPriority: 20,
    requiresOnline: true,
  },
  {
    id: "finish_workout",
    module: "fizruk",
    label: "Завершити тренування",
    progressLabel: "Завершую тренування",
    icon: "check-circle",
    description: "Завершити поточну тренувальну сесію.",
    examples: ["заверши тренування", "все, я закінчив"],
    prompt: "Заверши поточне тренування.",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "delete_workout",
    module: "fizruk",
    label: "Видалити тренування",
    progressLabel: "Видаляю тренування",
    icon: "trash",
    description: "Видалити тренування з журналу (можна скасувати).",
    examples: ["видали вчорашнє тренування"],
    prompt: "Видали тренування: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "plan_workout",
    module: "fizruk",
    label: "Запланувати тренування",
    progressLabel: "Планую тренування",
    icon: "calendar-plus",
    description: "Поставити тренування на майбутню дату.",
    examples: ["заплануй ноги на завтра", "груди в пʼятницю"],
    prompt: "Заплануй тренування: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "log_measurement",
    module: "fizruk",
    label: "Заміри тіла",
    progressLabel: "Записую заміри",
    icon: "ruler",
    description: "Записати замір (біцепс, талія, груди тощо).",
    examples: ["запиши біцепс 37", "талія 78 см"],
    prompt: "Запиши замір: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "log_weight",
    module: "fizruk",
    label: "Записати вагу",
    progressLabel: "Записую вагу",
    icon: "scale",
    description: "Зафіксувати поточну вагу тіла.",
    examples: ["запиши вагу 78 кг", "вага 80.5"],
    prompt: "Запиши вагу: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "log_wellbeing",
    module: "fizruk",
    label: "Самопочуття",
    progressLabel: "Записую самопочуття",
    icon: "heart",
    description: "Записати, як ти спав і які сьогодні енергія й настрій.",
    examples: ["сон 7 год, енергія 4, настрій 5"],
    prompt: "Самопочуття: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "suggest_workout",
    module: "fizruk",
    label: "Порада про тренування",
    progressLabel: "Підбираю тренування",
    icon: "lightbulb",
    description: "Запропонувати тренування на сьогодні.",
    examples: ["порадь що тренувати сьогодні"],
    prompt: "Порадь тренування на сьогодні.",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "copy_workout",
    module: "fizruk",
    label: "Повторити минуле тренування",
    progressLabel: "Копіюю тренування",
    icon: "copy",
    description: "Скопіювати тренування з попереднього дня.",
    examples: ["повтори вчорашнє тренування"],
    prompt: "Повтори вчорашнє тренування.",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "compare_progress",
    module: "fizruk",
    label: "Прогрес у вправі",
    progressLabel: "Порівнюю прогрес у вправі",
    icon: "trending-up",
    description: "Порівняти результат у вправі за період.",
    examples: ["як змінився мій жим за місяць", "прогрес у присіді за 3 міс"],
    prompt: "Порівняй прогрес: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "query_workouts",
    module: "fizruk",
    label: "Запит по тренуваннях",
    progressLabel: "Шукаю тренування",
    shortLabel: "Тренування",
    icon: "list",
    description:
      "Показати завершені тренування за період, за потреби лише з певною вправою чи мʼязом, з кількістю й загальним обʼємом.",
    examples: [
      "покажи мої тренування за останній тиждень",
      "скільки разів я робив присідання за місяць",
      "тренування на спину за 2 тижні",
    ],
    prompt: "Знайди тренування: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "read-only список",
    keywords: ["query", "workout", "тренування", "вибірка"],
  },
  {
    id: "query_body_log",
    module: "fizruk",
    label: "Журнал тіла",
    progressLabel: "Дивлюсь журнал тіла",
    shortLabel: "Журнал тіла",
    icon: "scale",
    description:
      "Показати, як змінювались вага, заміри, сон, енергія чи настрій за період.",
    examples: ["як змінювалась талія за місяць", "скільки я спав цього тижня"],
    prompt: "Журнал тіла: ",
    requiresInput: true,
    requiresOnline: true,
    keywords: ["вага", "талія", "сон", "енергія", "настрій"],
  },
  {
    id: "log_workout",
    module: "fizruk",
    label: "Записати тренування",
    progressLabel: "Записую тренування",
    icon: "clipboard-list",
    description:
      "Записати вже завершене тренування заднім числом з вправами й підходами.",
    examples: ["вчора жим 3×8 по 80 і присіди 4×6 по 100"],
    prompt: "Запиши тренування: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "edit_set",
    module: "fizruk",
    label: "Змінити підхід",
    progressLabel: "Змінюю підхід",
    icon: "edit",
    description: "Виправити вагу чи повтори одного підходу або видалити його.",
    examples: ["у вчорашньому жимі другий підхід був 85 кг"],
    prompt: "Виправ підхід: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "save_workout_template",
    module: "fizruk",
    label: "Зберегти як шаблон",
    progressLabel: "Зберігаю шаблон",
    icon: "bookmark",
    description: "Зберегти тренування як шаблон для наступних разів.",
    examples: ["збережи вчорашнє тренування як «Груди»"],
    prompt: "Збережи як шаблон: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "mark_injury",
    module: "fizruk",
    label: "Травма",
    progressLabel: "Записую травму",
    icon: "alert-triangle",
    description: "Позначити травмовану зону або зняти позначку.",
    examples: ["болить коліно", "плече вже не болить"],
    prompt: "Травма: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "set_active_program",
    module: "fizruk",
    label: "Активна програма",
    progressLabel: "Міняю програму",
    icon: "dumbbell",
    description: "Вибрати програму тренувань або зняти активну.",
    examples: ["постав мені програму Push Pull Legs", "зніми активну програму"],
    prompt: "Програма тренувань: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "list_fizruk_items",
    module: "fizruk",
    label: "Шаблони, програми, травми",
    progressLabel: "Дивлюсь списки",
    shortLabel: "Списки",
    icon: "list",
    description:
      "Показати шаблони тренувань, програми (активну і її сьогоднішній день) і травми.",
    examples: ["які в мене шаблони", "які в мене зараз травми"],
    prompt: "Покажи: ",
    requiresInput: true,
    requiresOnline: true,
    keywords: ["шаблони", "програми", "травми"],
  },
  {
    id: "exercise_progress",
    module: "fizruk",
    label: "Динаміка вправи",
    progressLabel: "Дивлюсь динаміку вправи",
    shortLabel: "Динаміка",
    icon: "trending-up",
    description:
      "Показати, як змінились вага, обʼєм і повтори в окремій вправі від першого заняття за період до останнього, і найкращі результати.",
    examples: [
      "як змінилась моя жим лежачи за місяць",
      "динаміка присідань за 3 місяці",
      "прогрес станової за квартал",
    ],
    prompt: "Динаміка вправи: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "динаміка вправи",
    keywords: ["progress", "динаміка", "вага", "обʼєм"],
  },
  {
    id: "training_stats",
    module: "fizruk",
    label: "Статистика тренувань",
    progressLabel: "Рахую статистику тренувань",
    shortLabel: "Статистика",
    icon: "bar-chart-2",
    description:
      "Показати, скільки разів на тиждень ти тренуєшся, які вправи робиш найчастіше і як навантаження ділиться між групами мʼязів.",
    examples: [
      "які мʼязи я треную найчастіше",
      "статистика тренувань за місяць",
      "як часто я тренуюсь",
    ],
    prompt: "Статистика тренувань: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "частота+мʼязи",
    keywords: ["stats", "статистика", "частота", "мʼязи"],
  },

  // ───── Рутина (14) ─────────────────────────────────────────────────────
  {
    id: "mark_habit_done",
    module: "routine",
    label: "Позначити звичку",
    progressLabel: "Відмічаю звичку",
    shortLabel: "Звичка",
    icon: "check",
    description: "Відмітити звичку виконаною на сьогодні.",
    examples: ["познач воду", "зробив медитацію"],
    prompt: "Познач звичку виконаною: ",
    requiresInput: true,
    isQuickAction: true,
    quickActionPriority: 10,
    requiresOnline: true,
  },
  {
    id: "complete_habit_for_date",
    module: "routine",
    label: "Звичка за конкретний день",
    progressLabel: "Відмічаю звичку",
    icon: "calendar-check",
    description: "Поставити галочку звичці на минулий або майбутній день.",
    examples: ["познач воду за вчора", "виконав медитацію 1 травня"],
    prompt: "Виконав звичку: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "create_habit",
    module: "routine",
    label: "Створити звичку",
    progressLabel: "Створюю звичку",
    icon: "plus-circle",
    description: "Додати нову щоденну або періодичну звичку.",
    examples: ["додай звичку пити воду щодня", "створи звичку медитація 10 хв"],
    prompt: "Створи звичку: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "create_reminder",
    module: "routine",
    label: "Поставити нагадування",
    progressLabel: "Ставлю нагадування",
    icon: "bell",
    description: "Додати щоденний час нагадування до звички.",
    examples: [
      "постав нагадування о 8:00 для зарядки",
      "нагадуй про воду щодня о 14:00",
    ],
    prompt: "Постав нагадування для звички: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "час звички",
  },
  {
    id: "edit_habit",
    module: "routine",
    label: "Редагувати звичку",
    progressLabel: "Змінюю звичку",
    icon: "edit",
    description: "Змінити назву, розклад, категорію чи теги звички.",
    examples: ["зміни назву звички 'Вода' на 'Питво'"],
    prompt: "Онови звичку: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "set_habit_schedule",
    module: "routine",
    label: "Дні тижня для звички",
    progressLabel: "Змінюю розклад звички",
    shortLabel: "Розклад",
    icon: "calendar",
    description: "Задати дні тижня для звички, наприклад пн, ср і пт.",
    examples: [
      "тренування пн ср пт",
      "медитація щодня крім неділі",
      "біг вт чт сб",
    ],
    prompt: "Постав розклад звички: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "примусово weekly",
    keywords: ["weekday", "schedule", "weekly", "розклад", "дні"],
  },
  {
    id: "pause_habit",
    module: "routine",
    label: "Поставити звичку на паузу",
    progressLabel: "Ставлю звичку на паузу",
    shortLabel: "Пауза",
    icon: "pause-circle",
    description:
      "Тимчасово вимкнути звичку: поки триває пауза, її немає в календарі й нагадування не приходять.",
    examples: [
      "постав 'Біг' на паузу",
      "запаузь медитацію",
      "знов активуй воду",
    ],
    prompt: "Постав звичку на паузу: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "ідемпотентно",
    keywords: ["pause", "resume", "unpause", "пауза", "відновити"],
  },
  {
    id: "delete_habit",
    module: "routine",
    label: "Видалити звичку",
    progressLabel: "Видаляю звичку",
    icon: "trash",
    description:
      "Видалити звичку разом з історією відміток. Є кнопка скасування.",
    examples: ["видали звичку 'Біг'"],
    prompt: "Видали звичку: ",
    requiresInput: true,
    requiresOnline: true,
    risky: true,
  },
  {
    id: "skip_habit",
    module: "routine",
    label: "Не зміг",
    progressLabel: "Позначаю «не зміг»",
    shortLabel: "Не зміг",
    icon: "x-circle",
    description:
      "Позначити день «не зміг» і причину. Серія від цього не обривається.",
    examples: [
      "сьогодні не зміг медитувати, хворію",
      "зніми «не зміг» за вчора",
    ],
    prompt: "Не зміг: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "add_habit_note",
    module: "routine",
    label: "Нотатка до дня",
    progressLabel: "Додаю нотатку",
    icon: "file-text",
    description: "Дописати нотатку до дня звички.",
    examples: ["додай нотатку до пробіжки: було важко"],
    prompt: "Нотатка до звички: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "remove_reminder",
    module: "routine",
    label: "Прибрати нагадування",
    progressLabel: "Прибираю нагадування",
    icon: "bell",
    description: "Зняти час нагадування зі звички.",
    examples: ["прибери нагадування о 8:00 зі зарядки"],
    prompt: "Прибери нагадування: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "mark_all_habits_done",
    module: "routine",
    label: "Познач усе на сьогодні",
    progressLabel: "Відмічаю звички",
    icon: "check-circle",
    description: "Відмітити всі заплановані на сьогодні звички виконаними.",
    examples: ["познач усе на сьогодні", "я все зробив"],
    prompt: "Познач усе на сьогодні",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "archive_habit",
    module: "routine",
    label: "Архівувати звичку",
    progressLabel: "Архівую звичку",
    icon: "archive",
    description: "Прибрати звичку з активного списку.",
    examples: ["заархівуй звичку 'Вода'"],
    prompt: "Архівуй звичку: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "reorder_habits",
    module: "routine",
    label: "Порядок звичок",
    progressLabel: "Змінюю порядок звичок",
    icon: "move",
    description: "Перевпорядкувати звички у списку.",
    examples: ["переміщуй вода вище медитації"],
    prompt: "Переміщуй звички: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "habit_stats",
    module: "routine",
    label: "Статистика звички",
    progressLabel: "Рахую статистику звички",
    icon: "bar-chart-2",
    description:
      "Показати серію днів поспіль, відсоток виконання і графік за період.",
    examples: ["покажи статистику звички вода", "серія медитації"],
    prompt: "Статистика звички: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "query_habits",
    module: "routine",
    label: "Запит по звичці",
    progressLabel: "Шукаю відмітки звички",
    shortLabel: "Звичка",
    icon: "bar-chart-2",
    description:
      "Показати відсоток виконання звички за період, пропуски і дні тижня, коли виходить найкраще й найгірше.",
    examples: [
      "в які дні тижня я пропускаю медитацію",
      "статистика по звичці вода за місяць",
      "скільки днів я пропустив тренування",
    ],
    prompt: "Запит по звичці: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "read-only по днях",
    keywords: ["query", "звичка", "completion", "пропуски", "дні тижня"],
  },
  {
    id: "habit_correlation",
    module: "routine",
    label: "Кореляція звички",
    progressLabel: "Рахую звʼязок звички",
    shortLabel: "Кореляція",
    icon: "activity",
    description:
      "Порівняти дні зі звичкою і без неї за витратами у Фініку або тренуваннями у Фізруку.",
    examples: [
      "чи менше я витрачаю коли тренуюсь",
      "чи частіше медитую в дні тренувань",
      "вплив бігу на витрати",
    ],
    prompt: "Кореляція звички: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "spending|workouts",
    keywords: ["correlation", "кореляція", "вплив", "звичка"],
  },
  {
    id: "missed_this_week",
    module: "routine",
    label: "Що пропущено за тиждень",
    shortLabel: "Пропущено",
    icon: "alert-circle",
    description: "Показати звички, які ти пропустив цього тижня.",
    examples: ["що пропущено цього тижня", "де обірвалась серія"],
    prompt: "Що я пропустив у рутині цього тижня?",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 20,
    requiresOnline: true,
    keywords: ["missed", "тиждень", "streak"],
    serverTool: null,
  },
  {
    id: "add_calendar_event",
    module: "routine",
    label: "Додати подію",
    progressLabel: "Додаю подію",
    icon: "calendar",
    description:
      "Додати подію в календар, наприклад день народження чи зустріч.",
    examples: [
      "додай подію ДН Олега 15 травня",
      "зустріч з Іриною завтра 18:00",
    ],
    prompt: "Додай подію: ",
    requiresInput: true,
    requiresOnline: true,
  },

  // ───── Харчування (12) ────────────────────────────────────────────────
  {
    id: "log_meal",
    module: "nutrition",
    label: "Записати їжу",
    progressLabel: "Записую їжу",
    shortLabel: "Їжа",
    icon: "utensils",
    description: "Записати страву з калоріями і макросами.",
    examples: ["зʼїв вівсянку 350 ккал", "обід: курка з рисом 600 ккал"],
    prompt: "Залогай їжу: ",
    requiresInput: true,
    isQuickAction: true,
    quickActionPriority: 10,
    requiresOnline: true,
  },
  {
    id: "log_water",
    module: "nutrition",
    label: "Випив воду",
    progressLabel: "Записую воду",
    icon: "droplet",
    description: "Записати спожиту воду або зменшити випите за день.",
    examples: ["випив 500 мл води", "0.3 л води"],
    prompt: "Випив воду: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "set_daily_plan",
    module: "nutrition",
    label: "Денна ціль",
    progressLabel: "Оновлюю денну ціль",
    icon: "target",
    description: "Встановити цілі по калоріях, білку, жирах, вуглеводах.",
    examples: ["встанови ціль 2000 ккал, 120г білка"],
    prompt: "Денна ціль харчування: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "suggest_meal",
    module: "nutrition",
    label: "Що зʼїсти зараз",
    progressLabel: "Підбираю, що зʼїсти",
    icon: "lightbulb",
    description:
      "Підказати, що приготувати, щоб добрати білки, жири й вуглеводи, яких ще бракує сьогодні.",
    examples: ["що зʼїсти щоб добити білок", "поради на вечерю"],
    prompt: "Що зʼїсти сьогодні, щоб добити білок без перебору калорій?",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 20,
    requiresOnline: true,
    keywords: ["protein", "білок", "macro"],
  },
  {
    id: "add_recipe",
    module: "nutrition",
    label: "Зберегти рецепт",
    progressLabel: "Зберігаю рецепт",
    icon: "book-open",
    description: "Зберегти страву як шаблон для повторного використання.",
    examples: ["збережи рецепт омлету з 3 яєць"],
    prompt: "Збережи рецепт: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "add_to_shopping_list",
    module: "nutrition",
    label: "У список покупок",
    progressLabel: "Додаю в список покупок",
    icon: "shopping-cart",
    description: "Додати продукт у список покупок.",
    examples: ["додай молоко в список", "купити: яйця, хліб, кава"],
    prompt: "Додай в список покупок: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "consume_from_pantry",
    module: "nutrition",
    label: "Прибрати з комори",
    progressLabel: "Оновлюю комору",
    icon: "minus-circle",
    description: "Списати продукт з домашньої комори.",
    examples: ["прибери яйця з комори", "використав 200г сиру"],
    prompt: "Прибери з комори: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "clear_pantry",
    module: "nutrition",
    label: "Очистити комору",
    progressLabel: "Очищаю комору",
    icon: "trash",
    description: "Прибрати всі продукти з комори, з усіх місць.",
    examples: ["видали все з комори", "очисти комору"],
    prompt: "Очисти комору",
    requiresInput: false,
    requiresOnline: true,
    risky: true,
  },
  {
    id: "delete_meal",
    module: "nutrition",
    label: "Видалити прийом їжі",
    progressLabel: "Видаляю прийом їжі",
    icon: "trash",
    description: "Видалити прийом їжі з журналу. Є кнопка скасування.",
    examples: ["видали обід за вчора"],
    prompt: "Видали прийом їжі: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "update_meal",
    module: "nutrition",
    label: "Виправити прийом їжі",
    progressLabel: "Виправляю прийом їжі",
    icon: "edit",
    description: "Змінити назву, калорії чи макроси запису в журналі.",
    examples: ["виправ сніданок: там було 350 ккал"],
    prompt: "Виправ прийом їжі: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "add_to_pantry",
    module: "nutrition",
    label: "Покласти в комору",
    progressLabel: "Кладу в комору",
    icon: "plus-circle",
    description: "Додати продукт у комору (долити до наявного).",
    examples: ["купив 2 л молока", "додай у комору гречку 1 кг"],
    prompt: "Додай у комору: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "apply_receipt_to_pantry",
    module: "nutrition",
    label: "Чек у комору",
    progressLabel: "Додаю продукти з чека",
    icon: "shopping-cart",
    description:
      "Покласти продукти з відсканованого чека в комору й закреслити куплене в списку покупок.",
    examples: ["додай куплене з чека в комору", "поклади продукти з чека"],
    prompt: "Додай у комору продукти з останнього чека",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "check_shopping_item",
    module: "nutrition",
    label: "Відмітити покупку",
    progressLabel: "Відмічаю покупку",
    icon: "check",
    description: "Відмітити позицію списку покупок купленою.",
    examples: ["познач молоко купленим"],
    prompt: "Познач куплене: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "remove_shopping_item",
    module: "nutrition",
    label: "Прибрати зі списку покупок",
    progressLabel: "Прибираю зі списку",
    icon: "minus-circle",
    description: "Прибрати позицію зі списку покупок.",
    examples: ["прибери хліб зі списку покупок"],
    prompt: "Прибери зі списку покупок: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "build_shopping_list",
    module: "nutrition",
    label: "Скласти список покупок",
    progressLabel: "Складаю список покупок",
    icon: "shopping-cart",
    description:
      "Скласти список покупок з тижневого плану чи збережених рецептів і відняти те, що вже є в коморі.",
    examples: [
      "склади список покупок на тиждень",
      "що купити для борщу й плову",
    ],
    prompt: "Склади список покупок з тижневого плану",
    requiresInput: false,
    requiresOnline: true,
    since: "2026-12-14",
  },
  {
    id: "add_to_silpo_cart",
    module: "nutrition",
    label: "У кошик Сільпо",
    progressLabel: "Кладу в кошик Сільпо",
    icon: "shopping-cart",
    description:
      "Покласти список покупок у кошик Сільпо після твого підтвердження. Оформлення й оплата лишаються в Сільпо.",
    examples: [
      "поклади список покупок у кошик Сільпо",
      "додай молоко в кошик Сільпо",
    ],
    prompt: "Поклади список покупок у кошик Сільпо",
    requiresInput: false,
    risky: true,
    requiresOnline: true,
    since: "2026-12-14",
    keywords: ["сільпо", "кошик", "замовити", "silpo"],
  },
  {
    id: "query_pantry",
    module: "nutrition",
    label: "Що в коморі",
    progressLabel: "Дивлюсь комору",
    icon: "package",
    description: "Показати, що є в коморі, скільки й де лежить.",
    examples: ["що в мене в холодильнику", "чи є гречка"],
    prompt: "Що в коморі: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "query_shopping_list",
    module: "nutrition",
    label: "Список покупок",
    progressLabel: "Дивлюсь список покупок",
    icon: "shopping-cart",
    description: "Показати поточний список покупок.",
    examples: ["що мені купити"],
    prompt: "Що в списку покупок",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "query_recipes",
    module: "nutrition",
    label: "Мої рецепти",
    progressLabel: "Дивлюсь рецепти",
    icon: "book-open",
    description: "Показати збережені рецепти з порціями й КБЖВ.",
    examples: ["які в мене рецепти", "покажи рецепт борщу"],
    prompt: "Які в мене рецепти",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "log_recipe",
    module: "nutrition",
    label: "Записати рецепт як їжу",
    progressLabel: "Записую рецепт",
    icon: "utensils",
    description: "Записати збережений рецепт як прийом їжі за порціями.",
    examples: ["запиши дві порції борщу"],
    prompt: "Запиши рецепт як їжу: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "query_foods",
    module: "nutrition",
    label: "Пошук продукту",
    progressLabel: "Шукаю продукт",
    icon: "search",
    description:
      "Знайти продукт у базі з КБЖВ на 100 г і позначкою улюбленого.",
    examples: ["скільки калорій у гречці", "знайди сир кисломолочний"],
    prompt: "Знайди продукт: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "favorite_food",
    module: "nutrition",
    label: "Улюблені продукти",
    progressLabel: "Оновлюю улюблені",
    icon: "heart",
    description:
      "Додати продукт в улюблені, прибрати з них або показати список. Є кнопка скасування.",
    examples: ["додай гречку в улюблені", "які в мене улюблені продукти"],
    prompt: "Які в мене улюблені продукти",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "delete_recipe",
    module: "nutrition",
    label: "Видалити рецепт",
    progressLabel: "Видаляю рецепт",
    icon: "trash",
    description: "Видалити рецепт з книги. Є кнопка скасування.",
    examples: ["видали рецепт омлету"],
    prompt: "Видали рецепт: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "copy_meal_from_date",
    module: "nutrition",
    label: "Повторити їжу",
    progressLabel: "Копіюю прийоми їжі",
    icon: "copy",
    description: "Скопіювати прийом їжі з минулого дня.",
    examples: ["запиши те саме що вчора на обід"],
    prompt: "Повтори їжу: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "plan_meals_for_day",
    module: "nutrition",
    label: "Меню на день",
    progressLabel: "Складаю меню на день",
    icon: "clipboard-list",
    description: "Скласти план харчування на день під ціль.",
    examples: ["склади меню на 2000 ккал", "план на сьогодні з 120г білка"],
    prompt: "Склади меню на день: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "query_nutrition",
    module: "nutrition",
    label: "Запит по їжі",
    progressLabel: "Шукаю записи їжі",
    shortLabel: "Їжа",
    icon: "search",
    description:
      "Знайти записи в журналі їжі за період, за потреби лише з певним продуктом, і показати кількість прийомів, калорії, білки, жири й вуглеводи.",
    examples: [
      "що я їв у понеділок",
      "скільки разів я їв курку за тиждень",
      "усі прийоми з рисом за квітень",
    ],
    prompt: "Запит по їжі: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "read-only вибірка",
    keywords: ["query", "їжа", "журнал", "калорії", "макроси"],
  },
  {
    id: "nutrition_averages",
    module: "nutrition",
    label: "Середнє харчування",
    progressLabel: "Рахую середнє харчування",
    shortLabel: "Середнє",
    icon: "bar-chart",
    description:
      "Показати середні денні калорії, білки, жири й вуглеводи за період і порівняти першу половину з другою. Дні без записів не рахуються.",
    examples: [
      "яка моя середня калорійність за тиждень",
      "середній білок за місяць",
      "тренд калорій за 2 тижні",
    ],
    prompt: "Середнє харчування: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "середнє+тренд",
    keywords: ["average", "середнє", "тренд", "калорії", "макроси"],
  },

  // ───── Кросмодульні (5) ───────────────────────────────────────────────
  {
    id: "morning_briefing",
    module: "cross",
    label: "Ранковий брифінг",
    progressLabel: "Збираю брифінг",
    shortLabel: "Брифінг",
    icon: "sun",
    description: "Огляд планів і пріоритетів на сьогодні.",
    examples: ["що на сьогодні", "ранковий брифінг"],
    prompt: "Що важливого на сьогодні? Дай короткий ранковий брифінг.",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 10,
    requiresOnline: true,
    keywords: ["день", "сьогодні", "огляд"],
  },
  {
    id: "daily_summary",
    module: "cross",
    label: "Підсумок дня",
    shortLabel: "Підсумок",
    icon: "bar-chart",
    description: "Звіт про зроблене за день по всіх модулях.",
    examples: ["підсумуй день", "щоденний звіт"],
    prompt: "Підсумуй мій день по фінансах, тренуваннях, звичках і харчуванню.",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 20,
    requiresOnline: true,
    keywords: ["підсумок", "звіт", "вечір"],
    serverTool: null,
  },
  {
    id: "weekly_summary",
    module: "cross",
    label: "Підсумок тижня",
    progressLabel: "Збираю підсумок тижня",
    icon: "calendar",
    description: "Звіт по всіх 4 модулях за тиждень.",
    examples: ["підсумуй тиждень", "тижневий звіт"],
    prompt:
      "Підсумуй мій тиждень по фінансах, тренуваннях, звичках і харчуванню.",
    requiresInput: false,
    requiresOnline: true,
    keywords: ["тиждень", "звіт"],
  },
  {
    id: "compare_weeks",
    module: "cross",
    label: "Порівняти тижні",
    progressLabel: "Порівнюю тижні",
    shortLabel: "Тижні",
    icon: "bar-chart",
    description:
      "Порівняти два тижні по 4 модулях: витрати, тренування, звички, калорії.",
    examples: [
      "порівняй цей тиждень з минулим",
      "як я провів тиждень порівняно з попереднім",
      "порівняй 17 і 16 тиждень 2026 року",
    ],
    prompt: "Порівняй цей тиждень з минулим по всіх модулях.",
    requiresInput: false,
    isQuickAction: true,
    quickActionPriority: 40,
    requiresOnline: true,
    keywords: ["тиждень", "порівняння", "аналіз"],
    aiHint: "YYYY-Www; default цей+минулий",
  },
  {
    id: "set_goal",
    module: "cross",
    label: "Поставити ціль",
    progressLabel: "Зберігаю норму калорій",
    icon: "flag",
    description: "Зберегти денну норму калорій у розділі Їжа.",
    examples: ["ціль: 2200 ккал на день", "став денну норму 1800 ккал"],
    prompt: "Поставити ціль: ",
    requiresInput: true,
    requiresOnline: true,
  },

  // ───── Аналітика (6) — окрема UI-група, фізично у crossModule.ts ──────
  {
    id: "spending_trend",
    module: "analytics",
    label: "Тренд витрат",
    progressLabel: "Рахую тренд витрат",
    icon: "trending-down",
    description: "Графік сумарних витрат за період.",
    examples: ["який тренд витрат за місяць", "витрати останні 3 міс"],
    prompt: "Покажи тренд витрат: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "category_breakdown",
    module: "analytics",
    label: "Розбивка по категоріях",
    progressLabel: "Рахую витрати за категоріями",
    icon: "pie-chart",
    description: "Показати діаграмою, на які категорії пішли витрати.",
    examples: ["розбий витрати по категоріях", "топ категорії квітня"],
    prompt: "Розбий витрати по категоріях: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "weight_chart",
    module: "analytics",
    label: "Графік ваги",
    progressLabel: "Дивлюсь динаміку ваги",
    icon: "trending-up",
    description: "Динаміка ваги тіла за період.",
    examples: ["покажи вагу за 3 місяці", "графік ваги з січня"],
    prompt: "Покажи графік ваги: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "habit_trend",
    module: "analytics",
    label: "Тренд звичок",
    progressLabel: "Рахую тренд звичок",
    icon: "activity",
    description:
      "Показати, скільки звичок виконано за тиждень чи місяць і де обірвалась серія.",
    examples: [
      "який тренд по звичках за місяць",
      "серія днів за останні 30 днів",
    ],
    prompt: "Покажи тренд звичок за період: ",
    requiresInput: true,
    requiresOnline: true,
    keywords: ["streak", "habit", "тренд"],
  },
  {
    id: "detect_anomalies",
    module: "analytics",
    label: "Аномалії",
    progressLabel: "Шукаю незвичні дні",
    icon: "alert-triangle",
    description: "Знайти нетипові витрати, пропуски, скачки ваги.",
    examples: ["знайди аномалії за місяць", "що дивне в моїх витратах"],
    prompt: "Знайди аномалії за: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "get_daily_series",
    module: "analytics",
    label: "Звʼязки між метриками",
    progressLabel: "Збираю дані по днях",
    shortLabel: "Кореляції",
    icon: "activity",
    description:
      "Зіставити день за днем дві речі з різних розділів, наприклад витрати й тренування або вагу й калорії, і показати, чи вони змінюються разом.",
    examples: [
      "чи повʼязані мої витрати з тренуваннями",
      "вага корелює з калоріями?",
      "у дні коли роблю звички, їм більше білка?",
    ],
    prompt: "Проаналізуй звʼязок між: ",
    requiresInput: true,
    requiresOnline: true,
    aiHint: "1-6 метрик, кореляція кодом",
  },

  // ───── Утиліти (5) ────────────────────────────────────────────────────
  {
    id: "calculate_1rm",
    module: "utility",
    label: "Розрахунок максимуму",
    progressLabel: "Рахую 1RM",
    icon: "calculator",
    description: "Порахувати максимум на 1 повторення з робочого підходу.",
    examples: ["1rm з жиму 80 на 8", "максимум присіду з 100 на 5"],
    prompt: "Порахуй 1RM: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "convert_units",
    module: "utility",
    label: "Конвертер одиниць",
    progressLabel: "Перераховую одиниці",
    icon: "shuffle",
    description: "Перевести грами / кг, кал / кДж, унції / мл.",
    examples: ["скільки 200 г у фунтах", "10 oz у грамах"],
    prompt: "Конвертуй: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "save_note",
    module: "utility",
    label: "Зберегти нотатку",
    progressLabel: "Зберігаю нотатку",
    icon: "bookmark",
    description: "Записати швидку нотатку поза розділами.",
    examples: ["запиши: лікар у вівторок 10:00"],
    prompt: "Запиши нотатку: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "list_notes",
    module: "utility",
    label: "Мої нотатки",
    progressLabel: "Дивлюсь нотатки",
    icon: "list",
    description: "Показати всі збережені нотатки.",
    examples: ["мої нотатки", "що я записував"],
    prompt: "Покажи мої нотатки.",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "delete_note",
    module: "utility",
    label: "Видалити нотатку",
    progressLabel: "Видаляю нотатку",
    icon: "trash",
    description: "Видалити нотатку зі списку (можна скасувати).",
    examples: ["видали нотатку про лікаря"],
    prompt: "Видали нотатку: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "notification_settings",
    module: "utility",
    label: "Нагадування",
    progressLabel: "Дивлюсь нагадування",
    icon: "bell",
    description: "Показати або перемкнути нагадування про звички й їжу.",
    examples: ["вимкни нагадування про звички", "які в мене нагадування"],
    prompt: "Які в мене нагадування?",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "undo_last_action",
    module: "utility",
    label: "Скасувати останнє",
    progressLabel: "Скасовую останню дію",
    icon: "refresh-cw",
    description:
      "Відкотити останню дію, яку асистент виконав у цьому чаті (за останні 15 хвилин).",
    examples: ["скасуй останнє", "ой, не те, відміни"],
    prompt: "Скасуй останню дію.",
    requiresInput: false,
    // Мутує, тож чат питає згоду, окрім прямого прохання скасувати.
    risky: true,
    requiresOnline: true,
    aiHint: "відкат останньої дії чату",
  },
  {
    id: "set_one_time_reminder",
    module: "utility",
    label: "Разове нагадування",
    progressLabel: "Ставлю нагадування",
    icon: "bell",
    description:
      "Поставити одне нагадування на певний день і час, без привʼязки до звички.",
    examples: [
      "нагадай у п'ятницю о 18:00 сплатити оренду",
      "нагадай завтра о 9 подзвонити лікарю",
    ],
    prompt: "Нагадай: ",
    requiresInput: true,
    // Пуш із довільним текстом у майбутньому: чат питає згоду (TOOL_RISK).
    risky: true,
    requiresOnline: true,
    aiHint: "разове, з датою",
  },
  {
    id: "one_time_reminders",
    module: "utility",
    label: "Заплановані нагадування",
    progressLabel: "Дивлюсь нагадування",
    icon: "bell",
    description:
      "Показати заплановані разові нагадування або скасувати одне з них.",
    examples: [
      "які в мене заплановані нагадування",
      "скасуй нагадування про оренду",
    ],
    prompt: "Які в мене заплановані нагадування?",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "export_module_data",
    module: "utility",
    label: "Експорт даних",
    progressLabel: "Готую експорт даних",
    icon: "download",
    description: "Вивантажити дані розділу у файл CSV або JSON.",
    examples: ["експортуй дані Фініка в csv", "вивантаж тренування в json"],
    prompt: "Експортуй дані: ",
    requiresInput: true,
    // Віддає сирий JSON модуля в чат: чат питає згоду (B21/B23).
    risky: true,
    requiresOnline: true,
  },

  // ───── Памʼять (4) ────────────────────────────────────────────────────
  {
    id: "remember",
    module: "memory",
    label: "Запамʼятати факт",
    progressLabel: "Запамʼятовую",
    icon: "brain",
    description: "Зафіксувати інформацію про себе (алергії, цілі, обмеження).",
    examples: [
      "запамʼятай: алергія на горіхи",
      "ціль: схуднути до 75 кг",
      "не їм після 20:00",
    ],
    prompt: "Запамʼятай: ",
    requiresInput: true,
    // Memory Bank підмішується в промпт назад: чат питає згоду (B21/B22).
    risky: true,
    requiresOnline: true,
  },
  {
    id: "forget",
    module: "memory",
    label: "Забути факт",
    progressLabel: "Видаляю факт з памʼяті",
    icon: "x-circle",
    description: "Прибрати факт із памʼяті асистента.",
    examples: ["забудь що в мене алергія на горіхи", "видали факт про каву"],
    prompt: "Забудь: ",
    requiresInput: true,
    risky: true,
    requiresOnline: true,
  },
  {
    id: "my_profile",
    module: "memory",
    label: "Мій профіль",
    progressLabel: "Дивлюсь профіль",
    icon: "user",
    description: "Показати все, що асистент про тебе знає.",
    examples: ["що ти про мене знаєш", "покажи мій профіль"],
    prompt: "Що ти про мене запамʼятав?",
    requiresInput: false,
    requiresOnline: true,
  },
  {
    id: "set_profile",
    module: "memory",
    label: "Біометрія профілю",
    progressLabel: "Записую профіль",
    icon: "user",
    description: "Записати зріст, дату народження, стать чи рівень активності.",
    examples: ["мій зріст 182", "я народився 3 травня 1990"],
    prompt: "Запиши в профіль: ",
    requiresInput: true,
    requiresOnline: true,
  },
  {
    id: "recall_memory",
    module: "memory",
    label: "Пошук у памʼяті",
    progressLabel: "Шукаю в памʼяті",
    shortLabel: "Згадати",
    icon: "search",
    description:
      "Знайти в памʼяті асистента тижневі підсумки й факти про тебе за змістом, навіть якщо слова інші.",
    examples: [
      "що ти знаєш про мої цілі",
      "нагадай підсумок минулого тижня",
      "що я розповідав про сон",
    ],
    prompt: "Знайди в памʼяті: ",
    requiresInput: true,
    requiresOnline: true,
    keywords: ["recall", "search", "memory", "семантичний"],
  },
];

/**
 * «Новинка»-вікно (у днях) для {@link isRecentCapability}. Той самий
 * порядок величини, що й `WhatsNewModal`, з тим самим обґрунтуванням —
 * достатньо, щоб рядок помітили, замало, щоб бейдж набриднув.
 */
export const ASSISTANT_CAPABILITY_NEW_WINDOW_DAYS = 30;

/**
 * `true`, якщо `since` (календарна `YYYY-MM-DD`, Kyiv-режим — це дата
 * релізу можливості, спільна для всіх користувачів, а не персональна доба
 * за ADR-0078) молодша за {@link ASSISTANT_CAPABILITY_NEW_WINDOW_DAYS} днів
 * від `now`.
 *
 * Замінює колишній ручний `isNew: boolean`: той не мав TTL і знімався
 * тільки руками (founder-ux-review round 2, O3). Порожній/некоректний
 * `since` = "ніколи не новинка", а не "завжди новинка" — щоб забутий
 * запис мовчки не висів вічно.
 */
export function isRecentCapability(
  since: string | undefined,
  now: Date | number = Date.now(),
): boolean {
  if (!since) return false;
  const sinceMs = Date.parse(since);
  if (Number.isNaN(sinceMs)) return false;
  const nowMs = typeof now === "number" ? now : now.getTime();
  const daysSince = kyivCalendarDaysBetween(nowMs, sinceMs);
  return daysSince >= 0 && daysSince < ASSISTANT_CAPABILITY_NEW_WINDOW_DAYS;
}

/**
 * Resolve the server tool name for a capability.
 * - `null` ⇒ prompt-only capability (no backing tool).
 * - `string` ⇒ explicit override.
 * - default ⇒ capability `id` is used as the tool name.
 */
export function getCapabilityServerTool(c: AssistantCapability): string | null {
  if (c.serverTool === null) return null;
  return c.serverTool ?? c.id;
}

/**
 * Модуль, до якого належить серверний tool, за іменем інструмента.
 *
 * Джерело — той самий `ASSISTANT_CAPABILITIES`, що вже синхронізується з
 * `apps/server/src/modules/chat/toolDefs/`. Окрема мапа «tool → модуль» тут
 * НЕ заводиться свідомо: другий список розійшовся б із першим при наступній
 * зміні реєстру, і саме ця хвороба дала знахідки B37 і B38.
 *
 * Повертає `"unknown"` для невідомого імені: викликач — телеметрія, і
 * зронити подію через незнайомий tool гірше, ніж записати її з чесною
 * міткою. Той самий принцип, що в `safeName()` у `toolOutputWrapping.ts`.
 */
export function getToolModule(toolName: string): CapabilityModule | "unknown" {
  const hit = ASSISTANT_CAPABILITIES.find(
    (c) => getCapabilityServerTool(c) === toolName,
  );
  return hit?.module ?? "unknown";
}

/**
 * Людський підпис кроку («Шукаю операцію») за іменем серверного інструмента,
 * для бульбашки очікування чату під час виконання (С-1 (б)). Джерело той
 * самий каталог, що й {@link getToolModule}, з тієї ж причини: другий
 * словник «tool → підпис» розійшовся б із реєстром. Невідоме імʼя дає `null`:
 * краще нейтральний підпис, ніж вигаданий крок.
 */
export function getToolProgressLabel(toolName: string): string | null {
  if (!toolName) return null;
  const hit = ASSISTANT_CAPABILITIES.find(
    (c) => getCapabilityServerTool(c) === toolName && c.progressLabel,
  );
  return hit?.progressLabel ?? null;
}

/**
 * Capabilities surfaced as quick-action chips below the chat input.
 * Sorted by `quickActionPriority` ascending. Module-aware sorting (e.g. by
 * active module) is applied by the consumer.
 */
export function getQuickActionCapabilities(): readonly AssistantCapability[] {
  return [...ASSISTANT_CAPABILITIES]
    .filter((c) => c.isQuickAction === true)
    .sort(
      (a, b) => (a.quickActionPriority ?? 999) - (b.quickActionPriority ?? 999),
    );
}

/**
 * Modules that have a dedicated UI surface (URL hash, navigation tab).
 * Cross-module / analytics / utility / memory chips collapse onto the
 * generic "hub" bucket for the chip UI.
 */
const HUB_LIKE_MODULES: ReadonlySet<CapabilityModule> = new Set([
  "cross",
  "analytics",
  "utility",
  "memory",
]);

/** Whether a module is module-specific (i.e. not hub-like). */
function isDomainModule(m: CapabilityModule): boolean {
  return !HUB_LIKE_MODULES.has(m);
}

/**
 * `prompt` ending in `": "` ⇒ incomplete: caller should prefill the input
 * instead of auto-sending. Mirrors the `requiresInput` flag but works on
 * arbitrary strings (e.g. legacy presets).
 */
export function isIncompletePrompt(prompt: string): boolean {
  return /:\s$/.test(prompt);
}

/**
 * Sort: active module first, then hub-like (cross/analytics/utility/memory),
 * then remaining domain modules. Within a group by `quickActionPriority`
 * ascending; stable.
 */
export function sortQuickActionsForModule(
  actions: readonly AssistantCapability[],
  activeModule: CapabilityModule | null,
): AssistantCapability[] {
  const groupRank = (m: CapabilityModule): number => {
    if (activeModule && m === activeModule) return 0;
    if (HUB_LIKE_MODULES.has(m)) return 1;
    return 2;
  };
  return actions
    .map((a, idx) => ({ a, idx }))
    .sort((x, y) => {
      const dg = groupRank(x.a.module) - groupRank(y.a.module);
      if (dg !== 0) return dg;
      const dp =
        (x.a.quickActionPriority ?? 999) - (y.a.quickActionPriority ?? 999);
      if (dp !== 0) return dp;
      return x.idx - y.idx;
    })
    .map(({ a }) => a);
}

/** Top N quick-action chips after sorting; the rest go under the "Ще" toggle. */
export function pickTopQuickActions(
  actions: readonly AssistantCapability[],
  activeModule: CapabilityModule | null,
  limit = 6,
): AssistantCapability[] {
  return sortQuickActionsForModule(actions, activeModule).slice(0, limit);
}

/** Whether a capability's chip should be styled as "active". */
export function isActiveQuickActionModule(
  capability: AssistantCapability,
  activeModule: CapabilityModule | null,
): boolean {
  return (
    activeModule !== null &&
    capability.module === activeModule &&
    isDomainModule(activeModule)
  );
}

/** Group capabilities by module preserving CAPABILITY_MODULE_ORDER. */
export function groupCapabilitiesByModule(
  caps: readonly AssistantCapability[] = ASSISTANT_CAPABILITIES,
): Array<{ module: CapabilityModule; capabilities: AssistantCapability[] }> {
  const groups = new Map<CapabilityModule, AssistantCapability[]>();
  for (const c of caps) {
    const list = groups.get(c.module) ?? [];
    list.push(c);
    groups.set(c.module, list);
  }
  return CAPABILITY_MODULE_ORDER.filter((m) => groups.has(m)).map((m) => ({
    module: m,
    capabilities: groups.get(m)!,
  }));
}

/** Plain-text search across label / shortLabel / description / examples / keywords. */
export function searchCapabilities(query: string): AssistantCapability[] {
  // Згортаємо апостроф з обох боків (канон §1.10): запит людина набирає
  // тією клавіатурою, що має, а `keywords` тут канонічні. Без цього
  // «обʼєм» не знаходив би картку, підписану «обʼєм».
  const q = foldApostrophes(query.trim().toLowerCase());
  if (!q) return [...ASSISTANT_CAPABILITIES];
  return ASSISTANT_CAPABILITIES.filter((c) => {
    const haystack = [
      c.label,
      c.shortLabel ?? "",
      c.description,
      ...c.examples,
      ...(c.keywords ?? []),
      c.module,
    ]
      .join(" ")
      .toLowerCase();
    return foldApostrophes(haystack).includes(q);
  });
}
