/**
 * Last validated: 2026-07-26
 * Status: Active
 *
 * AI-CONTEXT: маскування має два способи провалитись, і другий гірший за
 * перший. Недомаскували — витік. Перемаскували — «поради пусті», рівно те,
 * що founder заборонив рішенням #10. Тому половина асертів нижче про те,
 * чого чіпати НЕ можна.
 */
import { describe, expect, it } from "vitest";

import {
  PERSON_PLACEHOLDER,
  hasTransferParty,
  maskMachineText,
  maskUserText,
  normalizeKnownValues,
  redactKnownValues,
  redactTransferParties,
} from "./llmRedaction.js";

describe("normalizeKnownValues", () => {
  it("довші значення йдуть першими", () => {
    // Не косметика, а коректність: якщо спершу вирізати «Іван», то з
    // «Іван Петренко» лишиться «[особа] Петренко» — прізвище вціліє.
    expect(normalizeKnownValues(["Іван", "Іван Петренко"])).toEqual([
      "Іван Петренко",
      "Іван",
    ]);
  });

  it("викидає надто короткі значення", () => {
    // «Оля» як підрядок трапляється всередині звичайних слів; вирізати
    // трилітерні значення означає покришити половину описів.
    expect(normalizeKnownValues(["Оля", "Олена"])).toEqual(["Олена"]);
  });

  it("викидає значення без жодної літери", () => {
    // Чисті номери — робота класу А (`maskPii`), не наша.
    expect(normalizeKnownValues(["1234567890"])).toEqual([]);
  });

  it("дедуплікує без урахування регістру", () => {
    expect(normalizeKnownValues(["Петренко", "петренко"])).toEqual([
      "Петренко",
    ]);
  });

  it("нулі й undefined не ламають нормалізацію", () => {
    expect(normalizeKnownValues([null, undefined, "Петренко"])).toEqual([
      "Петренко",
    ]);
  });
});

describe("redactKnownValues", () => {
  it("вирізає імʼя контрагента з опису переказу", () => {
    expect(
      redactKnownValues("Від: Іван Петренко, дякую", ["Іван Петренко"]),
    ).toBe(`Від: ${PERSON_PLACEHOLDER}, дякую`);
  });

  it("не чіпає слово, всередині якого випадково лежить значення", () => {
    // Найдорожчий баг цього модуля: заміна підрядка без меж слова. Якби
    // межі не працювали, «Петренківська» стала б «[особа]ківська» — і
    // тихо, бо жоден тип не заперечить.
    expect(redactKnownValues("вулиця Петренківська", ["Петренко"])).toBe(
      "вулиця Петренківська",
    );
  });

  it("межі слова працюють на кирилиці, а не лише на латині", () => {
    // `\b` у JS рахує межею будь-який не-ASCII символ, тому наївний
    // `\bІван\b` спрацював би там, де не мав. Перевіряємо саме кирилицю.
    expect(redactKnownValues("Іванченко переказав", ["Іван"])).toBe(
      "Іванченко переказав",
    );
    expect(redactKnownValues("Іван переказав", ["Іван"])).toBe(
      `${PERSON_PLACEHOLDER} переказав`,
    );
  });

  it("регістр не рятує від вирізання", () => {
    expect(redactKnownValues("від ІВАН ПЕТРЕНКО", ["Іван Петренко"])).toBe(
      `від ${PERSON_PLACEHOLDER}`,
    );
  });

  it("порожній список значень лишає текст як є", () => {
    expect(redactKnownValues("Сільпо на Хрещатику", [])).toBe(
      "Сільпо на Хрещатику",
    );
  });

  it("спецсимволи у значенні не стають регекспом", () => {
    // Імʼя з дужкою зламало б `new RegExp` без екранування — і впав би
    // весь чат, а не одне маскування.
    expect(() => redactKnownValues("текст", ["ТОВ (Ромашка)"])).not.toThrow();
    expect(
      redactKnownValues("платіж ТОВ (Ромашка) ok", ["ТОВ (Ромашка)"]),
    ).toBe(`платіж ${PERSON_PLACEHOLDER} ok`);
  });
});

describe("maskUserText", () => {
  it("маскує ідентифікатори класу А", () => {
    const masked = maskUserText("пиши на ivan@mail.com або +380671234567");
    expect(masked).toContain("[email]");
    expect(masked).toContain("[phone]");
  });

  it("телефон і IBAN у банківському написанні не йдуть до LLM у клірі (priv-19)", () => {
    const masked = maskUserText(
      "дзвони +38 (067) 123-45-67, переказ на UA21 3223 1300 0002 6007 2335 6600 1",
    );
    expect(masked).toBe("дзвони [phone], переказ на [iban]");
  });

  it("друга адреса в ланцюжку через `.`/`-`/`+` не йде до LLM у клірі", () => {
    for (const text of [
      "a@x.com.b@y.org",
      "ivan@gmail.com-olya@gmail.com",
      "ivan@example.com.ua+promo@x.com",
    ]) {
      expect(maskUserText(text)).not.toContain("@");
    }
  });

  it("НЕ вирізає імена — це клас В, відкладений власником", () => {
    // Головний асерт файлу і навмисно зворотний до інтуїції «маскуй
    // більше». Текст користувача під клас Б не потрапляє: вирізане імʼя
    // без повернення у відповідь дало б «[особа] винна тобі 500».
    expect(maskUserText("скільки я винен Олені Петренко")).toBe(
      "скільки я винен Олені Петренко",
    );
  });
});

describe("maskMachineText", () => {
  it("застосовує обидва класи", () => {
    const masked = maskMachineText(
      "Від: Іван Петренко, ivan@mail.com, 500 грн",
      ["Іван Петренко"],
    );
    expect(masked).toBe(`Від: ${PERSON_PLACEHOLDER}, [email], 500 грн`);
  });

  it("ланцюжок адрес у склеєному контексті маскується цілком", () => {
    const masked = maskMachineText("Контакти: a@x.com.b@y.org, ok", []);
    expect(masked).toBe("Контакти: [email][email], ok");
  });

  it("суми, категорії й назви крамниць лишаються недоторканими", () => {
    // Пряма перевірка другої половини рішення #10. Якщо цей асерт колись
    // впаде — маскування зʼїло сенс порад, і це регресія, а не «стало
    // безпечніше».
    const text = "Сільпо, продукти, 342.50 грн, картка ***1234";
    expect(maskMachineText(text, ["Іван Петренко"])).toBe(text);
  });

  it("ідемпотентне — повторний прохід нічого не змінює", () => {
    // Маска стоїть у кількох місцях конвеєра; накладання не має
    // перетворювати «[особа]» на «[[особа]]».
    const once = maskMachineText("Від: Іван Петренко", ["Іван Петренко"]);
    expect(maskMachineText(once, ["Іван Петренко"])).toBe(once);
  });
});

describe("redactTransferParties (аудит 2026-12-15, M3)", () => {
  const P = PERSON_PLACEHOLDER;

  it.each([
    ["Від: Олена Ш.", `Від: ${P}`],
    ["Від: Петренко Іван;UA21", `Від: ${P};UA21`],
    ["Кому: Іван Петренко, дякую", `Кому: ${P}, дякую`],
    ["ВІД: ІВАН ПЕТРЕНКО", `ВІД: ${P}`],
    ["Від: Петренко І.І. 500 грн", `Від: ${P} 500 грн`],
    ["Від: І. Петренко", `Від: ${P}`],
    ["Від: Мар'яна О'Коннор-Шевченко", `Від: ${P}`],
    ["Переказ від Олега: «перевір»", `Переказ від ${P}: «перевір»`],
    ["From: John Smith", `From: ${P}`],
    ["Отримувач: Ганна К.", `Отримувач: ${P}`],
    ["+500 грн | Від: Олена Ш. | 12.12", `+500 грн | Від: ${P} | 12.12`],
  ])("%s", (input, expected) => {
    expect(redactTransferParties(input)).toBe(expected);
    expect(hasTransferParty(input)).toBe(true);
  });

  it("крапка після повного слова це кінець речення, а не імені", () => {
    expect(redactTransferParties("Від: Олена. Дякую за каву")).toBe(
      `Від: ${P}. Дякую за каву`,
    );
  });

  it.each([
    // Бізнес із правовою формою лишається: назви крамниць ідуть як є.
    "Від: ТОВ Сільпо-Фуд",
    "Від: ФОП Іваненко І.І.",
    "Кому: LLC Wolt",
    // Немає маркера з двокрапкою або після нього не імʼя.
    "Від 2026-11-18 (PR-T1)",
    "Від стадії 3 це безумовний крок",
    "Переказ на картку",
    "Переказ на свою картку 5375***1234",
    "Переказ від 12.12",
    "Кому: мамі на ліки",
    "Завідувач: Іван",
    "Сільпо, продукти, 342.50 грн",
    "Олена Ш.",
  ])("не чіпає: %s", (input) => {
    expect(redactTransferParties(input)).toBe(input);
    expect(hasTransferParty(input)).toBe(false);
  });

  it("людина після бізнесу в тому самому описі не ховається за ним", () => {
    const text = "Від: ТОВ Сільпо-Фуд, Кому: Олена Ш.";
    expect(hasTransferParty(text)).toBe(true);
    expect(redactTransferParties(text)).toBe(`Від: ТОВ Сільпо-Фуд, Кому: ${P}`);
  });

  it("два маркери поспіль без розділювача: друге імʼя не лишається", () => {
    expect(redactTransferParties("Від: Олена Ш. Кому: Іван Петренко")).toBe(
      `Від: ${P} Кому: ${P}`,
    );
    expect(redactTransferParties("Від: Олена Коваль Отримувач: Іван П.")).toBe(
      `Від: ${P} Отримувач: ${P}`,
    );
    expect(redactTransferParties("Кому: Іван Петренко Переказ від Олега")).toBe(
      `Кому: ${P} Переказ від ${P}`,
    );
  });

  it("бізнес, а за ним маркер без розділювача: людина не ховається в назві", () => {
    const text = "Від: ТОВ Сільпо Кому: Олена Ш.";
    expect(hasTransferParty(text)).toBe(true);
    expect(redactTransferParties(text)).toBe(`Від: ТОВ Сільпо Кому: ${P}`);
  });

  it("прізвище, що починається як маркер, лишається частиною імені", () => {
    expect(redactTransferParties("From: John Toms")).toBe(`From: ${P}`);
    expect(redactTransferParties("Кому: Олена Відправникова")).toBe(
      `Кому: ${P}`,
    );
  });

  it("слово-маркер без двокрапки це прізвище, а не межа імені", () => {
    expect(redactTransferParties("Від: Іван Платник")).toBe(`Від: ${P}`);
    expect(redactTransferParties("Кому: Олена Переказ, дякую")).toBe(
      `Кому: ${P}, дякую`,
    );
    expect(redactTransferParties("From: To Lam")).toBe(`From: ${P}`);
  });

  it("нерозривний пробіл після маркера й між словами імені", () => {
    expect(redactTransferParties("Від:\u00a0Олена Ш.")).toBe(`Від:\u00a0${P}`);
    expect(redactTransferParties("Кому: Іван\u00a0Петренко")).toBe(
      `Кому: ${P}`,
    );
    expect(hasTransferParty("Переказ від\u00a0Олега")).toBe(true);
    // Правова форма впізнається і через нерозривний пробіл.
    expect(redactTransferParties("Від: ТОВ\u00a0Сільпо")).toBe(
      "Від: ТОВ\u00a0Сільпо",
    );
    expect(hasTransferParty("Від: ТОВ\u00a0Сільпо")).toBe(false);
  });

  it("імʼя з малої літери лишається: це межа шаблону (клас В)", () => {
    expect(redactTransferParties("Від: олена")).toBe("Від: олена");
    expect(redactTransferParties("Кому: мамі на ліки")).toBe(
      "Кому: мамі на ліки",
    );
    expect(hasTransferParty("To: netflix")).toBe(false);
  });

  it("ідемпотентне", () => {
    const once = redactTransferParties("Від: Олена Ш., Кому: Іван П.");
    expect(once).toBe(`Від: ${P}, Кому: ${P}`);
    expect(redactTransferParties(once)).toBe(once);
  });

  it("лінійний час на ворожому вході", () => {
    const hostile = `Від: ${"А ".repeat(40_000)}${"Від: ".repeat(10_000)}`;
    const startedAt = performance.now();
    redactTransferParties(hostile);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });

  it("maskMachineText ловить сторону переказу без списку відомих імен", () => {
    expect(maskMachineText("Від: Олена Ш., 500 грн", [])).toBe(
      `Від: ${P}, 500 грн`,
    );
  });

  it("відоме значення, що покриває лише частину імені, не лишає прізвище", () => {
    // Клас Б лишав «Від: [особа] Петренко», і шаблон не впізнавав прізвище
    // за плейсхолдером.
    expect(maskMachineText("Від: Іван Петренко", ["Іван"])).toBe(`Від: ${P}`);
    expect(maskMachineText("Від: Петренко Іван", ["Іван"])).toBe(`Від: ${P}`);
    expect(maskMachineText("Кому: Олена Ш., борг Іван", ["Іван"])).toBe(
      `Кому: ${P}, борг ${P}`,
    );
  });

  it("відоме імʼя з малою часткою маскується цілим, клас Б іде першим", () => {
    // Шаблон сам узяв би лише «Олена» й зупинився на «ван».
    expect(maskMachineText("Від: Олена ван Дейк", ["Олена ван Дейк"])).toBe(
      `Від: ${P}`,
    );
  });

  it("уже замаскована сторона переказу не змінюється", () => {
    expect(redactTransferParties(`Від: ${P}, 500 грн`)).toBe(
      `Від: ${P}, 500 грн`,
    );
  });

  it("maskUserText сторони переказу не чіпає: це текст людини (клас В)", () => {
    expect(maskUserText("напиши: Від: Олена Ш.")).toBe("напиши: Від: Олена Ш.");
  });
});
