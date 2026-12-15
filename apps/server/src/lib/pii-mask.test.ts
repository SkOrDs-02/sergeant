import { describe, expect, it } from "vitest";

import { maskPii, maskPiiObject } from "./pii-mask.js";

describe("maskPii", () => {
  it("masks common identifiers in plain text", () => {
    const masked = maskPii(
      "Email test.user+tag@example.com, phone +380501112233, IBAN UA123456789012345678901234567, card 4111-1111-1111-1111, ІПН 1234567890",
    );

    expect(masked).toContain("[email]");
    expect(masked).toContain("[phone]");
    expect(masked).toContain("[iban]");
    expect(masked).toContain("[card]");
    expect(masked).toContain("[taxid]");
    expect(masked).not.toContain("test.user+tag@example.com");
    expect(masked).not.toContain("+380501112233");
  });

  it("masks a card number written without separators", () => {
    const masked = maskPii("оплата картка 4111111111111111 магазин");
    expect(masked).toBe("оплата картка [card] магазин");
    expect(maskPii("4111 1111 1111 1111")).toBe("[card]");
  });

  it("does not touch ordinary amounts and short numbers", () => {
    expect(maskPii("рахунок 12345 на 1500.50 грн")).toBe(
      "рахунок 12345 на 1500.50 грн",
    );
  });

  it("is safe to apply repeatedly", () => {
    const once = maskPii("buyer@example.com paid with 4111 1111 1111 1111");

    expect(maskPii(once)).toBe(once);
  });
});

describe("maskPii: телефони й IBAN з роздільниками (priv-19)", () => {
  it.each([
    "+38 (067) 123-45-67",
    "+38 (067) 123 45 67",
    "+380 67 123 45 67",
    "+380 (67) 123-45-67",
    "+380-67-123-45-67",
    "+38 067 123 45 67",
    "+38067 1234567",
    "38 067 123 45 67",
    "067-123-45-67",
    "067 123 45 67",
    "(067) 123-45-67",
    "(067)123-45-67",
    "067\u00a0123\u00a045\u00a067",
    "+380671234567",
    "0671234567",
  ])("маскує телефон %j", (phone) => {
    expect(maskPii(`тел. ${phone}, дякую`)).toBe("тел. [phone], дякую");
  });

  it.each([
    "UA21 3223 1300 0002 6007 2335 6600 1",
    "UA213223130000026007233566001",
    "ua21 3223 1300 0002 6007 2335 6600 1",
    "UA21\u00a03223\u00a01300\u00a00002\u00a06007\u00a02335\u00a06600\u00a01",
    "UA 21 322313 0000026007233566001",
  ])("маскує IBAN %j цілком, без хвостів", (iban) => {
    expect(maskPii(`IBAN ${iban}.`)).toBe("IBAN [iban].");
  });

  it("не вирізає «телефон» із довшого числа і не чіпає суми й дати", () => {
    for (const text of [
      "рахунок 12345 на 1500.50 грн",
      "2026-11-21 о 10:30",
      "витрати 100 200 300 400",
      "ID 90671234567890",
      "0 123 45 67",
      "UA21 3223 1300",
    ]) {
      expect(maskPii(text), text).not.toContain("[phone]");
      expect(maskPii(text), text).not.toContain("[iban]");
    }
  });

  it("ідемпотентно", () => {
    const once = maskPii(
      "+38 (067) 123-45-67 і UA21 3223 1300 0002 6007 2335 6600 1",
    );
    expect(maskPii(once)).toBe(once);
  });
});

/**
 * Попередня (квадратична) форма email-регекса. Лишена ТІЛЬКИ тут, щоб на малих
 * входах довести, що перепис не змінив маскування там, де воно було правильним.
 * На великих входах її запускати не можна: це і є rel-07.
 */
const LEGACY_EMAIL = /\b[a-z0-9._%+-]+@[a-z0-9.]+\.[a-z]{2,}\b/gi;

const EMAIL_CORPUS = [
  "buyer@example.com",
  "test.user+tag@example.com",
  "first.last@sub.domain.example.co.uk",
  "a_b%c@x.io",
  "UPPER.Case@Example.COM",
  "mail me: ivan@example.com, thanks",
  "(ivan@example.com)",
  "<ivan@example.com>",
  "mailto:ivan@example.com?subject=hi",
  "Іван ivan@example.com пише",
  "ivan@example.com та olya@example.org",
  "ivan@example.com.",
  "x@y..com",
  "two@@example.com",
  "no at sign here, just text.com",
  "a@b",
  "a@b.c",
  "@example.com",
  "user@",
  "card 4111-1111-1111-1111 user@example.com tel 0501112233",
];

describe("maskPii: email, еквівалентність старій формі", () => {
  it.each(EMAIL_CORPUS)("збігається зі старою формою: %s", (input) => {
    // Корпус підібрано без навмисних розбіжностей: вони (дефіс у домені,
    // довші за RFC частини) перелічені явно в тесті нижче.
    expect(maskPii(input)).toBe(
      maskPii(input.replace(LEGACY_EMAIL, "[email]")),
    );
  });

  it("плюс-адреса, піддомени й кирилиця поруч маскуються цілою адресою", () => {
    expect(maskPii("Пиши на ivan.p+shop@mail.kyiv.ua, дякую")).toBe(
      "Пиши на [email], дякую",
    );
    expect(maskPii("Іванivan@example.com")).toBe("[email]");
    expect(maskPii("a@x.com;b@y.org")).toBe("[email];[email]");
  });

  it.each([
    "a@x.com.b@y.org",
    "a@x.com-b@y.org",
    "a@x.com+b@y.org",
    "a@x.com%b@y.org",
    "ivan@gmail.com-olya@gmail.com",
    "ivan@example.com.ua+promo@x.com",
    "a@x.com.b@y.org.c@z.net",
    "a@x.com--b@y.org",
  ])("ланцюжок адрес без пробілу не лишає жодної в клірі: %s", (input) => {
    // Регрес look-behind-форми: друга адреса після `.`/`-`/`+`/`%` не мала
    // дозволеного старту й ішла до LLM відкритим текстом.
    expect(maskPii(input)).not.toContain("@");
    expect(maskPii(input)).toContain("[email]");
  });

  it("ланцюжок: кількість масок збігається з кількістю адрес", () => {
    expect(maskPii("a@x.com.b@y.org")).toBe("[email][email]");
    expect(maskPii("ivan@gmail.com-olya@gmail.com")).toBe("[email][email]");
    expect(maskPii("a@x.com.b@y.org.c@z.net")).toBe("[email][email][email]");
  });

  it("не губить маскування там, де стара форма його губила або була вузькою", () => {
    // Дефіс у домені: стара форма не маскувала зовсім.
    expect(maskPii("user@my-host.com")).toBe("[email]");
    expect(maskPii("user@my-host.example-site.org")).toBe("[email]");
    // Локальна частина довша за RFC-64: маскується ЦІЛКОМ, без видимого хвоста.
    const long = `${"a".repeat(100)}@example.com`;
    expect(maskPii(long)).toBe("[email]");
    // Мітка домену довша за RFC-63: так само цілком.
    expect(maskPii(`u@${"b".repeat(80)}.com`)).toBe("[email]");
  });

  it("не маскує те, що не є адресою", () => {
    expect(maskPii("price 100-200 and a.b.c")).toBe("price 100-200 and a.b.c");
    expect(maskPii("a@b")).toBe("a@b");
    expect(maskPii("user@")).toBe("user@");
    expect(maskPii("@x.io")).toBe("@x.io");
  });
});

/**
 * ReDoS-гейт (аудит 2026-10-01, rel-07). До переписування email-регекса
 * 8000 символів "a-" давали ~70 мс, 50 таких повідомлень ~3,5 с, а context у
 * 40000 символів ~1,9 с синхронно в main thread перед викликом LLM.
 *
 * Поріг свідомо не «ледве швидко»: лінійна форма робить 8000 символів за
 * частки мілісекунди, а квадратична на 8000 вже далеко за 50 мс, тож 50 мс
 * ловить регрес без флейків на повільному CI. Додатково міряємо ЗРОСТАННЯ:
 * вхід ×8 не може коштувати більше ніж у десятки разів, а квадратичний
 * коштував би ×64.
 */
describe("maskPii: захист від ReDoS (rel-07)", () => {
  const ADVERSARIAL_UNITS = [
    "a-",
    "a.",
    "-",
    ".",
    "a",
    "a-a.",
    "a%+_.-",
    "a@",
    "a@a.",
    "1-",
    // Правила 2026-12-15: кирилична пошта, нік, паспорт, підпис ІПН.
    "я-",
    "я.",
    "я@я.",
    "@",
    "@a",
    "@aaaa.",
    "t.me/",
    "АВ ",
    "АВ№",
    "код ",
    "ІПН ",
    "ІПН 123456789 ",
  ];

  function timeMs(fn: () => void): number {
    const start = performance.now();
    fn();
    return performance.now() - start;
  }

  it.each(ADVERSARIAL_UNITS)(
    "8000+ символів %j маскується менш ніж за 50 мс",
    (unit) => {
      const input = unit.repeat(Math.ceil(8_000 / unit.length) + 1);
      expect(input.length).toBeGreaterThanOrEqual(8_000);
      // Прогрів JIT, щоб не міряти компіляцію регекса.
      maskPii(input);
      const elapsed = timeMs(() => maskPii(input));
      expect(elapsed).toBeLessThan(50);
    },
  );

  it.each([
    "0 ",
    "0-",
    "00 ",
    "000 ",
    "067 1",
    "+38 (",
    "+380 6",
    "(0",
    "UA1 ",
    "UA",
    "1 ",
  ])(
    "цифри/пробіли %j ×N для телефона й IBAN (priv-19) лінійні: < 50 мс",
    (unit) => {
      const input = unit.repeat(Math.ceil(20_000 / unit.length) + 1);
      maskPii(input);
      expect(timeMs(() => maskPii(input))).toBeLessThan(50);
    },
  );

  it("доменна частина без `@`-колізій теж лінійна: a@ + 'a.'×N", () => {
    const input = `a@${"a.".repeat(5_000)}1`;
    maskPii(input);
    expect(timeMs(() => maskPii(input))).toBeLessThan(50);
    const input2 = `a@${"a-".repeat(5_000)}`;
    maskPii(input2);
    expect(timeMs(() => maskPii(input2))).toBeLessThan(50);
  });

  it("повний шлях чату: 50 повідомлень по 8000 + context 40000 < 50 мс сумарно", () => {
    const message = "a-".repeat(4_000);
    const context = "a-".repeat(20_000);
    maskPii(message);
    const elapsed = timeMs(() => {
      for (let i = 0; i < 50; i += 1) maskPii(message);
      maskPii(context);
    });
    expect(elapsed).toBeLessThan(50);
  });

  it("час росте лінійно, а не квадратично (вхід ×8 → не більш ніж ×24)", () => {
    const small = "a-".repeat(2_000);
    const large = "a-".repeat(16_000);
    // Порожній прогін для прогріву, потім медіана з 5 замірів, щоб один
    // GC-пік не зробив тест флейковим.
    maskPii(small);
    maskPii(large);
    const median = (input: string): number => {
      const samples = Array.from({ length: 5 }, () =>
        timeMs(() => maskPii(input)),
      ).sort((a, b) => a - b);
      return samples[2] as number;
    };
    const tSmall = Math.max(median(small), 0.5);
    const tLarge = median(large);
    expect(tLarge / tSmall).toBeLessThan(24);
  });

  it("не втрачає маскування в довгому тексті: адреса в кінці 100 КБ дефісів", () => {
    const input = `${"a-".repeat(50_000)} ivan@example.com`;
    const masked = maskPii(input);
    expect(masked.endsWith(" [email]")).toBe(true);
    expect(masked).not.toContain("ivan@example.com");
  });
});

describe("maskPii: рахунки й телефони інших країн (аудит 2026-12-15)", () => {
  it.each([
    "PL61109010140000071219812874",
    "PL61 1090 1014 0000 0712 1981 2874",
    "DE89370400440532013000",
    "DE89 3704 0044 0532 0130 00",
    "GB29NWBK60161331926819",
    "GB29 NWBK 6016 1331 9268 19",
    "NO9386011117947",
    "NO93 8601 1117 947",
  ])("IBAN %s маскується цілим", (iban) => {
    expect(maskPii(`рахунок ${iban}, дякую`)).toBe("рахунок [iban], дякую");
  });

  it.each([
    ["PL61109010140000071219812874 500 грн", "[iban] 500 грн"],
    ["PL61 1090 1014 0000 0712 1981 2874 500 грн", "[iban] 500 грн"],
    ["DE89 3704 0044 0532 0130 00 1200 EUR", "[iban] 1200 EUR"],
    ["NO93 8601 1117 947 50 kr", "[iban] 50 kr"],
    ["GB29 NWBK 6016 1331 9268 19 7 GBP", "[iban] 7 GBP"],
  ])("сума після рахунку %s лишається", (text, expected) => {
    expect(maskPii(text)).toBe(expected);
  });

  it("рахунок із помилкою в довжині все одно маскується", () => {
    // На один блок коротший за польські 28 знаків: точна гілка не бере,
    // бере вільна.
    expect(maskPii("рахунок PL61 1090 1014 0000 0712 1981, дякую")).toBe(
      "рахунок [iban], дякую",
    );
  });

  it.each([
    "+48 601 234 567",
    "+1 (415) 555-2671",
    "+44 20 7946 0958",
    "+4915112345678",
    "+372 5123 4567",
    "+45 12 34 56 78",
  ])("телефон %s маскується цілим", (phone) => {
    expect(maskPii(`набери ${phone} ввечері`)).toBe("набери [phone] ввечері");
  });

  it.each([
    // Сума з плюсом коротша за 10 цифр і лишається сумою.
    "+12 500 000 грн",
    "+12 500 000.00 грн",
    "дохід +125000, витрати -3200",
    "+500 -200 -300 -400",
    // Не рахунок: код не з реєстру, групи не по 4, малі літери.
    "GT86 TOYOTA SPORT CAR",
    "IT12 ABCD",
    "MD5 1234 5678 9012",
    "id:PL12abcdefghijklmnop",
  ])("не чіпає %s", (text) => {
    expect(maskPii(text)).toBe(text);
  });

  it("лінійний на тексті, що майже схожий на телефон і рахунок", () => {
    const input =
      "+1 2 3 4 5 6 7 8 9 0 1 2 3 4x ".repeat(2000) +
      "PL61 1090 1014 0000 0712 1981 287!".repeat(2000);
    const started = performance.now();
    maskPii(input);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("maskPii: правила з рішення власника 2026-12-15", () => {
  it.each([
    ["іван@пошта.укр", "[email]"],
    ["ivan@приклад.укр", "[email]"],
    ["Пиши на олена@укр.нет. Дякую", "Пиши на [email]. Дякую"],
    ["пошта:петро.іваненко@мій-домен.укр;", "пошта:[email];"],
  ])("пошта з кирилицею %j", (input, expected) => {
    expect(maskPii(input)).toBe(expected);
  });

  it.each([
    ["пиши @olena_k в телеграм", "пиши [nick] в телеграм"],
    ["мій нік @olena_k.", "мій нік [nick]."],
    ["інста @olena.k, пиши", "інста [nick], пиши"],
    ["t.me/olena_k", "[nick]"],
    ["канал https://t.me/Olena_K123.", "канал [nick]."],
    ["telegram.me/olena_k", "[nick]"],
  ])("нік у Telegram %j", (input, expected) => {
    expect(maskPii(input)).toBe(expected);
  });

  it.each([
    "ціна @ 50 грн",
    "іконка @2x",
    "@abc",
    "ivan@localhost",
    "a@b",
    "t.me/+AbCdEfGh",
    "сайт example.me/olena_k",
  ])("не нік: %j", (input) => {
    expect(maskPii(input)).toBe(input);
  });

  it.each([
    ["паспорт АВ 123456 виданий", "паспорт [passport] виданий"],
    ["МЕ123456", "[passport]"],
    ["серія КС №123456", "серія [passport]"],
    ["КС № 123456.", "[passport]."],
    ["АВ\u00a0123456", "[passport]"],
    // Разом і через «№» прийменник серією лишається: суму так не пишуть.
    ["ЗА123456", "[passport]"],
    ["НА №123456", "[passport]"],
  ])("паспорт-книжечка %j", (input, expected) => {
    expect(maskPii(input)).toBe(expected);
  });

  it.each([
    "ОПЛАТА ЗА 202611",
    "ПЕРЕКАЗ НА 150000 ГРН",
    "ДОГОВІР ВІД 010126",
    "ТОВ 123456",
    "АВ 1234567",
    "АВ 12345",
    "ав 123456",
    "AB 123456",
    "ЧЕК123456",
  ])("не паспорт: %j", (input) => {
    expect(maskPii(input)).toBe(input);
  });

  it.each([
    "4111 1111 1111 1111",
    "4242424242424242",
    "5555-5555-5555-4444",
    "4222222222222",
    "6304000000000000000",
  ])("картка з контрольною сумою Луна %j", (pan) => {
    expect(maskPii(`оплата ${pan} магазин`)).toBe("оплата [card] магазин");
  });

  it.each([
    // ТТН і штрихкод тієї ж довжини, що картка, але без контрольної суми.
    "ТТН 20450123456789",
    "штрихкод 4820024700016",
    "замовлення 1234 5678 9012 3456",
    "4111111111111112",
  ])("число без контрольної суми лишається як є: %j", (input) => {
    expect(maskPii(input)).toBe(input);
  });

  it.each([
    ["ІПН 3012345678", "ІПН [taxid]"],
    ["мій ІПН: 3012345678.", "мій ІПН: [taxid]."],
    ["РНОКПП 3012345678", "РНОКПП [taxid]"],
    ["іпн платника - 3012345678", "іпн платника - [taxid]"],
    [
      "ідентифікаційний номер платника податків: 3012345678",
      "ідентифікаційний номер платника податків: [taxid]",
    ],
    ["податковий номер 3012345678", "податковий номер [taxid]"],
    ["код 3012345678", "код [taxid]"],
    ["Код платника: 3012345678", "Код платника: [taxid]"],
  ])("ІПН після підпису %j", (input, expected) => {
    expect(maskPii(input)).toBe(expected);
  });

  it.each([
    "замовлення 3012345678",
    "сума 1234567890 копійок",
    "штрихкод 3012345678",
    "промокод 3012345678",
    "ІПН 301234567",
    "ІПН 31234567891",
    "код підтвердження з листа 3012345678",
    "ІПН\n3012345678",
  ])("10 цифр без підпису лишаються як є: %j", (input) => {
    expect(maskPii(input)).toBe(input);
  });

  it.each([
    // Контрольна цифра РНОКПП сходиться: маскується й без підпису.
    ["3012345670", "[taxid]"],
    ["*;101;3012345670;сплата податку", "*;101;[taxid];сплата податку"],
    ["платник 2345678919", "платник [taxid]"],
  ])(
    "10 цифр без підпису з контрольною цифрою РНОКПП %j",
    (input, expected) => {
      expect(maskPii(input)).toBe(expected);
    },
  );

  it.each([
    ["00380501112233", "[phone]"],
    ["тел 00380501112233.", "тел [phone]."],
  ])("український номер із префіксом 00 %j", (input, expected) => {
    expect(maskPii(input)).toBe(expected);
  });

  it("мобільний номер у хвості довгого числа без контрольної суми маскується", () => {
    expect(maskPii("1230501112233")).toBe("123[phone]");
    expect(maskPii("8103800671234568")).toBe("810380[phone]");
    // Хвіст без коду мобільного оператора телефоном не стає.
    expect(maskPii("ТТН 20450123456789")).toBe("ТТН 20450123456789");
    expect(maskPii("20450441234568")).toBe("20450441234568");
  });

  it("повторний прохід нічого не міняє", () => {
    const once = maskPii(
      "@olena_k іван@пошта.укр АВ 123456 ІПН 3012345678 4111 1111 1111 1111",
    );
    expect(once).toBe("[nick] [email] [passport] ІПН [taxid] [card]");
    expect(maskPii(once)).toBe(once);
  });
});

describe("maskPiiObject", () => {
  it("masks shallow and nested string leaves without mutating the input", () => {
    const input = {
      note: "call 0501112233",
      nested: {
        email: "person@example.com",
      },
      list: ["person@example.com"],
      count: 2,
      nil: null,
    };

    const masked = maskPiiObject(input);

    expect(masked).toEqual({
      note: "call [phone]",
      nested: {
        email: "[email]",
      },
      list: ["person@example.com"],
      count: 2,
      nil: null,
    });
    expect(input.nested.email).toBe("person@example.com");
  });
});
