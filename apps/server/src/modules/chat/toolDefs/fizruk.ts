import type { AnthropicTool } from "./types.js";

export const FIZRUK_TOOLS: AnthropicTool[] = [
  {
    name: "plan_workout",
    description:
      "Лише разове тренування на конкретну дату або сьогодні. Якщо просять зробити певний день тижня днем тренування, запитай, чи йдеться про разове заняття. До відповіді не викликай інструментів. Можна додати список вправ із кількістю підходів і вагою; повторення в план не записуються, підхід зараховується, коли його зроблять.",
    input_schema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description:
            "Дата тренування YYYY-MM-DD (опційно, за замовчуванням — сьогодні)",
        },
        time: {
          type: "string",
          description:
            "Час початку тренування HH:MM (опційно, за замовчуванням 09:00)",
        },
        note: {
          type: "string",
          description: "Коротка нотатка/назва тренування (опційно)",
        },
        exercises: {
          type: "array",
          description:
            "Список вправ. Кожна вправа: name (обовʼязково), sets, weight, seconds (опційно).",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Назва вправи" },
              sets: { type: "number", description: "Кількість підходів" },
              // `reps` лишається в схемі заради сумісності виконавця і
              // `toolParity`, але `planWorkout` його не зберігає (`reps: 0`
              // у рядках плану). Опис каже правду, щоб модель не обіцяла
              // людині «3×10 записано».
              reps: {
                type: "number",
                description:
                  "Повторень у підході. У план не записуються, лише для розмови",
              },
              weight: { type: "number", description: "Вага в кг" },
              // Як і `reps`, у рядки плану не пишеться: рядок із секундами
              // вже зарахований підхід. Секунди лише ставлять вправі тип
              // «на час» (спека `fizruk-exercise-measure-type.md`, зріз 7).
              seconds: {
                type: "number",
                description:
                  "Секунд у підході для вправи на час (планка). У план не записуються, лише ставлять вправі тип на час",
              },
            },
            required: ["name"],
          },
        },
      },
    },
  },
  {
    name: "log_set",
    description:
      "Додати підхід (set) до тренування у Фізрук. Використовуй коли користувач каже 'я зробив X повторень Y кг жиму/присіду', 'простояв у планці 60 секунд', 'пробіг 400 метрів' тощо. Потрібне хоч одне з reps, duration_sec, distance_m. Якщо зараз є активне тренування — додає підхід до відповідної вправи; інакше — створює нове тренування на сьогодні й додає туди.",
    // AI-CONTEXT (2026-11-18, тип виміру вправи, зріз 7): `strict` знято.
    // З необовʼязковими `reps` / `duration_sec` / `distance_m` tool давав 5
    // optional-параметрів, і сума по strict-tools виходила 28 при бюджеті
    // граматики 25 (`strict-normalize.test.ts`). Підіймати бюджет без
    // заміру не стали; типи й «хоч одне з трьох» перевіряє виконавець
    // (`logSet` у вебі, `Number(...)` на кожному полі).
    input_schema: {
      type: "object",
      properties: {
        exercise_name: {
          type: "string",
          description: "Назва вправи (напр. 'Жим штанги лежачи')",
        },
        weight_kg: {
          type: "number",
          description: "Вага в кг (0 — якщо власна вага)",
        },
        reps: { type: "number", description: "Кількість повторень у підході" },
        duration_sec: {
          type: "number",
          description:
            "Тривалість одного підходу в секундах (планка, вис, переноска; хвилини переведи в секунди)",
        },
        distance_m: {
          type: "number",
          description:
            "Дистанція одного підходу в метрах (біг, веслування; кілометри переведи в метри)",
        },
        sets: {
          type: "number",
          description: "Скільки однакових підходів додати (опційно, default 1)",
        },
      },
      // `reps` більше не обовʼязкове: підхід може бути на час чи дистанцію.
      // «Хоч одне з трьох» схема strict не виражає, тож це перевіряє
      // виконавець (`logSet`, веб).
      required: ["exercise_name"],
    },
  },
  {
    name: "start_workout",
    description:
      "Розпочати нове тренування зараз (або з вказаного часу). Зберігає як активне у Фізруку, щоб наступні log_set підходи записувались у нього. Якщо вже є активне — лише повідомляє про нього (ідемпотентно).",
    input_schema: {
      type: "object",
      properties: {
        note: { type: "string", description: "Коротка нотатка / назва" },
        template_id: {
          type: "string",
          description: "ID шаблону з list_fizruk_items: старт за шаблоном",
        },
        program_day: {
          type: "boolean",
          description:
            "true: старт сьогоднішнього дня активної програми (kind=programs показує день)",
        },
        date: {
          type: "string",
          description: "Дата YYYY-MM-DD (опційно, default — сьогодні)",
        },
        // AI-CONTEXT (2026-08-07): «опційно, default — зараз» модель читала
        // як запрошення підставити правдоподібну годину. О 02:48 вона
        // писала 09:00 — знала день із контексту й не знала часу. Тепер
        // контекст несе `[Зараз] HH:MM`, а опис прямо забороняє вгадувати.
        time: {
          type: "string",
          description:
            "Час початку HH:MM. Заповнюй ЛИШЕ якщо користувач назвав час явно («почав о 7:30»). Не вгадуй і не бери типову годину — без цього поля виконавець сам поставить поточний час.",
        },
      },
    },
  },
  {
    name: "finish_workout",
    description:
      "Завершити поточне активне тренування (виставити endedAt=now) і прибрати активний статус. Якщо передано workout_id — завершує саме його. Ідемпотентно.",
    input_schema: {
      type: "object",
      properties: {
        workout_id: {
          type: "string",
          description:
            "ID тренування (опційно; default — поточне активне або останнє незавершене)",
        },
      },
    },
  },
  {
    name: "delete_workout",
    description:
      "Видалити тренування за id (id є в query_workouts). Активне тренування спершу заверши.",
    input_schema: {
      type: "object",
      properties: {
        workout_id: { type: "string", description: "ID тренування" },
      },
      required: ["workout_id"],
    },
  },
  {
    name: "log_measurement",
    description:
      "Записати антропометрію у Фізрук/Заміри. Можна передавати лише ті поля, які виміряні. Додає новий запис у журнал замірів (не перезаписує попередні). Якщо передано weight_kg — вага йде в те саме джерело істини ваги тіла, що й log_wellbeing і log_weight, тож КБЖВ-цілі оновляться незалежно від обраного інструмента.",
    input_schema: {
      type: "object",
      properties: {
        weight_kg: { type: "number", description: "Вага кг" },
        body_fat_pct: { type: "number", description: "% жиру" },
        neck_cm: { type: "number", description: "Шия см" },
        chest_cm: { type: "number", description: "Груди см" },
        waist_cm: { type: "number", description: "Талія см" },
        hips_cm: { type: "number", description: "Стегна (обхват) см" },
        bicep_l_cm: { type: "number", description: "Біцепс лівий см" },
        bicep_r_cm: { type: "number", description: "Біцепс правий см" },
        forearm_l_cm: { type: "number", description: "Передпліччя ліве см" },
        forearm_r_cm: { type: "number", description: "Передпліччя праве см" },
        thigh_l_cm: { type: "number", description: "Стегно лівий см" },
        thigh_r_cm: { type: "number", description: "Стегно правий см" },
        calf_l_cm: { type: "number", description: "Литка лівий см" },
        calf_r_cm: { type: "number", description: "Литка правий см" },
      },
    },
  },
  {
    name: "log_wellbeing",
    description:
      "Записати самопочуття у щоденний журнал Фізрука: сон, енергія 1-5, настрій 1-5, вага, нотатка. Можна передавати лише частину полів. Поле weight_kg пише в те саме джерело істини ваги тіла, що й log_measurement і log_weight — обирай цей інструмент, коли крім ваги є сон/енергія/настрій.",
    input_schema: {
      type: "object",
      properties: {
        weight_kg: { type: "number", description: "Вага кг" },
        sleep_hours: { type: "number", description: "Годин сну" },
        energy_level: { type: "number", description: "Енергія 1-5" },
        mood_score: { type: "number", description: "Настрій 1-5" },
        note: { type: "string", description: "Нотатка (опційно)" },
      },
    },
  },
  {
    name: "log_weight",
    description:
      "Записати поточну вагу (кг) у щоденний журнал Фізрука. Аналог log_wellbeing, але лише з вагою — швидкий шлях для прокидання ваги. Вага йде в те саме джерело істини, що й у log_wellbeing та log_measurement: від вибору інструмента результат для користувача не залежить.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        weight_kg: { type: "number", description: "Вага кг" },
        note: { type: "string", description: "Нотатка (опційно)" },
      },
      required: ["weight_kg"],
    },
  },
  {
    name: "suggest_workout",
    description:
      "Порадити тренування на основі історії: які мʼязи давно не тренували, recovery atlas. Відповідай текстом-порадою (без запису), але якщо користувач скаже 'запиши' — використай plan_workout.",
    input_schema: {
      type: "object",
      properties: {
        focus: {
          type: "string",
          description:
            "Бажаний фокус: 'upper', 'lower', 'full', 'push', 'pull', 'cardio' або група мʼязів (опційно)",
        },
      },
    },
  },
  {
    name: "copy_workout",
    description:
      "Скопіювати минуле тренування як нове на сьогодні (або вказану дату). Беремо всі вправи, підходи, вагу з оригіналу.",
    input_schema: {
      type: "object",
      properties: {
        source_workout_id: {
          type: "string",
          description:
            "ID тренування-джерела. Якщо не вказано — копіює останнє завершене.",
        },
        date: {
          type: "string",
          description:
            "Дата нового тренування YYYY-MM-DD (опційно, default — сьогодні)",
        },
      },
    },
  },
  {
    name: "compare_progress",
    description:
      "Порівняти прогрес по вправі або мʼязовій групі за період. Повертає текстовий аналіз з числами.",
    input_schema: {
      type: "object",
      properties: {
        exercise_name: {
          type: "string",
          description: "Назва вправи (опційно, якщо хочеш по конкретній)",
        },
        muscle_group: {
          type: "string",
          description: "Група мʼязів (опційно, напр. 'chest', 'biceps')",
        },
        period_days: {
          type: "number",
          description: "Період для порівняння в днях (default 30)",
        },
      },
    },
  },
  {
    name: "log_workout",
    description:
      "Записати завершене тренування заднім числом одним викликом: дата, вправи й підходи. Майбутня дата не дозволена (для неї plan_workout).",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Дата YYYY-MM-DD" },
        time: {
          type: "string",
          description: "Час початку HH:MM, якщо названо",
        },
        duration_min: { type: "number", description: "Тривалість, хв" },
        note: { type: "string", description: "Нотатка" },
        exercises: {
          type: "array",
          description: "Вправи",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Назва вправи" },
              sets: { type: "number", description: "Кількість підходів" },
              reps: { type: "number", description: "Повторів у підході" },
              weight_kg: { type: "number", description: "Вага, кг" },
              duration_sec: { type: "number", description: "Секунди" },
              distance_m: { type: "number", description: "Метри" },
            },
            required: ["name"],
          },
        },
      },
      required: ["exercises"],
    },
  },
  {
    name: "edit_set",
    description:
      "Змінити або видалити один підхід у тренуванні. workout_id і exercise (назва або item:id) бери з query_workouts з workout_id. set_number з 1. remove=true видаляє.",
    input_schema: {
      type: "object",
      properties: {
        workout_id: { type: "string", description: "ID тренування" },
        exercise: { type: "string", description: "Назва вправи або item:id" },
        set_number: { type: "number", description: "Номер підходу з 1" },
        weight_kg: { type: "number", description: "Нова вага, кг" },
        reps: { type: "number", description: "Нові повтори" },
        duration_sec: { type: "number", description: "Нові секунди" },
        distance_m: { type: "number", description: "Нові метри" },
        remove: { type: "boolean", description: "true видаляє підхід" },
      },
      required: ["workout_id", "exercise", "set_number"],
    },
  },
  {
    name: "save_workout_template",
    description: "Зберегти тренування як шаблон. workout_id з query_workouts.",
    input_schema: {
      type: "object",
      properties: {
        workout_id: { type: "string", description: "ID тренування" },
        name: { type: "string", description: "Назва шаблону" },
      },
      required: ["workout_id", "name"],
    },
  },
  {
    name: "mark_injury",
    description:
      "Лише на пряме прохання. Згадка травми як контексту питання не є згодою на запис. Позначити травму зони (action=mark) або зняти її (action=clear). У site передай зону разом із названим боком, наприклад «ліве коліно». Обидва боки однієї зони («ліве і праве коліно») — рівно один виклик із site «обидва коліна». Не вигадуй бік. Для clear можна injury_id з list_fizruk_items. Активні травми враховує suggest_workout. Коли людина описує власне обмеження тренувань через травму навіть побіжно в іншому запитанні, окремо запропонуй запамʼятати обмеження через remember з підтвердженням. Це не позначка травми. Не пропонуй за прямої заборони запису або для загальних питань.",
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["mark", "clear"] },
        site: { type: "string", description: "Зона: id або назва" },
        injury_id: { type: "string", description: "ID травми" },
        note: { type: "string", description: "Нотатка" },
      },
      required: ["action"],
    },
  },
  {
    name: "set_active_program",
    description:
      "Зробити програму тренувань активною або зняти активну. program_id з list_fizruk_items kind=programs; без program_id (або null) знімає. Дні програми не редагуються.",
    input_schema: {
      type: "object",
      properties: {
        program_id: { type: "string", description: "ID програми" },
      },
    },
  },
];
