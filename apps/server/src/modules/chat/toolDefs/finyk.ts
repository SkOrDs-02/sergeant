import type { AnthropicTool } from "./types.js";

export const FINYK_TOOLS: AnthropicTool[] = [
  {
    name: "change_category",
    description:
      "Змінити категорію операції. Використовуй коли користувач просить перенести операцію в іншу категорію.",
    input_schema: {
      type: "object",
      properties: {
        tx_id: {
          type: "string",
          description: "ID операції з блоку [Останні операції]",
        },
        category_id: {
          type: "string",
          description: "ID категорії з блоку [Категорії]",
        },
      },
      required: ["tx_id", "category_id"],
    },
  },
  {
    name: "find_transaction",
    description:
      "Знайти операції у Фініку за описом/мерчантом, сумою або датою. Використовуй перед категоризацією, коли користувач каже 'знайди покупку в АТБ' або 'операція на 450 грн позавчора'. Не змінює дані.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Текст для пошуку в описі, мерчанті, категорії або id операції",
        },
        amount: {
          type: "number",
          description: "Сума у грн для пошуку (опційно)",
        },
        amount_tolerance: {
          type: "number",
          description:
            "Допуск для amount у грн (опційно, за замовчуванням 0.01)",
        },
        date_from: {
          type: "string",
          description: "Початкова дата YYYY-MM-DD (опційно)",
        },
        date_to: {
          type: "string",
          description: "Кінцева дата YYYY-MM-DD (опційно)",
        },
        limit: {
          type: "number",
          description: "Максимум результатів, 1-10 (опційно, default 5)",
        },
      },
    },
  },
  {
    name: "batch_categorize",
    description:
      "Масово змінити категорію операцій за текстовим патерном і фільтрами. За замовчуванням dry_run=true — спершу показує preview без запису. Виконуй з dry_run=false тільки коли користувач підтвердив застосування.",
    input_schema: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description:
            "Текстовий патерн для опису/мерчанта/category/id (напр. 'Сільпо')",
        },
        category_id: {
          type: "string",
          description: "Цільовий id категорії з блоку [Категорії]",
        },
        dry_run: {
          type: "boolean",
          description:
            "true — лише preview без запису; false — застосувати зміни. Default true",
        },
        amount: {
          type: "number",
          description: "Опційний фільтр суми у грн",
        },
        amount_tolerance: {
          type: "number",
          description:
            "Допуск для amount у грн (опційно, за замовчуванням 0.01)",
        },
        date_from: {
          type: "string",
          description: "Початкова дата YYYY-MM-DD (опційно)",
        },
        date_to: {
          type: "string",
          description: "Кінцева дата YYYY-MM-DD (опційно)",
        },
        limit: {
          type: "number",
          description: "Максимум операцій для preview/apply, 1-50 (default 20)",
        },
      },
      required: ["pattern", "category_id"],
    },
  },
  {
    name: "create_debt",
    description: "Створити новий борг (я винен комусь).",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва боргу або кому винен" },
        amount: { type: "number", description: "Сума боргу в грн" },
        due_date: {
          type: "string",
          description: "Дата погашення YYYY-MM-DD (опціонально)",
        },
        emoji: {
          type: "string",
          description:
            "Іконка боргу (опціонально). Не передавай emoji — клієнт малює іконки дизайн-системи.",
        },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "delete_debt",
    description:
      "Видалити запис боргу (помилково створений). Платежі лишаються у витратах. Не для погашення: тоді mark_debt_paid.",
    input_schema: {
      type: "object",
      properties: {
        debt_id: {
          type: "string",
          description: "ID боргу з блоку [Деталі боргів]",
        },
      },
      required: ["debt_id"],
    },
  },
  {
    name: "delete_receivable",
    description:
      "Видалити запис дебіторки (помилково створений). Не для повернення грошей: тоді settle_receivable.",
    input_schema: {
      type: "object",
      properties: {
        receivable_id: {
          type: "string",
          description: "ID дебіторки з блоку [Мені винні]",
        },
      },
      required: ["receivable_id"],
    },
  },
  {
    name: "settle_receivable",
    description:
      "Записати, що мені повернули гроші по дебіторці (повністю чи частково): створює ручний дохід і привʼязує до запису. Без суми закриває залишок.",
    input_schema: {
      type: "object",
      properties: {
        receivable_id: {
          type: "string",
          description: "ID дебіторки з блоку [Мені винні]",
        },
        amount: { type: "number", description: "Сума в грн (опційно)" },
        note: { type: "string", description: "Нотатка (опційно)" },
      },
      required: ["receivable_id"],
    },
  },
  {
    name: "create_receivable",
    description: "Додати дебіторку (мені хтось винен).",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Хто винен" },
        amount: { type: "number", description: "Сума в грн" },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "hide_transaction",
    description:
      "Приховати операцію зі статистики, не видаляючи її. Для банківських (Монобанк) операцій, які видалити не можна, і коли людина прямо просить прибрати операцію зі статистики чи звітів. Ручний запис (позначка «вручну», або id з результату create_transaction) на прохання «видали» не ховай — для нього delete_transaction.",
    input_schema: {
      type: "object",
      properties: {
        tx_id: { type: "string", description: "ID операції" },
        mode: {
          type: "string",
          enum: ["hide", "exclude", "restore"],
          description:
            "hide (за замовчуванням) приховує; exclude лише не рахує в статистиці; restore повертає приховану чи виключену операцію",
        },
      },
      required: ["tx_id"],
    },
  },
  {
    name: "set_budget_limit",
    description: "Встановити або змінити ліміт бюджету для категорії.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        category_id: { type: "string", description: "ID категорії" },
        limit: { type: "number", description: "Сума ліміту в грн" },
        period: {
          type: "string",
          enum: ["month", "week", "one_time"],
          description: "Період: місяць, тиждень або одноразово",
        },
      },
      required: ["category_id", "limit", "period"],
    },
  },
  {
    name: "set_monthly_plan",
    description:
      "Задати або оновити місячний фінплан (планові дохід, витрати, заощадження у грн/міс). Можна передати лише ті поля, які змінюються.",
    input_schema: {
      type: "object",
      properties: {
        income: {
          type: "number",
          description: "Плановий дохід грн/міс (опційно)",
        },
        expense: {
          type: "number",
          description: "Планові витрати грн/міс (опційно)",
        },
        savings: {
          type: "number",
          description: "Планові заощадження грн/міс (опційно)",
        },
      },
    },
  },
  {
    name: "create_transaction",
    description:
      "Записати ручну витрату або дохід у Фінік. Використовуй коли користувач повідомляє що витратив/отримав кошти (напр. 'я витратив 200 грн на каву', 'запиши дохід 5000 грн').",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          description:
            "'expense' (витрата) або 'income' (дохід). Default: expense.",
        },
        amount: {
          type: "number",
          description: "Сума в грн (завжди додатнє число)",
        },
        category: {
          type: "string",
          description:
            "Категорія: або id канонічної категорії (food, transport, restaurant, subscriptions, health тощо) з блоку [Категорії], або підпис manual-категорії (напр. 'їжа', 'транспорт'). Для доходу можна лишити порожнім.",
        },
        description: {
          type: "string",
          description: "Короткий опис / мерчант (опційно)",
        },
        date: {
          type: "string",
          description:
            "Дата YYYY-MM-DD (опційно, за замовчуванням — сьогодні). Якщо людина назвала час — YYYY-MM-DDTHH:MM; час сам не вигадуй.",
        },
      },
      required: ["amount"],
    },
  },
  {
    name: "delete_transaction",
    description:
      "Видалити ручну операцію з Фініка — запис, який людина внесла сама (форма або create_transaction). Викликай лише для однозначно вибраного запису. Якщо find_transaction повернув кілька збігів, навіть два однакові дублікати, не обирай id сам і не викликай інструмент. Спершу запитай людину, який запис видалити. Ручний запис — це id з результату create_transaction або рядок із позначкою «вручну» у find_transaction чи блоці [Останні операції]; формат id буває будь-який (m_…, mx_…, UUID), тож не визначай його за префіксом. Банківську (Монобанк) операцію видалити не можна — для неї hide_transaction. Ідемпотентно: якщо операції немає — повертає відповідне повідомлення.",
    input_schema: {
      type: "object",
      properties: {
        tx_id: {
          type: "string",
          description:
            "ID ручної операції, як у результаті create_transaction чи find_transaction",
        },
      },
      required: ["tx_id"],
    },
  },
  {
    name: "update_transaction",
    description:
      "Змінити ручну операцію Фініка: суму, опис, дату чи категорію (хоч одне поле). Лише записи з форми чи create_transaction; банківські не редагуються (для них change_category, split_transaction, hide_transaction).",
    input_schema: {
      type: "object",
      properties: {
        tx_id: { type: "string", description: "ID ручної операції" },
        amount: { type: "number", description: "Нова сума в грн" },
        description: { type: "string", description: "Новий опис" },
        date: { type: "string", description: "Нова дата YYYY-MM-DD" },
        category: { type: "string", description: "ID нової категорії" },
      },
      required: ["tx_id"],
    },
  },
  {
    name: "update_budget",
    description:
      "Оновити або створити бюджет: або ліміт на категорію (scope='limit'), або ціль заощаджень (scope='goal'). Для ліміту потрібні category_id + limit. Для цілі — name + target_amount, опціонально saved_amount. Ідемпотентно (upsert).",
    input_schema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          description:
            "'limit' — ліміт витрат на категорію; 'goal' — ціль заощаджень",
        },
        category_id: {
          type: "string",
          description: "Для scope='limit': id категорії з блоку [Категорії]",
        },
        limit: {
          type: "number",
          description: "Для scope='limit': сума ліміту грн/міс",
        },
        name: {
          type: "string",
          description: "Для scope='goal': назва цілі (напр. 'Відпустка')",
        },
        target_amount: {
          type: "number",
          description: "Для scope='goal': цільова сума грн",
        },
        saved_amount: {
          type: "number",
          description: "Для scope='goal': вже накопичена сума грн (опційно)",
        },
      },
      required: ["scope"],
    },
  },
  {
    name: "mark_debt_paid",
    description:
      "Відмітити борг як (частково чи повністю) сплачений. Створює ручну витрату-погашення на вказану суму (якщо не задано — на суму боргу) і лінкує її до боргу (linkedTxIds). Якщо повна сума покрита — борг вважається закритим. ID боргу бери з блоку [Деталі боргів].",
    input_schema: {
      type: "object",
      properties: {
        debt_id: {
          type: "string",
          description: "ID боргу (формат 'd_...')",
        },
        amount: {
          type: "number",
          description:
            "Сума погашення грн (опційно; за замовчуванням — повна сума боргу)",
        },
        note: {
          type: "string",
          description: "Короткий опис операції (опційно)",
        },
      },
      required: ["debt_id"],
    },
  },
  {
    name: "add_asset",
    description:
      "Додати актив (вклад, готівка, нерухомість, авто тощо) у розділ Фінік/Активи.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва активу" },
        amount: { type: "number", description: "Сума грн (або в currency)" },
        currency: {
          type: "string",
          description: "Валюта 3 літери (опційно, default 'UAH')",
        },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "import_monobank_range",
    description:
      "Підтягнути операції Монобанку за період YYYY-MM-DD..YYYY-MM-DD із сервера (те, що банк уже надіслав). У банка нову історію НЕ запитує. Результат каже чесно: скільки додано, чи немає зʼєднання, чи помилка. Перескажи його як є.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Початкова дата YYYY-MM-DD" },
        to: { type: "string", description: "Кінцева дата YYYY-MM-DD" },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "split_transaction",
    description:
      "Розділити операцію на кілька частин по категоріях. Наприклад: покупка в супермаркеті — 200 грн їжа, 100 грн побут.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        tx_id: { type: "string", description: "ID операції для розділення" },
        parts: {
          type: "array",
          description: "Частини: кожна має category_id та amount",
          items: {
            type: "object",
            properties: {
              category_id: { type: "string", description: "ID категорії" },
              amount: { type: "number", description: "Сума частини грн" },
            },
            required: ["category_id", "amount"],
          },
        },
      },
      required: ["tx_id", "parts"],
    },
  },
  {
    name: "recurring_expense",
    description:
      "Створити повторювану витрату (підписку/регулярний платіж). Записується як підписка у Фініку.",
    input_schema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Назва платежу (напр. 'Спортзал')",
        },
        amount: { type: "number", description: "Сума грн" },
        day_of_month: {
          type: "number",
          description: "День місяця для списання (1-31)",
        },
        category: {
          type: "string",
          description: "Категорія (опційно)",
        },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "export_report",
    description:
      "Короткий звіт по фінансах за період (банк і ручні записи): дохід, витрати, баланс, кількість операцій. Звичайний текст у кілька рядків, не markdown.",
    input_schema: {
      type: "object",
      properties: {
        period: {
          type: "string",
          description:
            "'week' (тиждень), 'month' (місяць), 'custom' (потрібні from і to)",
        },
        from: {
          type: "string",
          description: "Початкова дата YYYY-MM-DD (для period='custom')",
        },
        to: {
          type: "string",
          description: "Кінцева дата YYYY-MM-DD (для period='custom')",
        },
      },
    },
  },
  {
    name: "annotate_transaction",
    description:
      "Нотатка і теги до операції. note задає нотатку (порожній рядок прибирає), tags замінює список тегів. Хоч одне поле.",
    input_schema: {
      type: "object",
      properties: {
        tx_id: { type: "string", description: "ID операції" },
        note: { type: "string", description: "Нотатка" },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Теги, повний список",
        },
      },
      required: ["tx_id"],
    },
  },
  {
    name: "merchant_rule",
    description:
      "Правило категорії для продавця. З tx_id і category_id створює чи оновлює правило за цією банківською операцією. З rule_id (з list_finyk_items) видаляє правило.",
    input_schema: {
      type: "object",
      properties: {
        tx_id: { type: "string", description: "ID банківської операції" },
        category_id: { type: "string", description: "ID категорії" },
        rule_id: { type: "string", description: "ID правила для видалення" },
        remove: { type: "boolean", description: "true видаляє правило" },
      },
    },
  },
  {
    name: "edit_subscription",
    description:
      "Змінити або видалити підписку (id з list_finyk_items): name, amount в грн, day_of_month, keyword. remove=true видаляє.",
    input_schema: {
      type: "object",
      properties: {
        sub_id: { type: "string", description: "ID підписки" },
        name: { type: "string", description: "Нова назва" },
        amount: { type: "number", description: "Нова сума в грн" },
        day_of_month: { type: "number", description: "День списання 1-31" },
        keyword: {
          type: "string",
          description:
            "Слово з опису банківської операції, за яким підписка сама знаходить списання; порожній рядок знімає",
        },
        remove: { type: "boolean", description: "true видаляє" },
      },
      required: ["sub_id"],
    },
  },
  {
    name: "edit_asset",
    description:
      "Змінити або видалити актив (id з list_finyk_items): name, amount в грн. remove=true видаляє.",
    input_schema: {
      type: "object",
      properties: {
        asset_id: { type: "string", description: "ID активу" },
        name: { type: "string", description: "Нова назва" },
        amount: { type: "number", description: "Нова сума в грн" },
        remove: { type: "boolean", description: "true видаляє" },
      },
      required: ["asset_id"],
    },
  },
];
