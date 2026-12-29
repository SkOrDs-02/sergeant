import { describe, expect, it } from "vitest";
import {
  normalizeUaNumbers,
  parseExpenseSpeech,
  parseMealSpeech,
  parseUaNumber,
  parseWorkoutSetSpeech,
} from "./speechParsers";

describe("parseUaNumber", () => {
  it("parses pure digits", () => {
    expect(parseUaNumber("80")).toBe(80);
    expect(parseUaNumber("80.5")).toBe(80.5);
    expect(parseUaNumber("80,5")).toBe(80.5);
  });

  it("parses single Ukrainian word", () => {
    expect(parseUaNumber("вісімдесят")).toBe(80);
    expect(parseUaNumber("п'ять")).toBe(5);
  });

  it("parses compound Ukrainian numbers", () => {
    expect(parseUaNumber("сто двадцять п'ять")).toBe(125);
    expect(parseUaNumber("двісті п'ятдесят")).toBe(250);
    expect(parseUaNumber("одна тисяча двісті")).toBe(1200);
    expect(parseUaNumber("дві тисячі триста сорок")).toBe(2340);
  });

  it("returns null on non-numeric input", () => {
    expect(parseUaNumber("кава")).toBeNull();
    expect(parseUaNumber("")).toBeNull();
    expect(parseUaNumber("   ")).toBeNull();
  });

  it("normalizes every apostrophe form to the canonical key", () => {
    // Ключі словника канонічні (`ʼ`, U+02BC — канон §1.10), а Whisper і
    // клавіатури віддають три різні символи. Перевіряємо КОЖЕН окремо:
    // саме цей тест 2026-08-26 знеміс себе сам, коли після заміни символу
    // почав двічі перевіряти той самий, і десять числівників мовчки
    // перестали б розпізнаватись.
    const forms = ["'", "’", "ʼ"];
    // Санітарна перевірка, що це справді три РІЗНІ символи: без неї тест
    // знову зможе тихо виродитись у потрійну перевірку одного й того ж.
    expect(new Set(forms).size).toBe(3);
    for (const a of forms) {
      expect(parseUaNumber(`п${a}ять`)).toBe(5);
      expect(parseUaNumber(`дев${a}яносто`)).toBe(90);
      expect(normalizeUaNumbers(`сто двадцять п${a}ять гривень`)).toBe(
        "125 гривень",
      );
    }
  });
});

describe("normalizeUaNumbers", () => {
  it("replaces a single word number with digits", () => {
    expect(normalizeUaNumbers("вісімдесят кілограмів")).toBe("80 кілограмів");
  });

  it("replaces compound words with a single digit token", () => {
    expect(normalizeUaNumbers("сто двадцять п'ять гривень")).toBe(
      "125 гривень",
    );
    expect(normalizeUaNumbers("одна тисяча двісті")).toBe("1200");
  });

  it("preserves digit tokens unchanged", () => {
    expect(normalizeUaNumbers("80 кг 8 разів")).toBe("80 кг 8 разів");
  });

  it("handles multiple separate runs", () => {
    expect(normalizeUaNumbers("жим вісімдесят кілограмів вісім разів")).toBe(
      "жим 80 кілограмів 8 разів",
    );
  });

  it("preserves trailing punctuation on the last run word", () => {
    expect(normalizeUaNumbers("Жим, вісімдесят, вісім разів.")).toContain(
      "80,",
    );
    expect(normalizeUaNumbers("Жим, вісімдесят, вісім разів.")).toContain(
      "8 разів.",
    );
  });

  it("leaves non-number words untouched", () => {
    expect(normalizeUaNumbers("кава смачна")).toBe("кава смачна");
  });
});

describe("parseExpenseSpeech", () => {
  it("returns null on empty input", () => {
    expect(parseExpenseSpeech("")).toBeNull();
    expect(parseExpenseSpeech("   ")).toBeNull();
  });

  it("parses digit + currency", () => {
    const r = parseExpenseSpeech("кава 60 гривень");
    expect(r).not.toBeNull();
    expect(r?.amount).toBe(60);
    expect(r?.name).toMatch(/кава/i);
  });

  it("parses inflected currency form (гривень)", () => {
    expect(parseExpenseSpeech("таксі 250 гривень")?.amount).toBe(250);
    // Some Russian-Ukrainian transliterations Whisper emits
    expect(parseExpenseSpeech("таксі 250 гривен")?.amount).toBe(250);
  });

  it("parses word-form numbers", () => {
    const r = parseExpenseSpeech("кава шістдесят гривень");
    expect(r?.amount).toBe(60);
    expect(r?.name).toMatch(/кава/i);
  });

  it("parses compound word-form numbers", () => {
    const r = parseExpenseSpeech("продукти триста двадцять п'ять гривень");
    expect(r?.amount).toBe(325);
    expect(r?.name).toMatch(/продукти/i);
  });

  it("falls back to bare number when no currency unit", () => {
    expect(parseExpenseSpeech("кава 60")?.amount).toBe(60);
  });

  it("підставляє опис витрати без суми, якщо суму не продиктовано", () => {
    const spoken = "кава з молоком";
    expect(parseExpenseSpeech(spoken)).toEqual({
      name: "Кава з молоком",
      amount: null,
      raw: spoken,
    });
  });
});

describe("parseWorkoutSetSpeech", () => {
  it("returns null on empty input", () => {
    expect(parseWorkoutSetSpeech("")).toBeNull();
  });

  it("parses digit form (canonical)", () => {
    const r = parseWorkoutSetSpeech("жим 80 кг 8 разів");
    expect(r?.weight).toBe(80);
    expect(r?.reps).toBe(8);
    expect(r?.exerciseName).toMatch(/жим/i);
  });

  it("parses Ukrainian word-form numbers (Whisper short-utterance habit)", () => {
    const r = parseWorkoutSetSpeech("жим вісімдесят кілограмів вісім разів");
    expect(r?.weight).toBe(80);
    expect(r?.reps).toBe(8);
  });

  it("parses inflected unit forms", () => {
    expect(parseWorkoutSetSpeech("жим 80 кілограмів")?.weight).toBe(80);
    expect(parseWorkoutSetSpeech("жим 80 кілограм")?.weight).toBe(80);
    expect(parseWorkoutSetSpeech("жим 80 кг")?.weight).toBe(80);
    expect(parseWorkoutSetSpeech("8 повторень")?.reps).toBe(8);
    expect(parseWorkoutSetSpeech("8 повторів")?.reps).toBe(8);
    expect(parseWorkoutSetSpeech("8 повторення")?.reps).toBe(8);
    expect(parseWorkoutSetSpeech("8 разів")?.reps).toBe(8);
    expect(parseWorkoutSetSpeech("8 раз")?.reps).toBe(8);
  });

  it("parses English form", () => {
    const r = parseWorkoutSetSpeech("bench press 80 kg 8 reps");
    expect(r?.weight).toBe(80);
    expect(r?.reps).toBe(8);
  });

  it("parses lbs and converts to kg", () => {
    const r = parseWorkoutSetSpeech("bench press 180 lbs 8 reps");
    expect(r?.weight).toBe(82); // 180 * 0.453592 ≈ 81.65 → rounded
    expect(r?.reps).toBe(8);
  });

  it("returns parsed object with all-null metrics when nothing matches (caller must guard)", () => {
    const r = parseWorkoutSetSpeech("ой не виходить нічого");
    expect(r).not.toBeNull();
    expect(r?.weight).toBeNull();
    expect(r?.reps).toBeNull();
    expect(r?.sets).toBeNull();
  });
});

describe("parseMealSpeech", () => {
  it("returns null on empty input", () => {
    expect(parseMealSpeech("")).toBeNull();
  });

  it("parses digit form", () => {
    const r = parseMealSpeech("гречка 200 грам 180 ккал");
    expect(r?.grams).toBe(200);
    expect(r?.kcal).toBe(180);
    expect(r?.name).toMatch(/гречка/i);
  });

  it("parses word-form numbers (Whisper short-utterance habit)", () => {
    const r = parseMealSpeech("гречка двісті грамів");
    expect(r?.grams).toBe(200);
    expect(r?.name).toMatch(/гречка/i);
  });

  it("parses inflected unit forms", () => {
    expect(parseMealSpeech("гречка 200 грамів")?.grams).toBe(200);
    expect(parseMealSpeech("гречка 200 грама")?.grams).toBe(200);
    expect(parseMealSpeech("гречка 200 г")?.grams).toBe(200);
    expect(parseMealSpeech("курка 180 калорій")?.kcal).toBe(180);
    expect(parseMealSpeech("курка 180 кілокалорій")?.kcal).toBe(180);
  });

  it("parses combined kcal + grams", () => {
    const r = parseMealSpeech("омлет двісті грамів триста ккал");
    expect(r?.grams).toBe(200);
    expect(r?.kcal).toBe(300);
  });
});

/**
 * ТОЧНА назва, а не підрядок.
 *
 * Цей блок існує через конкретний провал: усі перевірки назви вище
 * написані як `toMatch(/кава/i)`, тобто «містить сказане слово». Коли
 * зачистка одиниць мовчки перестала працювати і опис ставав «Кава
 * гривень», ЖОДЕН із них не почервонів — підрядок «кава» там присутній.
 * Тест, що питає «чи є те, що я сказав», не може помітити «а ще є три
 * слова, яких я не казав».
 *
 * Причина самого багу — `\b` поруч із кирилицею. У JavaScript межа слова
 * визначена через ASCII-`\w`, тож `/\bкава/u.test("кава")` — false; регекс
 * не «іноді промахується», а не збігається ніколи. Розбір — у докстрінгу
 * `NOT_WORD_CHAR` у `speechParsers.ts`.
 *
 * Тому тут саме `toBe`. Порівняння на рівність — єдине, що ловить
 * ЗАЙВЕ у виводі; будь-яке `toMatch`/`toContain` пропустить його знову.
 */
describe("назва не несе одиниць виміру (точне порівняння)", () => {
  it("витрата: одиниця валюти не лишається в описі", () => {
    expect(parseExpenseSpeech("кава сорок п'ять гривень")?.name).toBe("Кава");
    expect(parseExpenseSpeech("кава 45 гривень")?.name).toBe("Кава");
    expect(parseExpenseSpeech("продукти 320 грн")?.name).toBe("Продукти");
    expect(parseExpenseSpeech("обід 150 ₴")?.name).toBe("Обід");
    expect(parseExpenseSpeech("таксі 200")?.name).toBe("Таксі");
  });

  it("витрата: назва з двох слів лишається цілою", () => {
    expect(parseExpenseSpeech("бізнес ланч 250 гривень")?.name).toBe(
      "Бізнес ланч",
    );
  });

  it("тренування: кілограми й повтори не лишаються в назві вправи", () => {
    expect(
      parseWorkoutSetSpeech("жим вісімдесят кілограмів вісім разів")
        ?.exerciseName,
    ).toBe("Жим");
    expect(
      parseWorkoutSetSpeech("жим штанги 80 кг 8 разів")?.exerciseName,
    ).toBe("Жим штанги");
    expect(
      parseWorkoutSetSpeech("присідання 100 кг 5 повторень")?.exerciseName,
    ).toBe("Присідання");
  });

  it("їжа: грами, калорії й білок не лишаються в назві страви", () => {
    expect(parseMealSpeech("гречка 200 грам 180 ккал")?.name).toBe("Гречка");
    expect(
      parseMealSpeech("гречка двісті грам сто вісімдесят калорій")?.name,
    ).toBe("Гречка");
    expect(parseMealSpeech("омлет 250 грам 30 г білка")?.name).toBe("Омлет");
    expect(parseMealSpeech("овочевий салат 150г 45 калорій")?.name).toBe(
      "Овочевий салат",
    );
  });

  // Окремий випадок, бо `г`/`гр` — префікси справжніх слів. Якби зачистка
  // знімала їх без кириличного lookahead, «гречка» стала б «речка».
  it("їжа: назва, що починається на «г», не обрізається", () => {
    expect(parseMealSpeech("гречка 200 г")?.name).toBe("Гречка");
    expect(parseMealSpeech("горіхи 50 г")?.name).toBe("Горіхи");
  });
});

/**
 * Чергування і↔о в корені. «підхід» → «підход-и»: форма множини міняє
 * голосну, тож альтернатива `підхід\p{L}*` не збігається з нею взагалі —
 * і найприродніше «3 підходи» не розпізнавалось.
 */
describe("відмінкові форми одиниць", () => {
  it("«підходи» (множина з чергуванням) дає sets", () => {
    expect(parseWorkoutSetSpeech("станова 120 кг 3 підходи")?.sets).toBe(3);
    expect(parseWorkoutSetSpeech("станова 120 кг 3 підходів")?.sets).toBe(3);
    expect(parseWorkoutSetSpeech("станова 120 кг 3 підхід")?.sets).toBe(3);
  });

  it("і назва при цьому лишається чистою", () => {
    expect(
      parseWorkoutSetSpeech("станова 120 кг 3 підходи")?.exerciseName,
    ).toBe("Станова");
  });
});

/**
 * НЕПРЯМІ ВІДМІНКИ — це не край, а звичайна усна українська.
 *
 * Таблиця числівників довго тримала лише називний, і коментар над нею
 * стверджував, що цього досить: мовляв, відмінюється одиниця, не число.
 * Для української це неправда. «Вісімдесяти кілограмів», «сорока
 * гривень», «пʼяти разів», «двохсот грамів» — саме так говорить людина,
 * яка не диктує роботові.
 *
 * Наслідок був різний за модулями і найгірший у Фізруку: там guard «усі
 * три null» мовчки викидав фразу — ні сету, ні помилки. У Фініку
 * запасний регекс на голе число рятував суму, але не завжди ту.
 */
describe("непрямі відмінки числівників", () => {
  it("витрата: родовий відмінок дає суму", () => {
    expect(parseExpenseSpeech("кава сорока гривень")?.amount).toBe(40);
    expect(parseExpenseSpeech("обід ста гривень")?.amount).toBe(100);
    expect(parseExpenseSpeech("книга двохсот гривень")?.amount).toBe(200);
    expect(parseExpenseSpeech("оренда пʼятдесяти тисяч гривень")?.amount).toBe(
      50000,
    );
  });

  it("тренування: вага й повтори в родовому", () => {
    const r = parseWorkoutSetSpeech("жим вісімдесяти кілограмів пʼяти разів");
    expect(r?.weight).toBe(80);
    expect(r?.reps).toBe(5);
    expect(r?.exerciseName).toBe("Жим");
  });

  it("тренування: паралельні форми на -ьох теж усні", () => {
    const r = parseWorkoutSetSpeech("станова трьох підходів по вісьмох разів");
    expect(r?.sets).toBe(3);
    expect(r?.reps).toBe(8);
    // Прийменник не має зависати в хвості назви.
    expect(r?.exerciseName).toBe("Станова");
  });

  it("їжа: грами й калорії в родовому", () => {
    const r = parseMealSpeech("гречка двохсот грамів ста вісімдесяти калорій");
    expect(r?.grams).toBe(200);
    expect(r?.kcal).toBe(180);
    expect(r?.name).toBe("Гречка");
  });

  // Прийменник знімається ЛИШЕ в хвості — інакше зникло б осмислене «на».
  it("прийменник усередині назви лишається", () => {
    expect(
      parseWorkoutSetSpeech("жим на похилій лаві 60 кг 10 разів")?.exerciseName,
    ).toBe("Жим на похилій лаві");
    expect(
      parseWorkoutSetSpeech("тяга у нахилі 70 кг 8 разів")?.exerciseName,
    ).toBe("Тяга у нахилі");
  });
});

/**
 * Дробові. «Дві з половиною тисячі» рвалось навпіл, бо прийменник «з»
 * не може бути в таблиці числівників, а пробіг числівників рветься на
 * будь-якому слові поза нею. Результат був «2 з половиною 1000».
 */
describe("дробові числівники", () => {
  it("«півтори» множиться на тисячу, а не приписується до неї", () => {
    expect(parseExpenseSpeech("кредит півтори тисячі гривень")?.amount).toBe(
      1500,
    );
    expect(normalizeUaNumbers("півтора кілограма")).toBe("1.5 кілограма");
  });

  it("«з половиною» додає піврозряду, а не рве число", () => {
    expect(
      parseExpenseSpeech("оренда дві з половиною тисячі гривень")?.amount,
    ).toBe(2500);
    expect(normalizeUaNumbers("три з половиною")).toBe("3.5");
  });

  /**
   * ЦИФРА + СЛОВО — одне число, а не два.
   *
   * Whisper віддає короткі числа цифрами, а великі розряди словом:
   * «2 з половиною тисячі», «3 тисячі». Пробіг числівників стартував лише
   * зі СЛОВА, тож цифра лишалась осторонь, а слова рахувались окремо:
   *
   *   «оренда 2 з половиною тисячі гривень» → «оренда 2 500 гривень» → 500
   *   «оренда 3 тисячі гривень»             → «оренда 3 1000 гривень» → 1000
   *
   * Помилка вп'ятеро і втричі — і мовчки, бо сума в полі є, просто не та.
   */
  it("цифра перед розрядом читається як одне число", () => {
    expect(
      parseExpenseSpeech("оренда 2 з половиною тисячі гривень")?.amount,
    ).toBe(2500);
    expect(parseExpenseSpeech("оренда 3 тисячі гривень")?.amount).toBe(3000);
    expect(normalizeUaNumbers("2 з половиною тисячі")).toBe("2500");
    expect(normalizeUaNumbers("3 тисячі")).toBe("3000");
    expect(parseUaNumber("2 з половиною тисячі")).toBe(2500);
  });

  // Цифра допускається ЛИШЕ першою в пробігу. Інакше сусідні числа
  // склеювались би: «2 5» стало б 7, а «купив 2 по 45» — 47.
  it("сусідні цифри НЕ склеюються", () => {
    expect(normalizeUaNumbers("2 5")).toBe("2 5");
    expect(normalizeUaNumbers("купив 2 по 45 гривень")).toBe(
      "купив 2 по 45 гривень",
    );
    expect(parseExpenseSpeech("молоко 2.5 відсотка 60 гривень")?.amount).toBe(
      60,
    );
  });

  // `parseUaNumber` читав ВЕСЬ рядок через `parseFloat`, а той зупиняється
  // на першому пробілі — звідси й бралась двійка замість 2500.
  it("parseUaNumber не обривається на пробілі", () => {
    expect(parseUaNumber("45")).toBe(45);
    expect(parseUaNumber("2,5")).toBe(2.5);
    expect(parseUaNumber("2 з половиною тисячі")).toBe(2500);
  });

  // «з» — звичайний прийменник, і склеювати його можна ЛИШЕ перед
  // «половиною», інакше постраждає кожна назва зі сполучником.
  it("прийменник «з» поза цією конструкцією не чіпається", () => {
    expect(normalizeUaNumbers("салат з гречкою 200 г")).toBe(
      "салат з гречкою 200 г",
    );
    expect(parseMealSpeech("салат з гречкою 200 г")?.name).toBe(
      "Салат з гречкою",
    );
  });
});

/**
 * МЕЖА СКЛАДНОСТІ на вході (CodeQL `js/polynomial-redos`).
 *
 * Регекси шукають «число + одиниця» з КОЖНОЇ позиції рядка, і на довгому
 * прогоні цифр ця форма квадратична за природою: жадібний `\d+` на n
 * позиціях дає n² кроків. Це не «зайвий бектрекінг», який лікується
 * формою регекса — перевірено й на атомарній емуляції через
 * lookahead + backreference, квадратика та сама.
 *
 * Заміряно ДО межі, на чотирьох парсерах разом: 20 000 цифр — 13.7 с,
 * 40 000 — 52.9 с. Вхід тут — транскрипт мовлення, тобто дані
 * користувача.
 *
 * Поріг у тесті навмисно грубий (2 с): чинна реалізація дає ~20 мс
 * незалежно від довжини, а зламана — десятки секунд. Запас на два
 * порядки, тож у CI це не мерехтітиме.
 */
describe("межа складності розбору", () => {
  it("довгий прогін цифр не підвішує парсери", () => {
    const evil = "1".repeat(200_000) + "я";
    const started = performance.now();
    parseExpenseSpeech(evil);
    parseWorkoutSetSpeech(evil);
    parseMealSpeech(evil);
    normalizeUaNumbers(evil);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("час не залежить від довжини входу", () => {
    const short = "1".repeat(5_000) + "я";
    const long = "1".repeat(100_000) + "я";
    const t1 = performance.now();
    parseExpenseSpeech(short);
    const shortMs = performance.now() - t1;
    const t2 = performance.now();
    parseExpenseSpeech(long);
    const longMs = performance.now() - t2;
    // Квадратика дала б тут різницю в 400 разів. Межа робить її ~1.
    expect(longMs).toBeLessThan(Math.max(shortMs * 10, 500));
  });

  // Межа не має зачіпати реальні фрази — вони на два порядки коротші.
  it("звичайна команда розбирається як і раніше", () => {
    expect(parseExpenseSpeech("кава 45 гривень")?.amount).toBe(45);
    expect(parseWorkoutSetSpeech("жим 80 кг 8 разів")?.weight).toBe(80);
    expect(parseMealSpeech("гречка 200 грам 180 ккал")?.kcal).toBe(180);
  });
});

// ── Розмовні форми, які раніше ламались ────────────────────────────────────
//
// Кожен блок нижче відповідає одній знахідці прогону 2026-09-13 по реальних
// фразах. Позитивний випадок стоїть у парі з негативним там, де негативний
// сам собою міг би бути зеленим із хибної причини.
describe("розряди числівника (складене число vs два числа)", () => {
  it("не склеює два числівники одного розряду", () => {
    // «пʼять три» — не 8. Саме ця сума давала «присів сто на пʼять три
    // підходи» → 8 підходів: число хибне, але правдоподібне.
    expect(normalizeUaNumbers("пʼять три")).toBe("5 3");
    expect(parseWorkoutSetSpeech("присів сто на пʼять три підходи")?.sets).toBe(
      3,
    );
  });

  it("складене число за спаданням розряду лишається одним числом", () => {
    // Якорь до попереднього: та сама механіка мусить ДОДАВАТИ, коли розряд
    // спадає. Без цієї перевірки «не склеює» було б зеленим і на парсері,
    // що не склеює нічого взагалі.
    expect(normalizeUaNumbers("сто двадцять пʼять")).toBe("125");
    expect(normalizeUaNumbers("вісімдесят вісім")).toBe("88");
    expect(normalizeUaNumbers("сорока пʼяти")).toBe("45");
  });

  it("множник продовжує пробіг попри зростання розряду", () => {
    expect(normalizeUaNumbers("дві тисячі двісті")).toBe("2200");
    expect(parseExpenseSpeech("обід дві сотні")?.amount).toBe(200);
    expect(parseExpenseSpeech("обід дві з половиною сотні")?.amount).toBe(250);
  });
});

describe("«гр» у валюті не зʼїдає грами", () => {
  it("бере суму з гривень, а не з грамів", () => {
    const r = parseExpenseSpeech("сир двісті грамів сто пʼятдесят гривень");
    expect(r?.amount).toBe(150);
    expect(r?.name).toBe("Сир");
  });

  it("скорочена валюта далі працює", () => {
    expect(parseExpenseSpeech("продукти 320 грн")?.amount).toBe(320);
  });
});

describe("розмовні форми тренування", () => {
  it("«X на Y» дає вагу і повтори", () => {
    const r = parseWorkoutSetSpeech("жим лежачи вісімдесят на вісім");
    expect(r?.weight).toBe(80);
    expect(r?.reps).toBe(8);
    expect(r?.exerciseName).toBe("Жим лежачи");
  });

  it("явні одиниці мають пріоритет над «на»", () => {
    // Здогад не має перезаписувати сказане прямо.
    const r = parseWorkoutSetSpeech("жим 80 кг на 8 разів");
    expect(r?.weight).toBe(80);
    expect(r?.reps).toBe(8);
  });

  it.each(["жим 80 кг на вісім", "жим вісімдесят на вісім повторів"])(
    "доповнює показник без одиниці в команді «%s»",
    (spoken) => {
      expect(parseWorkoutSetSpeech(spoken)).toMatchObject({
        exerciseName: "Жим",
        weight: 80,
        reps: 8,
      });
    },
  );

  it("«кіло» це кілограми", () => {
    expect(
      parseWorkoutSetSpeech("присідання сто кіло пʼять разів")?.weight,
    ).toBe(100);
    expect(
      parseWorkoutSetSpeech("жим на похилій лаві шістдесят кіло")?.exerciseName,
    ).toBe("Жим на похилій лаві");
  });

  it("«підходи по N» дає повтори, а не сміття в назві", () => {
    const r = parseWorkoutSetSpeech("три підходи по десять");
    expect(r?.sets).toBe(3);
    expect(r?.reps).toBe(10);
    expect(r?.exerciseName).toBeNull();
  });

  it.each([
    ["по 82,5 кг", 82.5],
    ["по 82.5 kg", 82.5],
    ["по 80 фунтів", 36],
    ["по 80 килограммов", 80],
    ["на 82,5 кг", 82.5],
    ["на 80 кг", 80],
  ] as const)("не зараховує вагу як повтори у фразі «%s»", (phrase, weight) => {
    expect(parseWorkoutSetSpeech("жим три підходи " + phrase)).toMatchObject({
      exerciseName: "Жим",
      sets: 3,
      weight,
      reps: null,
    });
  });

  it.each([
    "жим три підходи по 8, 82,5 кг",
    "жим три підходи по 8 з вагою 82,5 кг",
    "жим три підходи по 8 із вагою 82,5 кг",
  ])("зберігає назву й повтори перед вагою: %s", (spoken) => {
    expect(parseWorkoutSetSpeech(spoken)).toMatchObject({
      exerciseName: "Жим",
      sets: 3,
      weight: 82.5,
      reps: 8,
    });
  });

  it("зберігає ознаку нерозпізнаної ваги для перевірки карткою", () => {
    expect(
      parseWorkoutSetSpeech("жим три підходи по 8 з вагою 60"),
    ).toMatchObject({
      weight: null,
      exerciseName: expect.stringContaining("вагою"),
    });
  });
  it.each(["80 кг", "82,5 кг"])(
    "вага після «на» не дає повторів: %s",
    (weight) => {
      expect(parseWorkoutSetSpeech("жим 3 на " + weight)?.reps).toBeNull();
    },
  );

  it("прибирає обидва прийменники після розбору ваги й повторів", () => {
    expect(
      parseWorkoutSetSpeech("жим на похилій лаві по 82,5 кг на 8"),
    ).toMatchObject({
      exerciseName: "Жим на похилій лаві",
      weight: 82.5,
      reps: 8,
    });
  });
  it.each(["фунтів", "lb", "lbs"])(
    "зберігає повтори після ваги у %s без слова «разів»",
    (unit) => {
      expect(
        parseWorkoutSetSpeech("жим три підходи по 80 " + unit + " на 8"),
      ).toMatchObject({
        exerciseName: "Жим",
        weight: 36,
        reps: 8,
        sets: 3,
      });
    },
  );
  it("«по N кг» це вага, не повтори", () => {
    expect(parseWorkoutSetSpeech("жим по 80 кг")?.reps).toBeNull();
  });
});

describe("розмовні форми їжі", () => {
  it("«грамів білка» розпізнається як білок", () => {
    const r = parseMealSpeech(
      "омлет двісті пʼятдесят грамів тридцять грамів білка",
    );
    expect(r?.grams).toBe(250);
    expect(r?.protein).toBe(30);
    expect(r?.name).toBe("Омлет");
  });

  it("білок без ваги страви не стає вагою страви", () => {
    const r = parseMealSpeech("протеїн тридцять грамів білка");
    expect(r?.protein).toBe(30);
    expect(r?.grams).toBeNull();
  });

  it("зберігає вагу порції, якщо кількість білка сказано першою", () => {
    const spoken = "омлет тридцять грамів білка двісті пʼятдесят грамів";
    expect(parseMealSpeech(spoken)).toMatchObject({
      name: "Омлет",
      protein: 30,
      grams: 250,
    });
  });

  it("«мілілітрів» розпізнається як обʼєм", () => {
    const r = parseMealSpeech("йогурт пʼятсот мілілітрів");
    expect(r?.grams).toBe(500);
    expect(r?.name).toBe("Йогурт");
  });
});
