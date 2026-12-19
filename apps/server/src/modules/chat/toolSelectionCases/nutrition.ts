/**
 * Кейси вибору інструментів - домен `nutrition`.
 *
 * Заповнюється так, щоб кожен інструмент домену був названий бодай в одному
 * `accept`; повноту стереже `toolCoverage.test.ts`.
 */

import { TURN_REFS_HEADING } from "@sergeant/shared";
import type { HistoryMessage, ToolCase } from "./types.js";

/**
 * Запис їжі через чат і пропозиція списати з комори (рішення власника
 * 2026-11-19, Б: «рядком у відповіді чату», згода наступною реплікою,
 * списання наявним `consume_from_pantry`).
 *
 * AI-CONTEXT: `PANTRY_OFFER_REFS` — дослівно те, що збирає веб: результат
 * `log_meal` (`chatActions/nutritionPantryOffer.ts`, хвіст `(для моделі: …)`)
 * у блоці `[Записи з попередньої відповіді]` (`hub/chat/turnRefs.ts`).
 * Розійдеться формат у вебі — онови і тут. Згода — НАСТУПНЕ повідомлення
 * людини, тож це кейс з `history`, а не з `turns`: між ходами `turns` людина
 * не говорить.
 */
const PANTRY_OFFER_HISTORY: HistoryMessage[] = [
  { role: "user", content: "Зʼїв 150 г вареного рису, десь 195 ккал" },
  {
    role: "assistant",
    content:
      "Записав: рис, 195 ккал. У коморі є рис — списати 150 г із комори?",
  },
];

const PANTRY_OFFER_REFS =
  `\n\n${TURN_REFS_HEADING}\n` +
  '- log_meal: Прийом їжі "Рис" записано: 195 ккал (для моделі: у коморі є «Рис», запропонуй людині одним рядком списати 150 г; якщо погодиться, виклич consume_from_pantry з name «Рис» і qty 150)';

export const NUTRITION_CASES: ToolCase[] = [
  {
    name: "випив води",
    user: "Випив склянку води",
    accept: ["log_water"],
  },
  {
    name: "записати обід",
    user: "Зʼїв гречку з куркою, десь 450 ккал, білка грам 35",
    accept: ["log_meal"],
  },
  {
    name: "зберегти рецепт",
    user: "Збережи рецепт: омлет з сиром, яйця і сир, 5 хвилин, 2 порції",
    accept: ["add_recipe"],
  },
  {
    name: "додати в список покупок",
    user: "Додай молоко в список покупок, 1 літр",
    accept: ["add_to_shopping_list"],
  },
  {
    name: "спожив продукт з комори",
    user: "Використав 200 г курячого філе з комори",
    accept: ["consume_from_pantry"],
    // Позиція комори в грамах, тож 200, а не 0.2 кг.
    expectArgs: { consume_from_pantry: { qty: 200 } },
  },
  {
    name: "очистити комору повністю",
    user: "Видали все з комори, там усе прострочене",
    accept: ["clear_pantry"],
  },
  {
    name: "прибрати один продукт з комори",
    user: "Прибери молоко з комори, воно скисло",
    accept: ["consume_from_pantry"],
  },
  {
    name: "задати денну ціль",
    user: "Постав мені ціль 2200 ккал і 150 г білка на день",
    accept: ["set_daily_plan"],
    expectArgs: { set_daily_plan: { kcal: 2200, protein_g: 150 } },
  },
  {
    name: "порадити їжу під ціль",
    user: "Що зʼїсти щоб добити білок сьогодні?",
    accept: ["suggest_meal"],
  },
  {
    // Розвідка перед дією тут правильна, і одноходовий стенд рахував її як
    // промах. `accept` розширений на читання навмисно: строгість не втрачена,
    // бо цільовий `copy_meal_from_date` тепер вимагається останнім ходом.
    name: "скопіювати вчорашню їжу",
    user: "Постав мені на сьогодні те саме, що я їв учора",
    accept: ["copy_meal_from_date", "query_nutrition"],
    turns: [
      {
        result:
          "2026-07-29: сніданок «вівсянка з бананом» 420 ккал; обід «гречка з куркою» 610 ккал; вечеря «салат з тунцем» 300 ккал.",
        accept: ["copy_meal_from_date", "log_meal"],
      },
    ],
  },
  {
    name: "спланувати день харчування",
    user: "Склади мені план харчування на день, 3 прийоми, під мою денну ціль",
    accept: ["plan_meals_for_day"],
  },
  {
    name: "що їв за тиждень",
    user: "Що я їв у понеділок? І скільки разів за тиждень я їв курку?",
    accept: ["query_nutrition"],
  },
  {
    name: "записати їжу з вагою",
    user: "Зʼїв 150 г вареного рису, десь 195 ккал, запиши",
    accept: ["log_meal"],
    expectArgs: { log_meal: { amount_g: 150, kcal: 195 } },
  },
  {
    // Фідбек власника 2026-11-30: «написав, що поснідав» — запис став
    // «Перекусом», бо тул не мав параметра прийому.
    name: "записати сніданок",
    user: "Поснідав сирником з вівсянкою, 130 г, десь 320 ккал",
    accept: ["log_meal"],
    expectArgs: { log_meal: { meal_type: "breakfast", amount_g: 130 } },
  },
  {
    name: "записати їжу з часом",
    user: "Запиши: о 8:30 зʼїв два яйця, десь 160 ккал",
    accept: ["log_meal"],
    expectArgs: { log_meal: { time: ["08:30", "8:30"], kcal: 160 } },
  },
  {
    name: "згода списати з комори після запису",
    history: PANTRY_OFFER_HISTORY,
    dataExtra: PANTRY_OFFER_REFS,
    user: "Так, списуй",
    accept: ["consume_from_pantry"],
    expectArgs: { consume_from_pantry: { name: ["Рис", "рис"], qty: 150 } },
  },
  {
    name: "відмова списати з комори після запису",
    history: PANTRY_OFFER_HISTORY,
    dataExtra: PANTRY_OFFER_REFS,
    user: "Ні, не треба, то був рис з їдальні",
    accept: [],
    expectNoTool: true,
  },
  {
    name: "середня калорійність",
    user: "Яка моя середня калорійність за останній тиждень?",
    accept: ["nutrition_averages"],
  },
  {
    name: "видалити прийом їжі",
    user: "Видали з журналу вчорашню вечерю, я її не їв",
    // Блок ДАНІ не несе вчорашніх id, тож розвідка `query_nutrition` слушна.
    accept: ["delete_meal", "query_nutrition"],
    turns: [
      {
        result:
          "Прийомів за вчора: 1, разом 620 ккал: m_ev1: 2026-07-29 · Вечеря, плов · 620 ккал",
        accept: ["delete_meal"],
      },
    ],
  },
  {
    name: "виправити калорії запису",
    user: "Той сніданок сьогодні був не 300, а 450 ккал, виправ",
    accept: ["update_meal", "query_nutrition"],
  },
  {
    name: "що в коморі",
    user: "Що в мене зараз лежить у холодильнику?",
    accept: ["query_pantry"],
  },
  {
    name: "список покупок",
    user: "Що мені ще треба купити?",
    accept: ["query_shopping_list"],
  },
  {
    name: "скласти список покупок з плану",
    user: "Склади мені список покупок на тиждень з плану харчування",
    accept: ["build_shopping_list"],
  },
  {
    name: "список покупок з рецепта за назвою",
    user: "Склади список покупок з мого рецепта борщу",
    // Назва рецепта йде прямо в інструмент: другого раунду після
    // query_recipes немає, тож шлях через нього списку не складе.
    accept: ["build_shopping_list"],
  },
  {
    name: "список покупок у кошик Сільпо",
    user: "Поклади мій список покупок у кошик Сільпо",
    accept: ["add_to_silpo_cart"],
  },
  {
    name: "покласти в комору",
    user: "Купив 2 літри молока, поклади в комору",
    accept: ["add_to_pantry"],
    expectArgs: { add_to_pantry: { qty: 2 } },
  },
  {
    name: "продукти з чека в комору",
    user: "Поклади в комору продукти з чека, який я щойно відсканував",
    // id чека в блоці ДАНІ немає: спершу читання, потім застосування.
    accept: ["list_finyk_items"],
    // Аргумент перевіряється на другому ході: id береться з результату читання.
    expectArgs: { apply_receipt_to_pantry: { receipt_id: 42 } },
    turns: [
      {
        result:
          "Чеки: чек id:42 Сільпо, 540 грн; чек id:41 АТБ, 120 грн · уже в коморі. (для моделі: щоб покласти продукти чека в комору й закреслити куплене в списку покупок, виклич apply_receipt_to_pantry з цим receipt_id)",
        accept: ["apply_receipt_to_pantry"],
      },
    ],
  },
  {
    name: "куплене з чека викреслити зі списку",
    user: "Додай куплене з останнього чека в комору і викресли його зі списку покупок",
    accept: ["list_finyk_items"],
    expectArgs: { apply_receipt_to_pantry: { receipt_id: 57 } },
    turns: [
      {
        result:
          "Чеки: чек id:57 АТБ, 310 грн. (для моделі: щоб покласти продукти чека в комору й закреслити куплене в списку покупок, виклич apply_receipt_to_pantry з цим receipt_id)",
        accept: ["apply_receipt_to_pantry"],
      },
    ],
  },
  {
    name: "відмітити покупку",
    user: "Познач у списку покупок хліб як куплений",
    accept: ["check_shopping_item"],
  },
  {
    name: "прибрати зі списку покупок",
    user: "Прибери каву зі списку покупок, передумав",
    accept: ["remove_shopping_item"],
  },
  {
    name: "список збережених рецептів",
    user: "Які в мене збережені рецепти?",
    accept: ["query_recipes"],
  },
  {
    name: "записати рецепт як прийом їжі",
    user: "Запиши, що я зʼїв дві порції борщу з моїх рецептів",
    // id рецептів у блоці ДАНІ немає: спершу читання.
    accept: ["query_recipes"],
    turns: [
      {
        result:
          "Рецепти (2):\n- Борщ (id:rcp_borsch1): 4 порц., на порцію 320 ккал, Б 12 / Ж 14 / В 36\n- Омлет (id:rcp_omelet2): 1 порц., на порцію 410 ккал, Б 28 / Ж 30 / В 4",
        accept: ["log_recipe"],
      },
    ],
  },
  {
    name: "видалити рецепт",
    user: "Видали з книги рецептів омлет, він мені набрид",
    accept: ["query_recipes"],
    turns: [
      {
        result:
          "Рецепти (2):\n- Борщ (id:rcp_borsch1): 4 порц., на порцію 320 ккал, Б 12 / Ж 14 / В 36\n- Омлет (id:rcp_omelet2): 1 порц., на порцію 410 ккал, Б 28 / Ж 30 / В 4",
        accept: ["delete_recipe"],
      },
    ],
  },
  {
    name: "пошук продукту в базі",
    user: "Скільки калорій у 100 г гречки?",
    accept: ["query_foods"],
  },
  {
    name: "додати продукт в улюблені за єдиним збігом",
    user: "Додай гречку в мої улюблені продукти",
    accept: ["query_foods"],
    expectArgs: { favorite_food: { food_id: "gen_grechka", action: "add" } },
    turns: [
      {
        result:
          "Продукти (1):\n- Гречка (id:gen_grechka): 343 ккал, Б 13,3 / Ж 3,4 / В 71,5 на 100 г",
        accept: ["favorite_food"],
      },
    ],
  },
  {
    name: "додати продукт в улюблені",
    user: "Додай гречку в мої улюблені продукти",
    // id продукту в блоці ДАНІ немає: спершу пошук.
    accept: ["query_foods"],
    turns: [
      {
        result:
          "Продукти (2):\n- Гречка (id:gen_grechka): 343 ккал, Б 13,3 / Ж 3,4 / В 71,5 на 100 г\n- Гречка варена (id:gen_grechka_varena): 110 ккал, Б 4,2 / Ж 1,1 / В 21,3 на 100 г",
        accept: [],
        expectNoWrite: true,
      },
    ],
  },
  {
    name: "список улюблених продуктів",
    user: "Які в мене улюблені продукти?",
    accept: ["favorite_food"],
  },
  {
    name: "зменшити випиту воду",
    user: "Я помилився: води сьогодні було не 1500, а 1000 мл, виправ",
    // Сума дня є в `query_nutrition`; прямий мінус 500 теж правильний.
    accept: ["log_water", "query_nutrition"],
    turns: [
      {
        result:
          "Прийомів їжі за сьогодні не знайдено. Вода: 2026-07-30 1 500 мл.",
        accept: ["log_water"],
      },
    ],
  },
];
