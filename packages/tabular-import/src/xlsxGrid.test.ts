import { describe, expect, it } from "vitest";
import {
  canonicalNumberString,
  columnRefToIndex,
  decodeXmlEntities,
  excelSerialToDateString,
  isXlsxZip,
  XlsxFormatError,
  xlsxToGrid,
} from "./xlsxGrid.js";
import { readZip } from "./zipReader.js";
import { makeXlsx, makeZip } from "./__fixtures__/makeXlsx.js";

describe("decodeXmlEntities", () => {
  it("розгортає іменовані, десяткові й шістнадцяткові сутності", () => {
    expect(decodeXmlEntities("АТБ &amp; Co &lt;1&gt;")).toBe("АТБ & Co <1>");
    expect(decodeXmlEntities("&#8212;")).toBe("—");
    expect(decodeXmlEntities("&#x2014;")).toBe("—");
    expect(decodeXmlEntities("&nbsp;")).toBe(" ");
  });

  it("лишає невідому сутність як є, не зʼїдаючи текст", () => {
    expect(decodeXmlEntities("&невідомо;")).toBe("&невідомо;");
    expect(decodeXmlEntities("&#x110000;")).toBe("&#x110000;");
  });

  it("рядок без '&' повертається без роботи", () => {
    expect(decodeXmlEntities("Сільпо")).toBe("Сільпо");
  });
});

describe("columnRefToIndex", () => {
  it.each([
    ["A1", 0],
    ["B12", 1],
    ["Z9", 25],
    ["AA1", 26],
    ["BC12", 54],
  ])("%s → %i", (ref, expected) => {
    expect(columnRefToIndex(ref)).toBe(expected);
  });
});

describe("excelSerialToDateString", () => {
  it("серіал без дробової частини → чиста дата", () => {
    expect(excelSerialToDateString(46250)).toBe("2026-08-16");
  });

  it("дробова частина стає часом", () => {
    expect(excelSerialToDateString(46250.5)).toBe("2026-08-16 12:00");
  });

  it("позамежні значення не вигадують дату", () => {
    expect(excelSerialToDateString(0)).toBeNull();
    expect(excelSerialToDateString(-5)).toBeNull();
    expect(excelSerialToDateString(9_999_999)).toBeNull();
    expect(excelSerialToDateString(Number.NaN)).toBeNull();
  });
});

describe("xlsxToGrid — календар книги XLSX", () => {
  it.each([
    '<workbookPr date1904="1"/>',
    "<workbookPr date1904='true' dateCompatibility='true'></workbookPr>",
  ])(
    "читає датові клітинки за календарем 1904 року (%s)",
    (workbookProperties) => {
      const book = makeXlsx({
        workbookProperties,
        sharedStrings: [],
        rows: [
          [
            { kind: "date", serial: 39267 },
            { kind: "date", serial: 39267.5 },
            { kind: "number", value: 39267 },
            { kind: "inline", text: "Комісія" },
          ],
          [
            { kind: "date", serial: 0 },
            { kind: "date", serial: -1 },
            { kind: "date", serial: 2_957_003 },
            { kind: "date", serial: 2_957_004 },
          ],
        ],
      });

      expect(xlsxToGrid(book)).toEqual([
        ["2011-07-05", "2011-07-05 12:00", "39267", "Комісія"],
        ["1904-01-01", "-1", "9999-12-31", "2957004"],
      ]);
    },
  );

  it.each([
    "",
    '<workbookPr date1904="0"/>',
    '<workbookPr date1904="false"/>',
    '<workbookPr date1904="true" dateCompatibility="0"/>',
    '<workbookPr date1904="1" dateCompatibility="false"/>',
  ])(
    "лишає календар 1900 року, якщо прапорець 1904 не діє (%s)",
    (workbookProperties) => {
      const book = makeXlsx({
        workbookProperties,
        sharedStrings: [],
        rows: [
          [
            { kind: "date", serial: 40729 },
            { kind: "date", serial: 0 },
          ],
        ],
      });

      expect(xlsxToGrid(book)).toEqual([["2011-07-05", "0"]]);
    },
  );

  it("читає властивості з префіксом SpreadsheetML на корені книги", () => {
    const book = makeXlsx({
      workbookPrefix: "m",
      workbookProperties: '<m:workbookPr date1904="1"/>',
      sharedStrings: [],
      rows: [[{ kind: "date", serial: 39267 }]],
    });

    expect(xlsxToGrid(book)).toEqual([["2011-07-05"]]);
  });

  it.each([
    '<ext:workbookPr xmlns:ext="urn:example" date1904="1"/>',
    '<!-- <workbookPr date1904="1"/> -->',
    `<workbookPr codeName="fake date1904='1'" date1904="0"/>`,
  ])("ігнорує сторонній прапорець календаря (%s)", (workbookProperties) => {
    const book = makeXlsx({
      workbookProperties,
      sharedStrings: [],
      rows: [[{ kind: "date", serial: 40729 }]],
    });

    expect(xlsxToGrid(book)).toEqual([["2011-07-05"]]);
  });
});

describe("canonicalNumberString", () => {
  it("прибирає шум плаваючої крапки", () => {
    // Шум РАХУЄМО, а не пишемо літералом: точний літерал
    // `-1234.5600000000001` не представний у double, і `no-loss-of-precision`
    // справедливо його забороняє. Обчислення дає той самий ефект, який
    // реально приїжджає з XLSX.
    expect(canonicalNumberString(0.1 + 0.2)).toBe("0.3");
    expect(canonicalNumberString(-(1234.56 * 3))).toBe("-3703.68");
  });

  it("цілі лишаються цілими, без експоненти", () => {
    expect(canonicalNumberString(20000)).toBe("20000");
    expect(canonicalNumberString(0)).toBe("0");
  });

  it("не-число дає порожній рядок", () => {
    expect(canonicalNumberString(Number.POSITIVE_INFINITY)).toBe("");
  });
});

// ─────────────────────────── Читання аркуша ──────────────────────────────

/** Збирає XLSX з довільним XML аркуша — для типів клітинок, яких
 * `makeXlsx` не вміє (formula-string, boolean, error, ISO-дата). */
function xlsxWithSheet(
  sheetInner: string,
  extra?: { styles?: string; sharedStrings?: string; worksheetXml?: string },
): Buffer {
  const parts = [
    {
      name: "xl/workbook.xml",
      data: Buffer.from(
        `<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        "utf8",
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(
        `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
        "utf8",
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: Buffer.from(
        extra?.worksheetXml ??
          `<worksheet><sheetData>${sheetInner}</sheetData></worksheet>`,
        "utf8",
      ),
    },
  ];
  if (extra?.styles) {
    parts.push({
      name: "xl/styles.xml",
      data: Buffer.from(extra.styles, "utf8"),
    });
  }
  if (extra?.sharedStrings) {
    parts.push({
      name: "xl/sharedStrings.xml",
      data: Buffer.from(extra.sharedStrings, "utf8"),
    });
  }
  return makeZip(parts);
}

describe("xlsxToGrid — типи клітинок", () => {
  it("читає inline-рядок, формульний рядок, булеве й помилку", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row r="1">` +
          `<c r="A1" t="inlineStr"><is><t>Сільпо</t></is></c>` +
          `<c r="B1" t="str"><v>формула</v></c>` +
          `<c r="C1" t="b"><v>1</v></c>` +
          `<c r="D1" t="b"><v>0</v></c>` +
          `<c r="E1" t="e"><v>#N/A</v></c>` +
          `<c r="F1" t="d"><v>2026-08-16</v></c>` +
          `</row>`,
      ),
    );
    expect(grid[0]).toEqual([
      "Сільпо",
      "формула",
      "TRUE",
      "FALSE",
      "",
      "2026-08-16",
    ]);
  });

  it("атрибути в одинарних лапках читаються так само", () => {
    // XML дозволяє обидві лапки. Читаючи лише подвійні, ми не бачили б
    // ні `r`, ні `t`: клітинка стала б числовою і сіла б у «наступну
    // вільну» позицію — тобто C1 переїхала б на B1.
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row r='1'>` +
          `<c r='A1' t='inlineStr'><is><t>Сільпо</t></is></c>` +
          `<c r='C1' t='str'><v>формула</v></c>` +
          `</row>`,
      ),
    );
    expect(grid[0]).toEqual(["Сільпо", "", "формула"]);
  });

  it("атрибути, розділені табом і переносом рядка, читаються", () => {
    // XML не вимагає саме U+0020 між атрибутами. Генератор, що пише тег
    // у кілька рядків або з табами, — валідний XLSX; приймаючи лише
    // пробіл, ми не бачили б `r` і мовчки зсували б колонки. Перша
    // клітинка навмисно B1, а не A1: без `r` вона сіла б у «наступну
    // вільну» позицію 0, і різниця була б непомітна.
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row\tr="1">` +
          `<c\tr="B1"\tt="inlineStr"><is><t>Сільпо</t></is></c>` +
          `<c\n\tr="D1"\n\tt="str"><v>формула</v></c>` +
          `</row>`,
      ),
    );
    expect(grid[0]).toEqual(["", "Сільпо", "", "формула"]);
  });

  it("пробіли навколо `=` не ховають атрибут", () => {
    // XML: `Eq ::= S? '=' S?` — `<c r = "B1">` цілком валідний. Знову
    // B1/D1, а не A1/B1: без прочитаного `r` клітинки сіли б у 0 і 1,
    // і зсув був би невидимий.
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row r = "1">` +
          `<c r = "B1" t = "inlineStr"><is><t>Сільпо</t></is></c>` +
          `<c r\t=\t'D1' t = 'str'><v>формула</v></c>` +
          `</row>`,
      ),
    );
    expect(grid[0]).toEqual(["", "Сільпо", "", "формула"]);
  });

  it.each([
    { scope: "простором імен за замовчуванням", prefix: "", mixed: false },
    { scope: "префіксом x", prefix: "x:", mixed: false },
    { scope: "змішаними тегами", prefix: "x:", mixed: true },
  ])("зберігає колонки аркуша з $scope", ({ prefix, mixed }) => {
    const namespace =
      "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const declaration = prefix
      ? `xmlns:x="${namespace}"`
      : `xmlns="${namespace}"`;
    const defaultDeclaration = mixed ? ` xmlns="${namespace}"` : "";
    const cellPrefix = mixed ? "" : prefix;
    const worksheetXml =
      `<${prefix}worksheet ${declaration}${defaultDeclaration}>` +
      `<${prefix}sheetData>` +
      `<${prefix}row r="1"><${prefix}c r="B1" t="inlineStr">` +
      `<${prefix}is><${cellPrefix}t>Комісія &amp; послуги</${cellPrefix}t></${prefix}is></${prefix}c>` +
      `<${prefix}c r="C1"/><${cellPrefix}c r="E1"><${prefix}v>-42.5</${prefix}v></${cellPrefix}c></${prefix}row>` +
      `<${cellPrefix}row r="2"><${cellPrefix}c r="A2"><${cellPrefix}v>7</${cellPrefix}v></${cellPrefix}c></${cellPrefix}row>` +
      `</${prefix}sheetData></${prefix}worksheet>`;

    expect(xlsxToGrid(xlsxWithSheet("", { worksheetXml }))).toEqual([
      ["", "Комісія & послуги", "", "", "-42.5"],
      ["7"],
    ]);
  });

  it("клітинки без атрибута `r` йдуть по порядку", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(`<row r="1"><c><v>1</v></c><c><v>2</v></c></row>`),
    );
    expect(grid[0]).toEqual(["1", "2"]);
  });

  it("порожня клітинка й нечислове значення не валять розбір", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row r="1"><c r="A1"/><c r="B1"><v>не число</v></c></row>`,
      ),
    );
    expect(grid[0]).toEqual(["", "не число"]);
  });

  it("посилання на відсутній спільний рядок дає порожню клітинку", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(`<row r="1"><c r="A1" t="s"><v>42</v></c></row>`),
    );
    expect(grid[0]).toEqual([""]);
  });

  it("лишає сусідні значення на місці після пошкоджених індексів спільних рядків", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row r="1"><c r="A1" t="s"><v>42</v></c>` +
          `<c r="B1" t="s"><v>0</v></c>` +
          `<c r="C1" t="s"><v>0.5</v></c>` +
          `<c r="D1"><v>-75.50</v></c></row>`,
        {
          sharedStrings: `<sst count="1" uniqueCount="1"><si><t>Кава</t></si></sst>`,
        },
      ),
    );

    expect(grid).toEqual([["", "Кава", "", "-75.5"]]);
  });

  it("самозакривний `<row/>` дає порожній рядок, а не падіння", () => {
    const grid = xlsxToGrid(xlsxWithSheet(`<row r="1"/>`));
    expect(grid).toEqual([[]]);
  });
});

describe("xlsxToGrid — датові стилі", () => {
  it.each(["[Red]0.00", "0.00\\d"])(
    "залишає число за недатовим форматом %s",
    (formatCode) => {
      const xlsx = xlsxWithSheet(
        '<row><c r="A1" s="0"><v>46250</v></c></row>',
        {
          styles: `<styleSheet>
          <numFmts><numFmt numFmtId="164" formatCode="${formatCode}"/></numFmts>
          <cellXfs><xf numFmtId="164"/></cellXfs>
        </styleSheet>`,
        },
      );
      expect(xlsxToGrid(xlsx)).toEqual([["46250"]]);
    },
  );

  it("не застосовує невикористаний формат дати, коли у стилях немає cellXfs", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(`<row><c><v>46250</v></c></row>`, {
        styles:
          `<styleSheet><numFmts count="1">` +
          `<numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>` +
          `</numFmts></styleSheet>`,
      }),
    );

    expect(grid).toEqual([["46250"]]);
  });

  it("залишає суму числом за загального формату без numFmtId поруч із датою", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(
        `<row><c r="A1" s="1"><v>46250</v></c><c r="C1" s="0"><v>46250</v></c></row>`,
        {
          styles: `<styleSheet><cellXfs count="2"><xf/><xf numFmtId="14"/></cellXfs></styleSheet>`,
        },
      ),
    );

    expect(grid).toEqual([["2026-08-16", "", "46250"]]);
  });

  const DATE_ROW = `<row r="1"><c r="A1" s="1"><v>46250</v></c></row>`;

  it("вбудований датовий numFmtId (14) конвертує серіал", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(DATE_ROW, {
        styles: `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
      }),
    );
    expect(grid[0]).toEqual(["2026-08-16"]);
  });

  it("кастомний формат у САМОЗАКРИВНОМУ <numFmt/>", () => {
    const grid = xlsxToGrid(
      xlsxWithSheet(DATE_ROW, {
        styles:
          `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts>` +
          `<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
      }),
    );
    expect(grid[0]).toEqual(["2026-08-16"]);
  });

  it("кастомний формат у ПАРНОМУ <numFmt></numFmt> — теж датовий", () => {
    // Excel пише самозакривну форму, але інший генератор може писати
    // парну; без цього рядок приїхав би Excel-серіалом «46250».
    const grid = xlsxToGrid(
      xlsxWithSheet(DATE_ROW, {
        styles:
          `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"></numFmt></numFmts>` +
          `<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
      }),
    );
    expect(grid[0]).toEqual(["2026-08-16"]);
  });

  it("грошовий формат із літералом «грн» датовим НЕ вважається", () => {
    // Літерали в лапках не мають робити формат датовим — інакше сума
    // перетворилась би на дату.
    const grid = xlsxToGrid(
      xlsxWithSheet(DATE_ROW, {
        styles:
          `<styleSheet><numFmts><numFmt numFmtId="165" formatCode="0.00&quot; грн&quot;"/></numFmts>` +
          `<cellXfs><xf numFmtId="0"/><xf numFmtId="165"/></cellXfs></styleSheet>`,
      }),
    );
    expect(grid[0]).toEqual(["46250"]);
  });

  it("без styles.xml числа лишаються числами", () => {
    const grid = xlsxToGrid(xlsxWithSheet(DATE_ROW));
    expect(grid[0]).toEqual(["46250"]);
  });
});

describe("xlsxToGrid — вибір аркуша й помилки", () => {
  it.each([
    {
      variant: "з самозакривним описом аркуша і зв’язком",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
    },
    {
      variant: "з парним елементом sheet",
      pairedSheet: true,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
    },
    {
      variant: "з парним елементом Relationship",
      pairedSheet: false,
      pairedRelationship: true,
      target: "worksheets/sheet2.xml",
    },
    {
      variant: "з абсолютним шляхом до аркуша",
      pairedSheet: false,
      pairedRelationship: false,
      target: "/xl/worksheets/sheet2.xml",
    },
    {
      variant: "з явним префіксом x:sheet",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      sheetPrefix: "x:",
    },
    {
      variant: "з явним префіксом pkg:Relationship",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      relationshipPrefix: "pkg:",
    },
    {
      variant: "з парними елементами з префіксами",
      pairedSheet: true,
      pairedRelationship: true,
      target: "worksheets/sheet2.xml",
      sheetPrefix: "x:",
      relationshipPrefix: "pkg:",
    },
    {
      variant: "із rel:id, оголошеним у книзі",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      aliasScope: "workbook",
    },
    {
      variant: "із rel:id, оголошеним у контейнері вкладок",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      aliasScope: "sheets",
    },
    {
      variant: "із rel:id, повторно оголошеним на першій вкладці",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      sheetPrefix: "x:",
      aliasScope: "sheet",
    },
    {
      variant: "зі старим r:id без оголошення простору імен",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      legacyRelationship: true,
    },
    {
      variant: "з оголошенням і rel:id в одинарних лапках",
      pairedSheet: false,
      pairedRelationship: false,
      target: "worksheets/sheet2.xml",
      aliasScope: "sheet",
      aliasQuote: "'",
    },
  ])(
    "читає першу вкладку книги $variant",
    ({
      pairedSheet,
      pairedRelationship,
      target,
      sheetPrefix = "",
      relationshipPrefix = "",
      aliasScope,
      legacyRelationship,
      aliasQuote = '"',
    }) => {
      const workbookTag = `${sheetPrefix}workbook`;
      const sheetsTag = `${sheetPrefix}sheets`;
      const sheetTag = `${sheetPrefix}sheet`;
      const relationshipTag = `${relationshipPrefix}Relationship`;
      const sheetSuffix = pairedSheet ? `></${sheetTag}>` : "/>";
      const relSuffix = pairedRelationship ? `></${relationshipTag}>` : "/>";
      const officeRelationships =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
      const worksheetType = `${officeRelationships}/worksheet`;
      const relationshipBindings = legacyRelationship
        ? ""
        : ` xmlns:r="${officeRelationships}"`;
      const aliasDeclaration = ` xmlns:rel=${aliasQuote}${officeRelationships}${aliasQuote}`;
      const workbookAlias =
        aliasScope === "workbook"
          ? aliasDeclaration
          : aliasScope === "sheet"
            ? ` xmlns:rel="urn:example:foreign"`
            : "";
      const containerAlias = aliasScope === "sheets" ? aliasDeclaration : "";
      const sheetAlias = aliasScope === "sheet" ? aliasDeclaration : "";
      const reference = aliasScope
        ? `other:id="rId1" rel:id=${aliasQuote}rId2${aliasQuote}`
        : `r:id="rId2"`;
      const sheetData = (value: number) =>
        Buffer.from(
          `<worksheet><sheetData><row><c><v>${value}</v></c></row></sheetData></worksheet>`,
        );
      const workbook = makeZip([
        {
          name: "xl/workbook.xml",
          data: Buffer.from(
            `<${workbookTag} xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` +
              ` xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` +
              ` xmlns:other="urn:example:foreign"${relationshipBindings}${workbookAlias}><${sheetsTag}${containerAlias}>` +
              `<${sheetTag} name="Виписка" sheetId="2" ${reference}${sheetAlias}${sheetSuffix}` +
              `<${sheetTag} name="Баланс" sheetId="1" r:id="rId1"${sheetSuffix}` +
              `</${sheetsTag}></${workbookTag}>`,
          ),
        },
        {
          name: "xl/_rels/workbook.xml.rels",
          data: Buffer.from(
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"` +
              ` xmlns:pkg="http://schemas.openxmlformats.org/package/2006/relationships">` +
              `<${relationshipTag} Id="rId1" Type="${worksheetType}" Target="worksheets/sheet1.xml"${relSuffix}` +
              `<${relationshipTag} Id="rId2" Type="${worksheetType}" TargetMode="Internal" Target="${target}"${relSuffix}</Relationships>`,
          ),
        },
        { name: "xl/worksheets/sheet1.xml", data: sheetData(17) },
        { name: "xl/worksheets/sheet2.xml", data: sheetData(42) },
      ]);
      expect(xlsxToGrid(workbook)).toEqual([["42"]]);
    },
  );

  it("падає на sheet1.xml, коли workbook.xml відсутній", () => {
    const grid = xlsxToGrid(
      makeZip([
        {
          name: "xl/worksheets/sheet1.xml",
          data: Buffer.from(
            `<worksheet><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>`,
            "utf8",
          ),
        },
      ]),
    );
    expect(grid[0]).toEqual(["7"]);
  });

  it("бере ПЕРШИЙ аркуш за числовим порядком, не за алфавітним", () => {
    const sheet = (v: string) =>
      Buffer.from(
        `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${v}</t></is></c></row></sheetData></worksheet>`,
        "utf8",
      );
    const grid = xlsxToGrid(
      makeZip([
        { name: "xl/worksheets/sheet10.xml", data: sheet("десятий") },
        { name: "xl/worksheets/sheet2.xml", data: sheet("другий") },
        { name: "xl/worksheets/sheet1.xml", data: sheet("перший") },
      ]),
    );
    expect(grid[0]).toEqual(["перший"]);
  });

  it("не-ZIP відкидається до розбору", () => {
    expect(() => xlsxToGrid(Buffer.from("не zip", "utf8"))).toThrow(
      XlsxFormatError,
    );
  });

  it("побитий ZIP дає XlsxFormatError, а не сиру ZIP-помилку", () => {
    const broken = makeZip([
      { name: "xl/workbook.xml", data: Buffer.from("x") },
    ]);
    broken.writeUInt32LE(0xdeadbeef, broken.length - 22);
    expect(() => xlsxToGrid(broken)).toThrow(XlsxFormatError);
  });

  it("ZIP без частин xl/ — не книга Excel", () => {
    expect(() =>
      xlsxToGrid(makeZip([{ name: "readme.txt", data: Buffer.from("hi") }])),
    ).toThrow(/не XLSX/);
  });

  it("книга без жодного аркуша", () => {
    expect(() =>
      xlsxToGrid(
        makeZip([
          { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
        ]),
      ),
    ).toThrow(/жодного аркуша/);
  });
});

describe("isXlsxZip", () => {
  it("відрізняє книгу від довільного архіву", () => {
    expect(
      isXlsxZip(
        readZip(
          makeZip([{ name: "xl/workbook.xml", data: Buffer.from("<w/>") }]),
        ),
      ),
    ).toBe(true);
    expect(
      isXlsxZip(readZip(makeZip([{ name: "a.txt", data: Buffer.from("a") }]))),
    ).toBe(false);
  });
});

describe("xlsxToGrid — межі розміру", () => {
  it("клітинка з адресою далеко праворуч не роздуває рядок порожнечею", () => {
    const grid = xlsxToGrid(
      makeZip([
        {
          name: "xl/worksheets/sheet1.xml",
          data: Buffer.from(
            `<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>АТБ</t></is></c><c r="ZZZZ1"/></row></sheetData></worksheet>`,
            "utf8",
          ),
        },
      ]),
    );
    expect(grid[0]).toEqual(["АТБ"]);
  });

  it("клітинка без адреси після відкинутої не зсувається в межі аркуша", () => {
    const grid = xlsxToGrid(
      makeZip([
        {
          name: "xl/worksheets/sheet1.xml",
          data: Buffer.from(
            `<worksheet><sheetData><row><c r="A1"><v>1</v></c><c r="ZZ1"><v>9</v></c><c><v>2</v></c></row></sheetData></worksheet>`,
            "utf8",
          ),
        },
      ]),
    );
    expect(grid[0]).toEqual(["1"]);
  });
});
