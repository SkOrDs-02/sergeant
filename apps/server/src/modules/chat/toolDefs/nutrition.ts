import type { AnthropicTool } from "./types.js";

export const NUTRITION_TOOLS: AnthropicTool[] = [
  {
    name: "log_water",
    description:
      "Додати випиту воду в журнал Харчування: 'я випив X мл/склянку'. Склянка ≈ 250 мл. Відʼємне число зменшує день (не нижче 0): щоб скинути, передай мінус сума дня з query_nutrition.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        amount_ml: {
          type: "number",
          description: "Мілілітри (250, 500). Відʼємне зменшує день.",
        },
        date: {
          type: "string",
          description: "Дата YYYY-MM-DD (опційно, за замовчуванням — сьогодні)",
        },
      },
      required: ["amount_ml"],
    },
  },
  {
    name: "log_meal",
    description:
      "Записати прийом їжі в щоденник харчування (за замовчуванням на сьогодні). Використовуй коли користувач каже що зʼїв щось і хоче записати.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Назва страви або продукту",
        },
        kcal: {
          type: "number",
          description: "Калорії (ккал)",
        },
        protein_g: {
          type: "number",
          description: "Білок в грамах (опційно)",
        },
        fat_g: {
          type: "number",
          description: "Жири в грамах (опційно)",
        },
        carbs_g: {
          type: "number",
          description: "Вуглеводи в грамах (опційно)",
        },
        amount_g: {
          type: "number",
          description:
            "Вага порції в грамах (опційно). Лише коли людина її назвала або вона прямо випливає зі сказаного («пачка 200 г»); не вигадуй.",
        },
        meal_type: {
          type: "string",
          enum: ["breakfast", "lunch", "dinner", "snack"],
          description:
            "Прийом їжі, якщо людина його назвала: «поснідав» → breakfast, «пообідав» → lunch, «повечеряв» → dinner, «перекусив» → snack. Не назвала — не передавай: застосунок визначить за часом.",
        },
        time: {
          type: "string",
          description:
            "Час прийому «ГГ:ХХ» (24 години), лише коли людина його назвала («о 8:30», «о пів на дев'яту»). Не назвала — не передавай: запис отримає поточний час.",
        },
        date: {
          type: "string",
          description:
            "День YYYY-MM-DD, лише коли людина назвала інший день («вчора»). Не назвала — не передавай: запис піде на сьогодні.",
        },
      },
      required: ["name", "kcal"],
    },
  },
  {
    name: "add_recipe",
    description:
      "Зберегти рецепт у книгу рецептів (IndexedDB). Напр. коли користувач каже 'збережи рецепт омлету з …'. Результат повертається після збереження.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Назва рецепту" },
        ingredients: {
          type: "array",
          description: "Список інгредієнтів (рядки)",
          items: { type: "string" },
        },
        steps: {
          type: "array",
          description: "Кроки приготування (рядки)",
          items: { type: "string" },
        },
        servings: { type: "number", description: "Порцій" },
        time_minutes: { type: "number", description: "Час готування хв" },
        kcal: { type: "number", description: "Ккал на порцію (опційно)" },
        protein_g: { type: "number", description: "Білок г (опційно)" },
        fat_g: { type: "number", description: "Жири г (опційно)" },
        carbs_g: { type: "number", description: "Вуглеводи г (опційно)" },
      },
      required: ["title"],
    },
  },
  {
    name: "add_to_shopping_list",
    description:
      "Додати продукт у список покупок. Якщо такий вже є у відповідній категорії — оновлює кількість/нотатку (ідемпотентно по імені).",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва продукту" },
        quantity: {
          type: "string",
          description: "Кількість (напр. '500 г', '2 шт')",
        },
        note: { type: "string", description: "Нотатка (опційно)" },
        category: {
          type: "string",
          description: "Категорія списку (опційно, default 'Інше')",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "consume_from_pantry",
    description:
      "Спожити продукт з комори (шукає в усіх місцях). Якщо вказано `qty` — списує саме стільки й лишає решту; без `qty` прибирає позицію цілком. Ідемпотентно: якщо продукту немає — повертає відповідне повідомлення.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва продукту" },
        qty: {
          type: "number",
          description:
            "Скільки спожито, в одиницях позиції. Не вказуй, якщо продукт закінчився або кількість невідома — тоді позиція прибирається повністю. Значення, що дорівнює наявному залишку або перевищує його, теж прибирає позицію.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "clear_pantry",
    // Опис навмисно починається з межі, а не з дії: `clear_pantry` і
    // `consume_from_pantry` — сплутувана пара, і «прибери молоко» не має
    // зʼїхати в очищення всього. Друге речення адресує рівно цю помилку.
    description:
      "Прибрати ВСІ продукти з усіх місць комори за один раз. Лише коли людина просить очистити комору цілком («видали все з комори», «очисти комору»). Для одного продукту бери consume_from_pantry — навіть якщо їх названо кілька, викликай його по разу на кожен.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "set_daily_plan",
    description:
      "Задати/оновити щоденні цілі Харчування: ккал, білок, жири, вуглеводи, ціль по воді (мл). Можна передавати лише ті поля, які змінюються.",
    input_schema: {
      type: "object",
      properties: {
        kcal: { type: "number", description: "Ціль ккал/день" },
        protein_g: { type: "number", description: "Ціль білка г/день" },
        fat_g: { type: "number", description: "Ціль жирів г/день" },
        carbs_g: { type: "number", description: "Ціль вуглеводів г/день" },
        water_ml: { type: "number", description: "Ціль води мл/день" },
      },
    },
  },
  {
    name: "suggest_meal",
    description:
      "Порадити їжу на основі того що залишилось від денної цілі по макронутрієнтах. Наприклад: 'Що зʼїсти щоб добити білок?'. Без цілі бере оцінку норми з біометрії профілю (set_profile), інакше лише зʼїдене.",
    input_schema: {
      type: "object",
      properties: {
        focus: {
          type: "string",
          description:
            "На що зробити акцент: 'protein', 'low_carb', 'balanced', 'low_cal' (опційно)",
        },
        meal_type: {
          type: "string",
          description:
            "Тип прийому: 'breakfast', 'lunch', 'dinner', 'snack' (опційно)",
        },
      },
    },
  },
  {
    name: "copy_meal_from_date",
    description: "Скопіювати прийом їжі з іншого дня на сьогодні.",
    input_schema: {
      type: "object",
      properties: {
        source_date: {
          type: "string",
          description: "Дата-джерело YYYY-MM-DD",
        },
        meal_index: {
          type: "number",
          description:
            "Індекс прийому їжі за той день (0 = перший). Якщо не вказано — копіює всі.",
        },
      },
      required: ["source_date"],
    },
  },
  {
    name: "plan_meals_for_day",
    description:
      "Спланувати всі прийоми їжі на день під калорійну ціль. Відповідає текстом-планом, використай log_meal для запису кожного.",
    input_schema: {
      type: "object",
      properties: {
        target_kcal: {
          type: "number",
          description:
            "Цільові калорії на день (опційно, з щоденного плану або профілю)",
        },
        meals_count: {
          type: "number",
          description: "Кількість прийомів їжі (default 3)",
        },
        preferences: {
          type: "string",
          description:
            "Побажання: 'high_protein', 'vegetarian', 'low_carb' тощо (опційно)",
        },
      },
    },
  },
  {
    name: "delete_meal",
    description:
      "Видалити прийом їжі з журналу. meal_id бери з query_nutrition або з блоку ДАНІ. Знімок для скасування є.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "День YYYY-MM-DD" },
        meal_id: { type: "string", description: "ID прийому їжі" },
      },
      required: ["date", "meal_id"],
    },
  },
  {
    name: "update_meal",
    description:
      "Виправити прийом їжі в журналі: назву, макроси, тип. Передавай лише поля, що змінюються. meal_id бери з query_nutrition або з блоку ДАНІ.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "День YYYY-MM-DD" },
        meal_id: { type: "string", description: "ID прийому їжі" },
        name: { type: "string", description: "Нова назва (опційно)" },
        kcal: { type: "number", description: "Нові ккал (опційно)" },
        protein_g: { type: "number", description: "Білок г (опційно)" },
        fat_g: { type: "number", description: "Жири г (опційно)" },
        carbs_g: { type: "number", description: "Вуглеводи г (опційно)" },
        meal_type: {
          type: "string",
          enum: ["breakfast", "lunch", "dinner", "snack"],
          description: "Новий тип прийому (опційно)",
        },
      },
      required: ["date", "meal_id"],
    },
  },
  {
    name: "add_to_pantry",
    description:
      "Покласти продукт у комору (долити до наявного, якщо є). Для 'купив 2 л молока', 'у мене вдома є гречка'. Для списку покупок бери add_to_shopping_list.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва продукту" },
        qty: { type: "number", description: "Кількість (опційно)" },
        unit: {
          type: "string",
          description: "Одиниця: г, кг, мл, л, шт (опційно)",
        },
        place: {
          type: "string",
          description:
            "ID місця: home, fridge, freezer тощо (опційно, інакше за типом продукту)",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "apply_receipt_to_pantry",
    description:
      "Продукти зі зсканованого чека в комору, куплене закреслити в списку покупок. receipt_id з list_finyk_items kind=receipts. Один раз на чек.",
    input_schema: {
      type: "object",
      properties: { receipt_id: { type: "number" } },
      required: ["receipt_id"],
    },
  },
  {
    name: "check_shopping_item",
    description:
      "Відмітити позицію списку покупок купленою або зняти позначку. Шукає за назвою.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва позиції" },
        checked: {
          type: "boolean",
          description: "true=куплено (default), false=зняти позначку",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "remove_shopping_item",
    description: "Прибрати позицію зі списку покупок за назвою.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва позиції" },
      },
      required: ["name"],
    },
  },
  {
    name: "build_shopping_list",
    description:
      "Скласти список покупок з тижневого плану харчування або рецептів книги (назви чи id, query_recipes не потрібен). Ручні позиції лишаються, комору віднімає застосунок. Для одного продукту бери add_to_shopping_list.",
    input_schema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["week_plan", "recipes"],
          description: "Звідки: week_plan (default) або recipes",
        },
        recipes: {
          type: "array",
          items: { type: "string" },
          description: "Для source=recipes: назви або id рецептів, до 20",
        },
      },
    },
  },
  {
    name: "add_to_silpo_cart",
    description:
      "Покласти товари в кошик Сільпо (людина підтверджує в застосунку, у чаті дозволу не питай). Без items бере те, що лишилось купити в списку покупок. Оформлення й оплата лише в Сільпо.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Товар" },
              quantity: {
                type: "number",
                description: "Упаковок, ціле (default 1), не вага",
              },
            },
            required: ["name"],
          },
          description: "Опційно, до 30 товарів",
        },
      },
    },
  },
  {
    name: "delete_recipe",
    description:
      "Видалити рецепт з книги рецептів. recipe_id бери з query_recipes. Є кнопка скасування.",
    input_schema: {
      type: "object",
      properties: {
        recipe_id: { type: "string", description: "ID рецепта" },
      },
      required: ["recipe_id"],
    },
  },
  {
    name: "log_recipe",
    description:
      "Записати збережений рецепт як прийом їжі: КБЖВ рецепта на порцію помножені на порції. recipe_id бери з query_recipes.",
    input_schema: {
      type: "object",
      properties: {
        recipe_id: { type: "string", description: "ID рецепта" },
        servings: {
          type: "number",
          description: "Скільки порцій зʼїдено (default 1)",
        },
        meal_type: {
          type: "string",
          enum: ["breakfast", "lunch", "dinner", "snack"],
          description: "Прийом, якщо назвала людина (опційно)",
        },
        date: {
          type: "string",
          description: "День YYYY-MM-DD, лише якщо назвала людина (опційно)",
        },
      },
      required: ["recipe_id"],
    },
  },
  {
    name: "favorite_food",
    description:
      "Улюблені продукти: add позначає, remove знімає позначку, list показує список. food_id бери з query_foods. Є кнопка скасування.",
    input_schema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["add", "remove", "list"],
          description: "Що зробити",
        },
        food_id: {
          type: "string",
          description: "ID продукту з query_foods (для add і remove)",
        },
      },
      required: ["action"],
    },
  },
];
