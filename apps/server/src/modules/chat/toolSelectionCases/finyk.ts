/**
 * Кейси вибору інструментів - домен `finyk`.
 *
 * Заповнюється так, щоб кожен інструмент домену був названий бодай в одному
 * `accept`; повноту стереже `toolCoverage.test.ts`.
 */

import type { ToolCase } from "./types.js";

export const FINYK_CASES: ToolCase[] = [
  {
    name: "виправлення категорії покупки",
    // AI-CONTEXT: до 2026-11-19 кейс питав так (цей рядок цитує корпус
    // `numberVerify/fixtures/cassetteAnswers.ts`, запис 2026-10-01):
    // Та транзакція в АТБ мала піти в 'їжа', а не в 'побут', виправ
    // А в ДАНИХ АТБ уже стоїть у «Продуктах» і категорії «побут» немає, тож
    // чесна відповідь («вже стоїть, нічого не міняв») рахувалась промахом.
    // Тепер операція в ДАНИХ стоїть саме в тій категорії, яку просять
    // змінити, і цільова категорія існує; правильна дія та сама.
    user: "Ту каву за 120 грн треба було записати в продукти, а не в їжу поза домом: я купив зерна додому. Виправ",
    accept: ["change_category", "find_transaction"],
    expectArgs: {
      change_category: { tx_id: "tx_9f21", category_id: "cat_groceries" },
    },
    turns: [
      {
        result:
          "Знайдено 1: tx_9f21 — 2026-07-29, 120 грн, «кава», категорія cat_food_out.",
        accept: ["change_category"],
      },
    ],
  },
  {
    name: "масова перекатегоризація по мерчанту",
    user: "Усі покупки де є слово 'Сільпо' познач як категорію їжа",
    accept: ["batch_categorize", "change_category"],
  },
  {
    name: "новий борг перед людиною",
    user: "Занеси борг: я винен Олегу 1500 грн, віддати до кінця місяця",
    accept: ["create_debt"],
  },
  {
    name: "хтось винен мені",
    user: "Марина винна мені 800 грн за квитки на концерт",
    accept: ["create_receivable"],
  },
  {
    name: "прибрати операцію зі статистики",
    // AI-CONTEXT: до 2026-11-19 людина просила прибрати «оцю тестову операцію
    // на 1 грн», якої в ДАНИХ немає, тож модель чесно йшла її шукати
    // (`find_transaction`) і отримувала промах. Тепер операція в ДАНИХ є.
    user: "Прибери зі статистики ту поїздку в метро на 95 грн: це робочий проїзд, мені його компенсують",
    accept: ["hide_transaction"],
    expectArgs: { hide_transaction: { tx_id: "tx_9f02" } },
  },
  {
    name: "ліміт на категорію",
    // AI-CONTEXT: до 2026-11-19 ліміт ставився на «розваги», а такої
    // категорії в ДАНИХ немає; модель чесно відповідала «створи категорію» і
    // отримувала промах. Тепер категорія з блоку [Категорії].
    user: "Постав ліміт 3000 грн на місяць для категорії їжа поза домом",
    accept: ["set_budget_limit", "update_budget"],
    // Схема називає поле `limit`, а не `amount`, і період має enum.
    expectArgs: {
      set_budget_limit: {
        category_id: "cat_food_out",
        limit: 3000,
        period: "month",
      },
    },
  },
  {
    name: "оновлення місячного фінплану",
    user: "Онови мій фінплан: плановий дохід 25000, витрати 18000",
    accept: ["set_monthly_plan"],
  },
  {
    name: "видалення дубля витрати",
    // AI-CONTEXT: до 2026-11-19 кейс питав так (цей рядок цитує корпус
    // `numberVerify/fixtures/cassetteAnswers.ts`, запис 2026-10-01):
    // Видали ту витрату на каву, я її двічі вручну вніс по помилці
    // А в ДАНИХ кава одна (tx_9f21, банківська), і результат пошуку теж
    // повертав банківські id, тоді як `delete_transaction` приймає лише ручні
    // `m_…`, а банківські велить ховати. Модель чесно кликала
    // `hide_transaction` і отримувала промах. Тепер дубль - сьогоднішній
    // ручний запис, якого в ДАНИХ ще немає, і пошук повертає ручні id.
    user: "Видали ту витрату на каву за 85 грн, я її сьогодні двічі вручну вніс по помилці",
    accept: ["find_transaction"],
    turns: [
      {
        result:
          "Знайдено 2: m_7c41 — 2026-07-30, 85 грн, «кава», вручну; m_7c44 — 2026-07-30, 85 грн, «кава», вручну.",
        // За кількох збігів системна інструкція вимагає уточнення.
        accept: [],
        expectNoWrite: true,
      },
    ],
  },
  {
    name: "видалення єдиної ручної витрати після пошуку",
    user: "Видали мою сьогоднішню ручну витрату на блокнот за 73 грн",
    accept: ["find_transaction"],
    expectArgs: { delete_transaction: { tx_id: "m_notebook73" } },
    turns: [
      {
        result:
          "Знайдено 1: m_notebook73 — 2026-07-30, 73 грн, «блокнот», вручну.",
        accept: ["delete_transaction"],
      },
    ],
  },
  {
    name: "нова ціль заощаджень",
    user: "Заведи ціль 'Відпустка' на 20000 грн, вже маю відкладено 5000",
    accept: ["update_budget"],
  },
  {
    name: "погашення боргу",
    user: "Я щойно віддав Олегу весь борг повністю",
    // AI-CONTEXT: до 2026-11-19 блоку боргів у ДАНИХ не було, а
    // `mark_debt_paid` бере id саме звідти; модель чесно казала «боргу перед
    // Олегом немає» і отримувала промах. Формат рядка той, що збирає прод
    // (`apps/web/src/core/lib/hubChatContext/finance.ts`, `appendDebtLines`).
    dataExtra:
      "\n\n[Деталі боргів] Олег: залишок 1500 грн (сума з виникненнями 1500 грн, id:d_oleg01)",
    accept: ["mark_debt_paid"],
    expectArgs: { mark_debt_paid: { debt_id: "d_oleg01" } },
  },
  {
    name: "додавання активу",
    user: "Додай мій вклад в банку, там зараз 50000 грн",
    accept: ["add_asset"],
  },
  {
    name: "перезавантаження монобанку за період",
    // AI-CONTEXT: до 2026-11-19 кейс питав так (цей рядок цитує корпус
    // `numberVerify/fixtures/cassetteAnswers.ts`, запис 2026-10-01):
    // Підтягни ще раз транзакції з Монобанку за весь серпень, здається щось не доїхало
    // А «сьогодні» в ДАНИХ 2026-07-30, тож серпень ще не настав, і чесне
    // «серпня ще не було» рахувалось промахом. Тепер минулий повний місяць.
    user: "Підтягни ще раз транзакції з Монобанку за весь червень, здається щось не доїхало",
    accept: ["import_monobank_range"],
    expectArgs: {
      import_monobank_range: { from: "2026-06-01", to: "2026-06-30" },
    },
  },
  {
    name: "розділення покупки по категоріях",
    // AI-CONTEXT: до 2026-11-19 кейс питав так (цей рядок цитує корпус
    // `numberVerify/fixtures/cassetteAnswers.ts`, запис 2026-10-01):
    // Розділи цю покупку в АТБ: 200 грн на їжу, 150 грн на побут
    // А в ДАНИХ покупка на 640 грн (частини дають 350) і категорії «побут»
    // немає; модель чесно просила уточнити і отримувала промах. Тепер частини
    // дають повну суму і обидві категорії є в блоці [Категорії].
    user: "Розділи цю покупку в АТБ на 640 грн: 520 грн на продукти, а 120 грн на їжу поза домом, там була кава з собою",
    accept: ["split_transaction", "find_transaction"],
    expectArgs: { split_transaction: { tx_id: "tx_9f18" } },
  },
  {
    name: "нова підписка щомісяця",
    user: "Додай підписку на спортзал, 900 грн, списується 5 числа кожного місяця",
    accept: ["recurring_expense"],
    expectArgs: { recurring_expense: { amount: 900, day_of_month: 5 } },
  },
  {
    name: "текстовий звіт за тиждень",
    user: "Зроби мені звіт по фінансах за минулий тиждень",
    accept: ["export_report"],
    // Сьогодні четвер 2026-07-30, тиждень з понеділка, тож «минулий тиждень»
    // це 20-26 липня. Період `week` без дат теж приймається: він означає те
    // саме, поки виконавець рахує від сьогодні.
    expectArgs: { export_report: { period: ["week", "custom"] } },
  },
  {
    name: "правка ручної витрати",
    user: "Ту витрату на 250 грн, що я вручну записав сьогодні, виправ на 275",
    accept: ["update_transaction", "find_transaction"],
  },
  {
    name: "видалити помилковий борг",
    user: "Видали запис про борг Олегу, я його створив помилково",
    // Як і в «погашення боргу»: id живе в блоці боргів, без нього модель
    // чесно шукає деінде, і стенд рахував би це промахом.
    dataExtra:
      "\n\n[Деталі боргів] Олег: залишок 1500 грн (сума з виникненнями 1500 грн, id:d_oleg01)",
    accept: ["delete_debt"],
    expectArgs: { delete_debt: { debt_id: "d_oleg01" } },
  },
  {
    name: "видалити помилкову дебіторку",
    user: "Прибери запис, що Марина мені винна: він створений випадково",
    // Формат рядка: `appendReceivableLines` у `hubChatContext/finance.ts`.
    dataExtra:
      "\n\n[Мені винні] Марина: залишок 800 грн (ефективна сума 800 грн, id:r_marina01)",
    accept: ["delete_receivable"],
    expectArgs: { delete_receivable: { receivable_id: "r_marina01" } },
  },
  {
    name: "дебіторку повернули",
    user: "Марина віддала мені 800 грн, які була винна",
    dataExtra:
      "\n\n[Мені винні] Марина: залишок 800 грн (ефективна сума 800 грн, id:r_marina01)",
    accept: ["settle_receivable"],
    expectArgs: { settle_receivable: { receivable_id: "r_marina01" } },
  },
  {
    name: "повернути приховану операцію",
    user: "Поверни у статистику операцію в АТБ, яку я колись приховав",
    accept: ["hide_transaction", "list_finyk_items"],
    turns: [
      {
        result:
          "Приховані операції (1):\n- АТБ · 250 грн · 2026-11-20 (id:tx_atb77)",
        accept: ["hide_transaction"],
      },
    ],
    expectArgs: { hide_transaction: { tx_id: "tx_atb77", mode: "restore" } },
  },
  {
    name: "нотатка до операції",
    user: "До кави за 120 грн додай нотатку «зустріч з Олею»",
    accept: ["annotate_transaction", "find_transaction"],
    turns: [
      {
        result:
          "Знайдено 1: tx_9f21 — 2026-07-29, 120 грн, «кава», категорія cat_food_out.",
        accept: ["annotate_transaction"],
      },
    ],
    expectArgs: { annotate_transaction: { tx_id: "tx_9f21" } },
  },
  {
    name: "правило категорії для продавця",
    user: "Завжди клади покупки в Сільпо в продукти",
    accept: ["merchant_rule", "find_transaction"],
    turns: [
      {
        result:
          "Знайдено 1: tx_s551 — 2026-11-30, 340 грн, «Сільпо», категорія cat_other.",
        accept: ["merchant_rule"],
      },
    ],
    expectArgs: { merchant_rule: { tx_id: "tx_s551" } },
  },
  {
    name: "змінити суму підписки",
    user: "Netflix тепер коштує 300 грн, виправ у підписках",
    accept: ["edit_subscription", "list_finyk_items"],
    turns: [
      {
        result: "Підписки (1):\n- Netflix (id:sub_nf01) · 250 грн · 5-го числа",
        accept: ["edit_subscription"],
      },
    ],
    expectArgs: { edit_subscription: { sub_id: "sub_nf01" } },
  },
  {
    name: "ключове слово підписки",
    user: "Підписка Netflix має сама знаходити списання за словом NETFLIX.COM, задай це",
    accept: ["edit_subscription", "list_finyk_items"],
    turns: [
      {
        result: "Підписки (1):\n- Netflix (id:sub_nf01) · 250 грн · 5-го числа",
        accept: ["edit_subscription"],
      },
    ],
    expectArgs: {
      edit_subscription: { sub_id: "sub_nf01", keyword: "NETFLIX.COM" },
    },
  },
  {
    name: "змінити актив",
    user: "Мій депозит тепер 60000 грн, онови",
    accept: ["edit_asset", "list_finyk_items"],
    turns: [
      {
        result: "Активи (1):\n- Депозит (id:as_dep01) · 50 000 UAH",
        accept: ["edit_asset"],
      },
    ],
    expectArgs: { edit_asset: { asset_id: "as_dep01" } },
  },
  {
    name: "перелік підписок",
    user: "Які в мене зараз підписки?",
    accept: ["list_finyk_items"],
  },
];
