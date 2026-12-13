// Pure-helpers food-category classification: keyword-substring match через
// `categorizeFood` + bucketing у `groupItemsByCategory`. Тести зосереджені
// на (а) контракті каталогу `FOOD_CATEGORIES` (унікальні id, наявність
// iconName/label, обовʼязковий keyword), (б) поведінці класифікатора:
// порожній/негодящий input → "other", trim+lowercase, перший cat-match wins,
// (в) bucket-агрегатор зберігає порядок категорій + filter порожніх.
import { GENERIC_FOODS } from "@sergeant/shared/data/genericFoods";
import { PANTRY_CATEGORY_LABELS } from "@sergeant/shared/data/pantryCategories";
import { describe, expect, it } from "vitest";

import {
  ALL_FOOD_CATEGORIES,
  CORPUS_CATEGORY_TO_ID,
  CORPUS_SLUG_TO_ID,
  FOOD_CATALOG_VERSION,
  FOOD_CATEGORIES,
  basisNeedsModel,
  categorizeFood,
  categorizeFoodWithBasis,
  categorizeFoodWithDecision,
  groupItemsByCategory,
} from "./foodCategories.js";

describe("FOOD_CATEGORIES catalog", () => {
  it("має 17 базових категорій", () => {
    expect(FOOD_CATEGORIES).toHaveLength(17);
  });

  // Мітки живуть в одному місці (`@sergeant/shared`), бо їх друкує й серверний
  // промпт списку покупок; каталог лише бере їх звідти. Гейт тримає, що id
  // каталогу й ключ реєстру не розʼїхались (опечатка в id тип не ловить).
  describe("мітки категорій", () => {
    it("кожна мітка каталогу береться з реєстру за своїм id", () => {
      for (const cat of ALL_FOOD_CATEGORIES) {
        expect(cat.label, cat.id).toBe(
          (PANTRY_CATEGORY_LABELS as Record<string, string>)[cat.id],
        );
      }
    });

    it("реєстр і каталог мають однаковий склад і порядок, «Інше» останнє", () => {
      expect(ALL_FOOD_CATEGORIES.map((c) => c.id)).toEqual(
        Object.keys(PANTRY_CATEGORY_LABELS),
      );
      expect(ALL_FOOD_CATEGORIES.at(-1)?.id).toBe("other");
      expect(ALL_FOOD_CATEGORIES.slice(0, -1)).toEqual([...FOOD_CATEGORIES]);
    });
  });

  it("всі id унікальні", () => {
    const ids = FOOD_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("кожна категорія має label, iconName і хоча б один keyword", () => {
    for (const cat of FOOD_CATEGORIES) {
      expect(cat.label.length).toBeGreaterThan(0);
      expect(cat.iconName.length).toBeGreaterThan(0);
      expect(cat.keywords.length).toBeGreaterThan(0);
    }
  });

  // Регресія на репорт тестувальника 2026-08-21: гліфи категорій були
  // емодзі, тож малювались системним шрифтом — по-різному на кожній ОС,
  // без кольору й теми. Тепер це імена іконок дизайн-системи.
  it("жодна категорія не несе емодзі", () => {
    for (const cat of FOOD_CATEGORIES) {
      expect(/\p{Extended_Pictographic}/u.test(cat.label), cat.id).toBe(false);
      expect(/\p{Extended_Pictographic}/u.test(cat.iconName), cat.id).toBe(
        false,
      );
    }
  });

  it("експортує очікувані id-и (стабільний контракт для UI)", () => {
    expect(FOOD_CATEGORIES.map((c) => c.id)).toEqual([
      "sweets_snacks",
      "drinks",
      "ready_meals",
      "sauces",
      "spreads",
      "nuts_seeds",
      "canned",
      "vegetables",
      "legumes",
      "fruits",
      "alcohol",
      "fish",
      "meat",
      "dairy_eggs",
      "grains",
      "sports",
      "pantry",
    ]);
  });

  // AI-DANGER: порядок каталогу — поведінка, не косметика. Кожна пара нижче
  // взята з реального чека Сільпо: переставиш записи — продукт мовчки
  // переїде в чужу категорію.
  it.each([
    ["sweets_snacks", "drinks", "«шоколад» містить підрядок «кола»"],
    ["ready_meals", "sauces", "«Удон з куркою в соусі терияки» — це удон"],
    [
      "sauces",
      "spreads",
      "паста-соус і паста-намазка стоять поруч у списку комори",
    ],
    ["spreads", "nuts_seeds", "«Паста арахісова» — намазка, не горіхи"],
    ["nuts_seeds", "vegetables", "«Насіння Roni гарбуза» — не овоч"],
    ["ready_meals", "meat", "«Котлети курячі» — готова страва"],
    ["fruits", "alcohol", "корінь «вино» стоїть на початку «виноград»"],
    [
      "fish",
      "meat",
      "узагальнені «філе», «стейк», «фарш» однаково стосуються риби",
    ],
  ])("%s стоїть перед %s (%s)", (first, second) => {
    const ids = FOOD_CATEGORIES.map((c) => c.id);
    expect(ids.indexOf(first)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
  });

  it("згортання бренду вимкнене там, де бренд змінює суть продукту", () => {
    const byId = new Map(FOOD_CATEGORIES.map((c) => [c.id, c]));
    expect(byId.get("drinks")!.collapseBrand).toBe(false);
    expect(byId.get("sweets_snacks")!.collapseBrand).toBe(false);
    // Конкретне вино і конкретний протеїн — різні товари, як Red Bull і Burn.
    expect(byId.get("alcohol")!.collapseBrand).toBe(false);
    expect(byId.get("sports")!.collapseBrand).toBe(false);
    expect(categorizeFood("щось геть невпізнаване").collapseBrand).toBe(false);
    for (const id of [
      "nuts_seeds",
      "canned",
      "sauces",
      "spreads",
      "ready_meals",
      "fish",
      "legumes",
    ]) {
      expect(byId.get(id)!.collapseBrand, id).toBe(true);
    }
  });
});

describe("categorizeFood", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["whitespace only", "    "],
    ["number 0", 0],
    ["object", {}],
  ])("повертає 'other' для %s", (_label, raw) => {
    const cat = categorizeFood(raw);
    expect(cat.id).toBe("other");
    expect(cat.label).toBe("Інше");
    expect(cat.iconName).toBe("package");
  });

  it.each([
    ["Огірок", "vegetables"],
    ["помідор чері", "vegetables"],
    ["МОРКВА", "vegetables"],
    ["  цибуля  ", "vegetables"],
    ["яблуко", "fruits"],
    ["банани червоні", "fruits"],
    ["курка філе", "meat"],
    ["свинина", "meat"],
    ["молоко", "dairy_eggs"],
    ["сметана 20%", "dairy_eggs"],
    ["рис круглозернистий", "grains"],
    ["хліб бородинський", "grains"],
    ["олія соняшникова", "pantry"],
    ["сіль камʼяна", "pantry"],
  ])("'%s' → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it("trim + lowercase до перевірки keyword", () => {
    expect(categorizeFood("  Помідор ЧЕРІ  ").id).toBe("vegetables");
  });

  it("за рівної позиції й довжини кореня виграє перший cat у каталозі (vegetables перед grains для 'кукурудз')", () => {
    // keyword 'кукурудз' є і у vegetables, і у grains, обидва на позиції 0 і
    // однієї довжини, тож лишається останній арбітр — порядок FOOD_CATEGORIES.
    expect(categorizeFood("кукурудза").id).toBe("vegetables");
  });

  it("повертає 'other' коли name не містить жодного keyword", () => {
    expect(categorizeFood("серветки").id).toBe("other");
    expect(categorizeFood("якийсь невідомий продукт").id).toBe("other");
  });

  // Дефект, який ця спека виправляє: «гарбуз» стоїть у ключових словах
  // `vegetables`, тож насіння гарбуза лежало в Овочах.
  it.each([
    ["Насіння Roni гарбуза", "nuts_seeds"],
    ["Паста арахісова Лавка традицій Aumi кранч", "spreads"],
    ["Котлети курячі з кускусом", "ready_meals"],
    ["Напій енергетичний Red Bull", "drinks"],
    ["Шоколад молочний", "sweets_snacks"],
    ["Кока-Кола Zero", "drinks"],
    ["Оливки зелені без кісточки", "canned"],
    ["Овочі заморожені", "vegetables"],
  ])("'%s' → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Звіт власника 2026-08-31: чипси й грінки лежали в «Соусах та пастах».
  // Дві причини разом: снек-категорія не знала написання з чека Сільпо
  // («Чипси» через «и», «Грінки», «Сухарики»), а хвіст «зі смаком …» несе
  // слова, які ловлять інші категорії. Голова назви має вигравати хвіст —
  // це працює само собою, бо `categorizeFood` перебирає КАТЕГОРІЇ зовнішнім
  // циклом, а `sweets_snacks` стоїть першою.
  it.each([
    ["Чипси креветкові зі смаком соусу чилі", "sweets_snacks"],
    ["Грінки житні зі смаком сметани та зелені", "sweets_snacks"],
    ["Сухарики пшеничні зі смаком томатної пасти", "sweets_snacks"],
  ])(
    "'%s' → %s (смак у хвості не перекидає категорію)",
    (input, expectedId) => {
      expect(categorizeFood(input).id).toBe(expectedId);
    },
  );

  // Нові ключові слова легко ловлять чужі продукти як підрядок — ці пари
  // ловились під час розробки і лишаються сторожами.
  it.each([
    ["Виноград", "fruits"],
    // Квасоля переїхала з Овочів у власну категорію Бобові разом із
    // каталогом 13 → 17; сторож лишається, змінилась лише очікувана ціль.
    ["Квасоля червона", "legumes"],
    ["Олія соняшникова", "pantry"],
    ["Тортилья пшенична", "grains"],
    ["Олія оливкова", "pantry"],
    ["Кавун", "fruits"],
  ])("'%s' не перехоплюється новою категорією → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it("keyword працює як substring (часткове входження)", () => {
    // у 'fruits' є 'яблук' — слово 'яблука' має його як substring
    expect(categorizeFood("яблука").id).toBe("fruits");
    // 'курин' у meat — 'куряча' НЕ містить 'курин' як substring,
    // але містить 'куряч' (також у словнику). Фіксуємо це.
    expect(categorizeFood("куряче філе").id).toBe("meat");
  });

  it("non-string-like input (number, boolean, array) → 'other' через String() + lowercase", () => {
    // String(false) === 'false', String([]) === '' (порожній → other)
    expect(categorizeFood(false).id).toBe("other");
    expect(categorizeFood([]).id).toBe("other");
    // String(true) === 'true' → не містить жодного keyword
    expect(categorizeFood(true).id).toBe("other");
  });
});

// ── Фаза А спеки `pantry-categorization-ai.md` (рішення власника 2026-10-01) ──
//
// Ключові слова ранжуються ПОЗИЦІЄЮ в назві, а не порядком масиву. До цієї
// дати «Наливка вишнева» їхала у фрукти лише тому, що фрукти стоять у
// каталозі раніше за алкоголь. Кожен кейс нижче — з тих, де порядок масиву
// і позиція розходяться: перестановка каталогу їх не ламає.
describe("фаза А — позиційне ранжування ключових слів", () => {
  it.each([
    // Рішення власника: голова назви виграє начинку.
    ["Шоколад з мигдалем", "sweets_snacks"],
    ["Йогурт полуничний з чорницею", "dairy_eggs"],
    // Алкоголь стоїть у каталозі ПІСЛЯ фруктів, але слово в голові назви.
    ["Наливка вишнева", "alcohol"],
    ["Наливка сливова 0.5", "alcohol"],
    ["Настоянка на журавлині", "alcohol"],
    // Борошно/олія/бобові стоять ПІСЛЯ овочів, але «кукурудзяне» чи «зелена»
    // — це характеристика, а не голова.
    ["Борошно кукурудзяне", "grains"],
    ["Олія кукурудзяна", "pantry"],
    ["Сочевиця зелена", "legumes"],
    ["Спеції для курки", "pantry"],
    // Гейт А1 спеки: правильно не випадково, а бо корінь стоїть раніше.
    ["Мигдаль смажений зі смаком сальса", "nuts_seeds"],
  ])("'%s' → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Ціна чистої позиції: прикметник-інгредієнт ПЕРЕД іменником виробу.
  // Прикметниковий збіг не рахується головою й програє іменнику далі.
  it.each([
    ["Томатний сік", "drinks"],
    ["Вишневий сік", "drinks"],
    ["Картопляні чипси", "sweets_snacks"],
    ["Томатний соус", "sauces"],
    ["Сирне печиво", "sweets_snacks"],
    ["Часникові сухарики", "sweets_snacks"],
  ])("'%s' → %s (прикметник не голова назви)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it("прикметниковий збіг лишається запасним, коли іншого нема", () => {
    expect(categorizeFood("Суміш овочева").id).toBe("vegetables");
  });

  it("іменникова форма того самого кореня НЕ вважається прикметником", () => {
    // «томати» — іменник у голові назви; «в соусі» стоїть далі й не перебиває.
    expect(categorizeFood("Томати в соусі").id).toBe("vegetables");
  });

  // Узагальнені слова не змагаються за позицію: «філе» стоїть першим, але
  // риба названа далі й конкретніша.
  it.each([
    ["Філе", "meat"],
    ["Стейк свинячий", "meat"],
    ["Фарш свинячий", "meat"],
    ["Філе курки", "meat"],
    ["Фарш рибний", "fish"],
    ["Печінка тріски", "fish"],
    ["Нагетси рибні", "fish"],
  ])("'%s' → %s (узагальнене слово)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });
});

// Категорія «Спреди та намазки» (рішення власника 2026-10-01): горіхові,
// насіннєві й шоколадні пасти для хліба виїхали зі «Соусів та паст». Межі:
//  - у спредах: арахісова/мигдальна/горіхова/фісташкова/фундукова паста й
//    «масло арахісове», шоколадна паста й нутелла, урбеч, «спред», «намазка»;
//  - в соусах лишаються паста-соус («Томатна паста»), песто, хумус і тахіні:
//    це інгредієнти кухні й дипи, а не те, що мажуть на хліб;
//  - плавлений сир «для намазування» лишається молочним (холодильник), джеми
//    й варення — солодощами: категорія про пасти на горіховій чи шоколадній
//    основі, а не про все, що можна намазати.
describe("Спреди та намазки", () => {
  it.each([
    ["Паста арахісова", "spreads"],
    ["Арахісова паста", "spreads"],
    ["Масло арахісове", "spreads"],
    ["Арахісове масло Skippy", "spreads"],
    ["Мигдальна паста", "spreads"],
    ["Паста мигдальна", "spreads"],
    ["Паста горіхова", "spreads"],
    ["Паста фісташкова", "spreads"],
    ["Фундукова паста", "spreads"],
    ["Шоколадна паста", "spreads"],
    ["Паста шоколадна Nutella", "spreads"],
    ["Шоколадно-горіхова паста", "spreads"],
    ["Нутелла", "spreads"],
    ["Nutella 350 г", "spreads"],
    ["Урбеч з льону", "spreads"],
    ["Спред вершково-рослинний", "spreads"],
    ["Намазка сирна", "spreads"],
  ])("'%s' → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it.each([
    ["Томатна паста", "sauces"],
    ["Паста томатна Heinz", "sauces"],
    ["Песто", "sauces"],
    ["Хумус", "sauces"],
    ["Тахіні", "sauces"],
    ["Соус арахісовий", "sauces"],
    ["Плавлений сир для намазування", "dairy_eggs"],
    ["Масло вершкове", "dairy_eggs"],
    ["Арахіс солоний", "nuts_seeds"],
    ["Арахіс у глазурі", "sweets_snacks"],
    ["Шоколад молочний", "sweets_snacks"],
    ["Варення вишневе", "sweets_snacks"],
  ])("'%s' лишається поза спредами → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it("корпусна «Паста арахісова» належить спредам, а не соусам чи горіхам", () => {
    const food = GENERIC_FOODS.find((f) => f.slug === "pasta-arakhisova");
    expect(food?.category).toBe("Спреди і намазки");
    expect(CORPUS_CATEGORY_TO_ID["Спреди і намазки"]).toBe("spreads");
    expect(categorizeFood(food?.name).id).toBe("spreads");
  });

  it("бренд згортається, як і в соусах: ярлик живе в каталозі", () => {
    expect(categorizeFood("Паста арахісова Aumi").collapseBrand).toBe(true);
  });
});

// Правило форми «у/в <покриття>» (рішення власника 2026-10-01): голова назви
// тут — начинка, і позиційне ранжування помилилось би саме на ній.
describe("правила форми — «у/в шоколаді | глазурі | карамелі | тісті»", () => {
  it.each([
    ["Мигдаль у шоколаді", "sweets_snacks"],
    ["Горіхи в шоколаді", "sweets_snacks"],
    ["Арахіс у глазурі", "sweets_snacks"],
    ["Ізюм у шоколаді", "sweets_snacks"],
    ["Яблуко в карамелі", "sweets_snacks"],
    // До двох слів між прийменником і покриттям.
    ["Мигдаль у молочному шоколаді", "sweets_snacks"],
    ["Фундук в білій шоколадній глазурі", "sweets_snacks"],
    ["Сосиска у тісті", "ready_meals"],
    ["Сосиска в здобному тісті", "ready_meals"],
  ])("'%s' → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it("хвіст «зі смаком …» відсікається раніше за правило: смак не є покриттям", () => {
    expect(categorizeFood("Арахіс смажений зі смаком у шоколаді").id).toBe(
      "nuts_seeds",
    );
  });

  it("«в шоколадному соусі» не покриття: правило вимагає «шоколаді» чи «глазурі»", () => {
    expect(categorizeFood("Мʼясо в шоколадному соусі").id).toBe("meat");
  });

  it("охолоджені сирки в глазурі лишаються молочними, як «Сирок глазурований» у корпусі", () => {
    expect(categorizeFood("Сирок у шоколадній глазурі").id).toBe("dairy_eggs");
    expect(categorizeFood("Сирок глазурований").id).toBe("dairy_eggs");
  });

  it("сире «Тісто листкове» правило «у тісті» не чіпає", () => {
    expect(categorizeFood("Тісто листкове").id).toBe("grains");
  });
});

// ── Гейт 1: повне покриття кураторського корпусу ────────────────────
//
// Механічний аудит 2026-08-31 прогнав усі позиції `GENERIC_FOODS` через
// тодішній `categorizeFood`: 30% падали в «Інше», ще вісім отримували
// хибну категорію через короткий корінь у чужому слові («г-риб-и» →
// риба). Цей гейт робить той самий прогін частиною CI, тож нова позиція
// корпусу без даху червонить збірку одразу, а не через місяць у UI.
// Корпусна категорія «Заморожене» навмисно лишилась без відповідника в
// коморі: заморожене — це МІСЦЕ, а не смак, тож категорії `frozen` більше
// немає (спека `pantry-storage-places` §6). Її шість записів розходяться
// по суті, чого мапа категорія→категорія зробити не вміє, тому очікування
// задане поіменно — і саме цей набір стереже, що вони не осіли в «Іншому».
const FROZEN_CORPUS_EXPECTED: Readonly<Record<string, string>> = {
  "Млинці заморожені": "ready_meals",
  "Пельмені заморожені": "ready_meals",
  "Вареники заморожені": "ready_meals",
  "Котлета рибна": "ready_meals",
  "Ягоди заморожені": "fruits",
  "Овочева суміш заморожена": "vegetables",
};

describe("гейт 1 — корпус GENERIC_FOODS покритий цілком", () => {
  it("кожна категорія корпусу має відповідник у каталозі комори", () => {
    const known = new Set(FOOD_CATEGORIES.map((c) => c.id));
    const unmapped = [...new Set(GENERIC_FOODS.map((f) => f.category))].filter(
      (c) => c !== "Заморожене" && !CORPUS_CATEGORY_TO_ID[c],
    );
    expect(unmapped).toEqual([]);
    expect(CORPUS_CATEGORY_TO_ID["Заморожене"]).toBeUndefined();

    const danglingTargets = Object.entries(CORPUS_CATEGORY_TO_ID)
      .filter(([, id]) => !known.has(id))
      .map(([corpus, id]) => `${corpus} → ${id}`);
    expect(danglingTargets).toEqual([]);
  });

  it("жодна позиція корпусу не падає в «Інше» і не суперечить корпусу", () => {
    const wrong = GENERIC_FOODS.map((food) => {
      const expected =
        food.alcohol_g != null
          ? "alcohol"
          : (FROZEN_CORPUS_EXPECTED[food.name] ??
            CORPUS_SLUG_TO_ID[food.slug] ??
            CORPUS_CATEGORY_TO_ID[food.category]);
      const actual = categorizeFood(food.name).id;
      return actual === expected
        ? null
        : `${food.name} (${food.category}): очікували ${expected}, отримали ${actual}`;
    }).filter(Boolean);
    expect(wrong).toEqual([]);
  });
});

describe("фаза А′ — межі категорій, означені власником 2026-09-01", () => {
  it("перекидання корпусних записів по slug не осиротіло й веде в наявні категорії", () => {
    const known = new Set(FOOD_CATEGORIES.map((c) => c.id));
    const slugs = new Set(GENERIC_FOODS.map((f) => f.slug));
    const stale = Object.keys(CORPUS_SLUG_TO_ID).filter((s) => !slugs.has(s));
    const dangling = Object.entries(CORPUS_SLUG_TO_ID)
      .filter(([, id]) => !known.has(id))
      .map(([slug, id]) => `${slug} → ${id}`);
    expect(stale).toEqual([]);
    expect(dangling).toEqual([]);
  });

  // Солодка випічка — смаколик, а не хліб. Корпусні записи й брендові назви
  // з чека мусять лягати однаково.
  it.each([
    ["Круасан", "sweets_snacks"],
    ["Пончик", "sweets_snacks"],
    ["Еклер", "sweets_snacks"],
    ["Маффін", "sweets_snacks"],
    ["Круасан з шоколадом", "sweets_snacks"],
    ["Кекс лимонний", "sweets_snacks"],
    ["Пончики з глазур'ю 4 шт", "sweets_snacks"],
    ["Маффіни шоколадні", "sweets_snacks"],
  ])("'%s' → %s (солодка випічка)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Зворотний бік: «Хліб і крупи» лишається базою.
  it.each([
    ["Хліб пшеничний", "grains"],
    ["Батон нарізний", "grains"],
    ["Багет", "grains"],
    ["Булочка для бургера", "grains"],
    ["Макарони", "grains"],
    ["Тортилья пшенична", "grains"],
    ["Гречка", "grains"],
  ])("'%s' → %s (база хліба й круп не поїхала)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Цукор, мед, згущене молоко — інгредієнти кухні, не смаколики.
  it.each([
    ["Цукор", "pantry"],
    ["Цукор тростинний 1 кг", "pantry"],
    ["Мед", "pantry"],
    ["Мед липовий 400 г", "pantry"],
    ["Молоко згущене", "pantry"],
    ["Молоко згущене 8.5%", "pantry"],
    ["Згущене молоко «Молокія» 8% 380г", "pantry"],
    ["Згущ. молоко 12%", "pantry"],
  ])("'%s' → %s (інгредієнт, бакалія)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // ...а смаколики з тим самим коренем лишились смаколиками.
  it.each([
    ["Торт Медовик Київхліб", "sweets_snacks"],
    ["Цукерки Ferrero", "sweets_snacks"],
    ["Варення полуничне", "sweets_snacks"],
    ["Мармелад", "sweets_snacks"],
    ["Молоко Яготинське 2.6% 900г", "dairy_eggs"],
    ["Сухе молоко", "dairy_eggs"],
  ])("'%s' → %s (корінь той самий, категорія своя)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Жири: маргарин, топлене масло, гі — бакалія; вершкове лишається молочним.
  it.each([
    ["Маргарин", "pantry"],
    ["Маргарин Рама 400 г", "pantry"],
    ["Топлене масло", "pantry"],
    ["Масло топлене 500 г", "pantry"],
    ["Топлене масло (гі)", "pantry"],
    ["Гі", "pantry"],
    ["Гхі натуральне", "pantry"],
  ])("'%s' → %s (жири)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it.each([
    ["Масло вершкове", "dairy_eggs"],
    ["Масло солодковершкове Яготинське 82%", "dairy_eggs"],
    ["Масло Selianske 73%", "dairy_eggs"],
    ["Гірчиця", "sauces"],
    ["Олія соняшникова", "pantry"],
    ["Паста арахісова", "spreads"],
    ["Арахісове масло Skippy", "spreads"],
  ])("'%s' → %s (масло й жири поруч не сплутались)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Категорії про те, як це їдять, а не про ботаніку.
  it.each([
    ["Авокадо", "vegetables"],
    ["Авокадо Хаас", "vegetables"],
    ["Помідор", "vegetables"],
    ["Гарбуз", "vegetables"],
  ])("'%s' → %s (овоч за вживанням)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it("корінь авокадо живе лише в овочах, фрукти його не дублюють", () => {
    const holders = FOOD_CATEGORIES.filter((c) =>
      c.keywords.includes("авокадо"),
    ).map((c) => c.id);
    expect(holders).toEqual(["vegetables"]);
  });

  it("категорії «Заморожене» немає (знято місцями зберігання)", () => {
    expect(ALL_FOOD_CATEGORIES.map((c) => c.id)).not.toContain("frozen");
  });
});

// ── Гейт 2: живі назви з чеків Сільпо ────────────────────────────────
//
// Корпус стереже кураторську базу, цей набір — полицю. Бренд-назви в
// корпусі немає й не буде, тож тут працює гілка ключових слів, і саме
// вона колись клала чипси в соуси.
describe("гейт 2 — брендові назви з реальних чеків", () => {
  it.each([
    ["Чипси креветкові зі смаком соусу чилі", "sweets_snacks"],
    ["Грінки житні зі смаком сметани та зелені", "sweets_snacks"],
    ["Насіння Roni гарбуза", "nuts_seeds"],
    ["Паста арахісова Лавка традицій Aumi кранч", "spreads"],
    ["Гриби печериці мариновані", "canned"],
    ["Молоко Яготинське 2.6% 900г", "dairy_eggs"],
    ["Філе лосося охолоджене", "fish"],
    ["Оселедець філе-шматочки в олії", "fish"],
    ["Вино Шабо червоне сухе 0.75л", "alcohol"],
    ["Пиво Львівське світле 0.5л", "alcohol"],
    ["Протеїн Olimp Whey 900г", "sports"],
    ["Сочевиця червона Терра 400г", "legumes"],
    ["Гриби шампіньйони свіжі 400г", "vegetables"],
    ["Руккола свіжа 65г", "vegetables"],
    ["Чіабата пшенична", "grains"],
    ["Торт Медовик Київхліб", "sweets_snacks"],
  ])("'%s' → %s", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Знайдено прогоном 94 унікальних назв із реальних чеків Сільпо
  // (`silpo_receipt_items`, 2026-08-31). Кожен рядок — дефект, який той
  // прогін показав, і кожен лікувався своїм способом: синонімом корпусу,
  // новим коренем або порядком каталогу.
  it.each([
    ["Яйця курячі Квочка XL відбірні СВ", "dairy_eggs"],
    ["Йогурт Галичина Карпатський чорниця 2,2%", "dairy_eggs"],
    ["Йогурт Дольче манго 2,5%", "dairy_eggs"],
    ["Гумка жувальна Dirol кавунно-динний коктейль", "sweets_snacks"],
    ["Паляничка сирна", "grains"],
    ["Сніданок Good morning, Granola To Go з журавлиною", "grains"],
    ["Удон з куркою та печерицями в соусі терияки", "ready_meals"],
    ["Онігірі з куркою та соусом кімчі", "ready_meals"],
    ["Рол з сосискою", "ready_meals"],
    // Спершу цей рядок стояв як `meat`: він падав у фрукти на «ананасом»,
    // і я витяг його в мʼясо. Скріншот комори власника 2026-09-01 показав,
    // що ціль була не та — шашлик із вітрини це готова страва.
    ["Курячий шашлик з ананасом", "ready_meals"],
    ["Холодник зі свининою та вареною ковбасою", "ready_meals"],
    ["Айран Премія 1,8% пл", "dairy_eggs"],
    // Родова назва категорії має впізнаватись не гірше за конкретний
    // продукт: «мʼясо» падало в «Інше», поки «Куряча грудка» лягала вірно.
    ["мʼясо 500 г", "meat"],
    ["Мʼясо яловиче охолоджене", "meat"],
    ["Форель, стейк охолоджений", "fish"],
    ["Хліб Сумська Паляниця Grains тостовий нарізний", "grains"],
  ])("'%s' → %s (регресія з живого чека)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Не-їжа з того самого чека мусить лишатись в «Іншому»: категорія,
  // вигадана для сигарет, читається як поламаний застосунок.
  it.each([
    "Сигарети Parliament Aqua Blue з фільтром",
    "Батарейка Премія AA LR06",
    "Виріб тютюновий д/елек нагр Terea Sun Pearl",
  ])("'%s' лишається в «Іншому»", (input) => {
    expect(categorizeFood(input).id).toBe("other");
  });

  // Звіт власника 2026-09-01 зі скріншотом комори: готова кулінарія
  // розтеклась по трьох чужих категоріях, бо страву впізнавали за
  // інгредієнтом, а не за формою. Ліва колонка — те, що бачив власник.
  it.each([
    // їхало в Консерви на корені «маринован»
    ["Салат з баликом та маринованими огірками", "ready_meals"],
    // їхало в Мʼясо
    ["Холодець по-домашньому в упаковці", "ready_meals"],
    ["Курячий шашлик з ананасом", "ready_meals"],
    ["Сосиска в здобному тісті", "ready_meals"],
    // їхало в Овочі: будь-який салат із вітрини поза корпусом
    ["Салат вітамінний ваговий", "ready_meals"],
    ["Салат олівʼє 300 г", "ready_meals"],
  ])("'%s' → %s (вітрина готової їжі)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Питання власника 2026-09-01: чи відрізняти шашлик, замаринований
  // удома, від купленого готовим. Відповідь у словнику, не в новому полі
  // моделі: різницю несе стан продукту, і людина називає його по-різному.
  // Хто маринує сам, пише «мʼясо / шия», хто купив — «шашлик».
  it.each([
    ["Мʼясо мариноване для шашлику", "meat"],
    ["Шия свиняча маринована", "meat"],
    ["Свиняча шия охолоджена", "meat"],
    ["Свинина для шашлику", "meat"],
  ])("'%s' → %s (сировина для домашнього шашлику)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  it.each([
    ["Шашлик свинячий", "ready_meals"],
    ["Шашлик з курки готовий", "ready_meals"],
  ])("'%s' → %s (куплений готовим)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Зворотний бік тієї ж правки: слово страви не має тягнути за собою
  // сировину й напівфабрикати.
  it.each([
    ["Салат листовий", "vegetables"],
    ["Салат айсберг 200 г", "vegetables"],
    ["Тісто листкове заморожене", "grains"],
    ["Ковбаса краківська с/к", "meat"],
    ["Сосиски молочні", "meat"],
    ["Куряча грудка охолоджена", "meat"],
  ])("'%s' → %s (сировина лишається сировиною)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });

  // Рядки з клік-скрипта спеки — по представнику кожної нової категорії
  // саме в тому вигляді, як їх набирають у полі «По одному».
  it.each([
    ["Оселедець 200 г", "fish"],
    ["Сочевиця 300 г", "legumes"],
    ["Вино сухе 750 мл", "alcohol"],
    ["Креатин 300 г", "sports"],
  ])("'%s' → %s (поле «По одному»)", (input, expectedId) => {
    expect(categorizeFood(input).id).toBe(expectedId);
  });
});

describe("groupItemsByCategory", () => {
  it("повертає [] якщо items не масив", () => {
    expect(groupItemsByCategory(null)).toEqual([]);
    expect(groupItemsByCategory(undefined)).toEqual([]);
    expect(groupItemsByCategory("not-array")).toEqual([]);
    expect(groupItemsByCategory({ a: 1 })).toEqual([]);
  });

  it("повертає [] для порожнього масиву (всі buckets фільтруються як empty)", () => {
    expect(groupItemsByCategory([])).toEqual([]);
  });

  it("групує item-и по правильних категоріях, зберігаючи порядок з FOOD_CATEGORIES", () => {
    const items = [
      { name: "Огірок" },
      { name: "Яблуко" },
      { name: "Морква" },
      { name: "Курка" },
    ];
    const groups = groupItemsByCategory(items);
    expect(groups.map((g) => g.cat.id)).toEqual([
      "vegetables",
      "fruits",
      "meat",
    ]);
    // vegetables bucket має 2 item-и; перший — Огірок (idx 0), другий — Морква (idx 2)
    const veg = groups[0]!;
    expect(veg.items.map((x) => x.idx)).toEqual([0, 2]);
    expect(veg.items.map((x) => (x.item as { name: string }).name)).toEqual([
      "Огірок",
      "Морква",
    ]);
  });

  it("неперекласифікований item потрапляє у 'other' bucket (зберігається в кінці порядку)", () => {
    const items = [
      { name: "серветки" },
      { name: "Огірок" },
      { name: "інше щось" },
    ];
    const groups = groupItemsByCategory(items);
    const ids = groups.map((g) => g.cat.id);
    expect(ids).toContain("vegetables");
    expect(ids).toContain("other");
    expect(ids[ids.length - 1]).toBe("other");
    const other = groups.find((g) => g.cat.id === "other")!;
    expect(other.items.map((x) => x.idx)).toEqual([0, 2]);
  });

  it("item без name (або з не-string name) → 'other'", () => {
    interface Item {
      name?: unknown;
    }
    const items: Item[] = [{}, { name: null }, { name: 42 }];
    const groups = groupItemsByCategory(items);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.cat.id).toBe("other");
    expect(groups[0]!.items).toHaveLength(3);
  });

  it("item-и зберігають оригінальний idx (порядок до групування)", () => {
    const items = [
      { name: "Яблуко" }, // idx 0 → fruits
      { name: "Огірок" }, // idx 1 → vegetables
      { name: "Банан" }, // idx 2 → fruits
    ];
    const groups = groupItemsByCategory(items);
    const fruits = groups.find((g) => g.cat.id === "fruits")!;
    expect(fruits.items.map((x) => x.idx)).toEqual([0, 2]);
  });

  it("nullish item у вхідному масиві не падає; класифікується як 'other'", () => {
    // arr.forEach викликає `categorizeFood(it?.name)`. Для it === null,
    // `it?.name` → undefined → categorizeFood → 'other'.
    const items = [null, { name: "Огірок" }, undefined];
    const groups = groupItemsByCategory(items as never);
    expect(groups.map((g) => g.cat.id).sort()).toEqual(["other", "vegetables"]);
  });
});

// Баги перезаміру А′ (2026-10-01): знайдені, коли звіряли категоризацію з
// відповіддю моделі. Кожен тест тут писався до фіксу й падав.
describe("перезамір А′ — виправлені баги категоризації", () => {
  describe("1. корпус не перебиває явну голову назви", () => {
    it.each([
      ["Чипси Lays Сметана і цибуля", "sweets_snacks"],
      ["Чипси Pringles Сир і цибуля", "sweets_snacks"],
      ["Сухарики Три корочки Сметана і зелень", "sweets_snacks"],
      ["Снеки Сметана цибуля", "sweets_snacks"],
    ])("%s → %s", (name, id) => {
      expect(categorizeFood(name).id).toBe(id);
    });

    it("корпус і далі виграє, коли голови-ключового слова раніше немає", () => {
      expect(categorizeFood("Сметана Гірська 20%").id).toBe("dairy_eggs");
      expect(categorizeFood("Томатний сік").id).toBe("drinks");
      expect(categorizeFood("Салат з тунцем").id).toBe("ready_meals");
    });
  });

  describe("2. мелена й сушена приправа це бакалія, не овоч", () => {
    it.each([
      ["Паприка мелена", "pantry"],
      ["Мелена паприка Kamis", "pantry"],
      ["Імбир сушений", "pantry"],
      ["Куркума мелена", "pantry"],
    ])("%s → %s", (name, id) => {
      expect(categorizeFood(name).id).toBe(id);
    });

    it("свіжа паприка лишається овочем, мелена кава напоєм", () => {
      expect(categorizeFood("Паприка").id).toBe("vegetables");
      expect(categorizeFood("Кава мелена Lavazza").id).toBe("drinks");
    });
  });

  describe("3. скорочення «конс.» читається як «консервовані»", () => {
    it.each([
      ["Сурімі конс.", "canned"],
      ["Конс. кукурудза", "canned"],
      ["Лечо конс", "canned"],
    ])("%s → %s", (name, id) => {
      expect(categorizeFood(name).id).toBe(id);
    });

    it("слова, що лише починаються на «конс», не чіпає", () => {
      expect(categorizeFood("Консистенція").id).not.toBe("canned");
    });
  });

  describe("4. апострофи нормалізуються на вході порівняння", () => {
    it.each(["Кешʼю", "Кеш'ю", "Кеш’ю смажені", "Кеш`ю солоні", "КЕШ‘Ю"])(
      "%s → горіхи",
      (name) => {
        expect(categorizeFood(name).id).toBe("nuts_seeds");
      },
    );

    it("інші слова з апострофом не зламались", () => {
      expect(categorizeFood("М'ясо курки").id).toBe("meat");
      expect(categorizeFood("Мʼясо курки").id).toBe("meat");
    });

    it("у каталозі коренів лише канонічний апостроф ʼ", () => {
      const bad = FOOD_CATEGORIES.flatMap((c) =>
        [...c.keywords, ...(c.genericKeywords ?? [])].filter((k) =>
          /['’`ʻ‘]/u.test(k),
        ),
      );
      expect(bad).toEqual([]);
    });
  });
});

// Фаза Б, гейт 1: підстава відповідає реальності. Без цього гейта тригер
// моделі поїде мовчки: веб питатиме про те, що вирішив корпус, або
// пропускатиме те, що вирішили самі ключові слова.
describe("фаза Б, підстава рішення (categorizeFoodWithBasis)", () => {
  it.each([
    ["Молоко", "corpus", "dairy_eggs"],
    ["Молоко 2.6% 900 г", "corpus", "dairy_eggs"],
    ["Молоко Яготинське", "corpus-partial", "dairy_eggs"],
    ["Батон нарізний", "corpus-partial", "grains"],
    ["Слойка з індичкою", "keywords", "meat"],
    ["Пампушка часникова", "keywords", "vegetables"],
    ["Батарейка Премія", "none", "other"],
    ["Нут", "none", "other"],
    ["Мигдаль у шоколаді", "form-rule", "sweets_snacks"],
    ["Сосиска в тісті", "form-rule", "ready_meals"],
    ["", "empty", "other"],
    ["   ", "empty", "other"],
  ] as const)("%s → %s / %s", (name, basis, categoryId) => {
    const out = categorizeFoodWithBasis(name);
    expect(out.basis).toBe(basis);
    expect(out.category.id).toBe(categoryId);
  });

  // Приклад гейта 1 зі спеки («Слойка з індичкою та сиром»): однослівний
  // корпусний запис «сир» вирішує багатослівну назву. Рішення власника
  // 2026-12-12: це слабкий збіг (`corpus-partial`), модель питаємо.
  it("слойка з сиром: однослівний корпусний «сир» дає corpus-partial", () => {
    const out = categorizeFoodWithBasis("Слойка з індичкою та сиром фета ГП");
    expect(out.basis).toBe("corpus-partial");
    expect(out.category.id).toBe("dairy_eggs");
  });

  // OD-33, рішення власника 2026-12-13: корпус не вирішує сам, коли його
  // запис збігся не весь або коли назва понад запис має стан приготування.
  it.each([
    ["Гриби печериці", "corpus-partial", "canned"],
    ["Гриби печериці мариновані", "corpus", "canned"],
    ["Куряче стегно запечене", "corpus-partial", "meat"],
    ["Куряче стегно смажене", "corpus-partial", "meat"],
    ["Куряче стегно", "corpus", "meat"],
    ["Грибний мікс", "form-rule", "vegetables"],
    ["Суміш грибна заморожена 400г", "form-rule", "vegetables"],
  ] as const)("OD-33: %s → %s / %s", (name, basis, categoryId) => {
    const out = categorizeFoodWithBasis(name);
    expect(out.basis).toBe(basis);
    expect(out.category.id).toBe(categoryId);
  });

  it.each(["Грибний мікс смажений", "Грибна суміш запечена"])(
    "OD-33: приготована грибна суміш (%s) не йде формою, її питаємо в моделі",
    (name) => {
      const out = categorizeFoodWithBasis(name);
      expect(out.basis).not.toBe("form-rule");
      expect(basisNeedsModel(out.basis)).toBe(true);
    },
  );

  it("числа, одиниці й короткі абревіатури назву багатослівною не роблять", () => {
    for (const name of ["Молоко 900г", "Молоко 2,6% 900 г", "Молоко ГП"]) {
      expect(categorizeFoodWithBasis(name).basis, name).toBe("corpus");
    }
  });

  it("назви самого корпусу майже завжди мають повну підставу corpus", () => {
    const partial = GENERIC_FOODS.filter(
      (f) => categorizeFoodWithBasis(f.name).basis === "corpus-partial",
    ).map((f) => f.name);
    // Знімок 2026-12-12: власні записи цих двох назв не індексуються
    // (категорія «Заморожене» знята), тож збіг однослівний. Ловить дрейф,
    // який віддав би корпус моделі.
    expect(partial).toEqual(["Млинці заморожені", "Пельмені заморожені"]);
  });

  it("не рядок читається як порожня назва", () => {
    expect(categorizeFoodWithBasis(null).basis).toBe("empty");
    expect(categorizeFoodWithBasis(undefined).basis).toBe("empty");
  });

  it("explicit-голова ключових слів, що перебила корпус, дає підставу keywords", () => {
    // «Чипси Lays Сметана і цибуля»: корпусне «сметана» програє голові «чипси».
    const out = categorizeFoodWithBasis("Чипси Lays Сметана і цибуля");
    expect(out.basis).toBe("keywords");
    expect(out.category.id).toBe("sweets_snacks");
  });

  it("брат не міняє категорію: рівно та сама, що в categorizeFood", () => {
    const names = [
      ...GENERIC_FOODS.map((f) => f.name),
      "Пампушка часникова",
      "Слойка з індичкою",
      "Нут",
      "Батарейка Премія",
      "Паприка мелена",
      "Згущ. молоко",
      "Кеш'ю смажені",
    ];
    for (const name of names) {
      expect(categorizeFoodWithBasis(name).category.id, name).toBe(
        categorizeFood(name).id,
      );
    }
  });

  it("весь корпус GENERIC_FOODS: підстава corpus або keywords/form-rule, ніколи none", () => {
    const none = GENERIC_FOODS.filter(
      (f) => categorizeFoodWithBasis(f.name).basis === "none",
    ).map((f) => f.name);
    expect(none).toEqual([]);
  });

  // Рішення власника 2026-12-13: модель над корпусом, межі власника вище моделі.
  it("питаємо модель про все, крім меж власника й порожньої назви", () => {
    expect(basisNeedsModel("corpus")).toBe(true);
    expect(basisNeedsModel("corpus-partial")).toBe(true);
    expect(basisNeedsModel("keywords")).toBe(true);
    expect(basisNeedsModel("none")).toBe(true);
    expect(basisNeedsModel("corpus-boundary")).toBe(false);
    expect(basisNeedsModel("form-rule")).toBe(false);
    expect(basisNeedsModel("empty")).toBe(false);
  });

  it("назви корпусу переважно вирішує корпус, а не ключові слова", () => {
    const notCorpus = GENERIC_FOODS.filter(
      (f) => categorizeFoodWithBasis(f.name).basis === "keywords",
    ).map((f) => f.name);
    // Корпус не повинен «випадати» у ключові слова на власних назвах, крім
    // зафіксованих винятків: голова ключового слова стоїть раніше за корпусний
    // збіг (приклад вище). Знімок ловить дрейф, а не оцінює його.
    expect(notCorpus.length).toBeLessThan(GENERIC_FOODS.length * 0.1);
  });
});

// Версія каталогу ключує кеш рішень моделі разом із `name_norm`: змінився
// СКЛАД категорій, а версія ні, і кеш віддасть відповіді на старе питання.
describe("фаза Б, версія каталогу", () => {
  /** Знімок id за версіями. Нова версія додає рядок, старі не чіпають. */
  const CATALOG_SNAPSHOT_BY_VERSION: Record<number, string> = {
    1: "sweets_snacks,drinks,ready_meals,sauces,spreads,nuts_seeds,canned,vegetables,legumes,fruits,alcohol,fish,meat,dairy_eggs,grains,sports,pantry,other",
  };

  it("версія натуральне число", () => {
    expect(Number.isInteger(FOOD_CATALOG_VERSION)).toBe(true);
    expect(FOOD_CATALOG_VERSION).toBeGreaterThan(0);
  });

  it("склад категорій збігається зі знімком поточної версії", () => {
    expect(
      ALL_FOOD_CATEGORIES.map((c) => c.id).join(","),
      "Змінився склад категорій: підніми PANTRY_CATALOG_VERSION у packages/shared/src/data/pantryCategories.ts і додай знімок нової версії",
    ).toBe(CATALOG_SNAPSHOT_BY_VERSION[FOOD_CATALOG_VERSION]);
  });
});

// Рівень 2 (рішення кешу) застосовується лише там, де модель питають.
describe("фаза Б, застосування рішення кешу", () => {
  it("рішення міняє категорію назви без підстави-корпусу", () => {
    // «Нут» лишається в «Іншому» (basis none), кеш каже «бобові».
    expect(categorizeFood("Нут").id).toBe("other");
    expect(categorizeFoodWithDecision("Нут", () => "legumes").id).toBe(
      "legumes",
    );
  });

  it("рішення над ключовими словами (keywords) теж діє", () => {
    const base = categorizeFoodWithBasis("Слойка з індичкою");
    expect(base.basis).toBe("keywords");
    expect(
      categorizeFoodWithDecision("Слойка з індичкою", () => "ready_meals").id,
    ).toBe("ready_meals");
  });

  it("рішення над слабким збігом корпусу (corpus-partial) діє", () => {
    const name = "Слойка з індичкою та сиром фета ГП";
    expect(categorizeFoodWithBasis(name).basis).toBe("corpus-partial");
    expect(categorizeFoodWithDecision(name, () => "ready_meals").id).toBe(
      "ready_meals",
    );
  });

  it("повний збіг корпусу рішення моделі перекриває", () => {
    expect(categorizeFoodWithBasis("Сардина в олії").basis).toBe("corpus");
    expect(
      categorizeFoodWithDecision("Сардина в олії", () => "canned").id,
    ).toBe("canned");
  });

  it.each([
    ["Згущене молоко", "pantry"],
    ["Круасан", "sweets_snacks"],
    ["Мед", "pantry"],
  ] as const)("межа власника %s кешем не перекривається", (name, id) => {
    expect(categorizeFoodWithBasis(name).basis).toMatch(
      /^(corpus-boundary|form-rule)$/,
    );
    expect(categorizeFoodWithDecision(name, () => "dairy_eggs").id).toBe(id);
  });

  it("слабкий збіг із записом межі власника йде до моделі", () => {
    expect(categorizeFoodWithBasis("Круасан з шинкою та сиром").basis).toBe(
      "corpus-partial",
    );
  });

  it("правило форми кешем не перекривається", () => {
    const base = categorizeFoodWithBasis("Горіхи в шоколаді");
    expect(base.basis).toBe("form-rule");
    expect(
      categorizeFoodWithDecision("Горіхи в шоколаді", () => "nuts_seeds").id,
    ).toBe(base.category.id);
  });

  it("невідомий id відкидається, лишається детермінована категорія", () => {
    expect(categorizeFoodWithDecision("Нут", () => "not_a_category").id).toBe(
      "other",
    );
  });

  it("без рішення поведінка не змінилась", () => {
    expect(categorizeFoodWithDecision("Нут", () => undefined).id).toBe("other");
    expect(categorizeFoodWithDecision("Нут").id).toBe("other");
  });

  it("groupItemsByCategory переносить спірну позицію в групу з рішення", () => {
    const items = [{ name: "Нут" }, { name: "Молоко" }];
    const groups = groupItemsByCategory(items, (n) =>
      n === "Нут" ? "legumes" : undefined,
    );
    const byId = Object.fromEntries(
      groups.map((g) => [g.cat.id, g.items.map((x) => x.item.name)]),
    );
    expect(byId["legumes"]).toEqual(["Нут"]);
    expect(byId["dairy_eggs"]).toEqual(["Молоко"]);
    expect(byId["other"]).toBeUndefined();
  });
});
