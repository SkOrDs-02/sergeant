import {
  readZip,
  looksLikeZip,
  ZipFormatError,
  type ZipEntries,
} from "./zipReader.js";
import { firstElement, scanElements } from "./tagScan.js";

/**
 * XLSX (OOXML SpreadsheetML) -> сітка рядків `string[][]`.
 *
 * Свій цільовий ридер, не бібліотека (див. `zipReader.ts` про WHY).
 * Покриває потрібну підмножину OOXML: спільні рядки (`sharedStrings`),
 * inline-рядки, числа, булеві, формульні результати і дати.
 *
 * AI-CONTEXT: числові й датові клітинки віддаються в канонічній формі
 * (`-1234.56`, `2026-08-16`), тому `tabularFile.ts` позначає такий грід
 * `sourceKind: "sheet"`.
 */

// ────────────────────────────── XML helpers ──────────────────────────────

// Початки тегів для `scanElements` (тіло до закривного він шукає лінійно).
// Межа імені як у XML: далі пробіл, `>` або `/>`, тож `<rows>` чи `<cols>`
// не збігаються з `<row>` і `<c>`.
const T_OPEN_RE = /<(t)(?=\s|\/?>)/g;
const SI_OPEN_RE = /<(si)(?=\s|\/?>)/g;
const V_OPEN_RE = /<(v)(?=\s|>)/g;
const NUMFMT_OPEN_RE = /<(numFmt)(?=\s)/g;
const CELLXFS_OPEN_RE = /<(cellXfs)(?=\s|>)/g;
const XF_OPEN_RE = /<(xf)(?=\s|\/?>)/g;
const ROW_OPEN_RE = /<(row)(?=\s|\/?>)/g;
const C_OPEN_RE = /<(c)(?=\s|\/?>)/g;
const WORKSHEET_OPEN_RE =
  /<(?:(?<prefix>[A-Za-z_][\w.-]*):)?worksheet(?=\s|>)(?<attrs>[^>]*)>/;
const WORKBOOK_OPEN_RE = /<(workbook)(?=\s|>)/g;
const SHEETS_OPEN_RE = /<(sheets)(?=\s|>)/g;
const SHEET_OPEN_RE = /<(sheet)(?=\s)/g;
const RELATIONSHIP_OPEN_RE = /<(Relationship)(?=\s)/g;
// У цих двох частинах книги нормалізуємо лише назви тегів метаданих.
// Так сканер кешує пошук закривальних тегів за фіксованими іменами.
const PREFIXED_WORKBOOK_TAG_RE =
  /(<\/?)[A-Za-z_][\w.-]*:(workbook|sheets?)(?=\s|\/?>)/g;
const PREFIXED_RELATIONSHIP_TAG_RE =
  /(<\/?)[A-Za-z_][\w.-]*:(Relationship)(?=\s|\/?>)/g;

/** Стеля колонок аркуша. Без неї `r="ZZZZZZZ1"` доповнював би рядок
 * мільярдами порожніх клітинок і валив процес по памʼяті. Виписка має
 * десятки колонок; клітинки правіше просто не читаються.
 * ponytail: 256 = межа старого Excel (IV), підняти, якщо реальний
 * експорт колись упреться. */
export const MAX_SHEET_COLUMNS = 256;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Розгортає XML/HTML-сутності, включно з числовими (`&#8212;`, `&#x2014;`). */
export function decodeXmlEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(
        isHex ? body.slice(2) : body.slice(1),
        isHex ? 16 : 10,
      );
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/**
 * Значення атрибута `name` у сирому тексті відкривального тега.
 *
 * Сканер, а не `new RegExp(name)`: імена атрибутів тут — константи
 * (`r`, `t`, `s`, `numFmtId`), але динамічний конструктор регекспа все
 * одно тягне попередження `security/detect-non-literal-regexp`, а
 * пре-коміт ганяє eslint із `--max-warnings=0`.
 *
 * Приймає рівно те, що дозволяє XML (`Attribute ::= Name Eq AttValue`,
 * `Eq ::= S? '=' S?`): будь-який пробільний символ як роздільник
 * атрибутів (не лише U+0020 — таби й переноси рядків легальні), пробіли
 * навколо `=`, і значення в подвійних або одинарних лапках. Кожне
 * послаблення тут — не косметика: комірка, у якої ми не прочитали `r`,
 * не падає з помилкою, а сідає в «наступну вільну» позицію, тобто
 * мовчки зсуває колонки у фінансових даних; не прочитаний `t` робить
 * рядкове значення числовим.
 */
function attr(tag: string, name: string): string | undefined {
  let from = 0;
  for (;;) {
    const at = tag.indexOf(name, from);
    if (at === -1) return undefined;
    from = at + name.length;
    // Ліва межа: імʼя має починати атрибут, а не бути хвостом іншого
    // (`r` у `numFmtId`, `Id` у значенні `"rId1"`).
    const before = at === 0 ? "<" : tag[at - 1]!;
    if (before !== "<" && !/\s/.test(before)) continue;
    let i = from;
    while (i < tag.length && /\s/.test(tag[i]!)) i += 1;
    // Права межа: далі має бути саме `=`. Це відсіює і збіг із префіксом
    // довшого імені (`s` у `spans`), бо там наступний символ — літера.
    if (tag[i] !== "=") continue;
    i += 1;
    while (i < tag.length && /\s/.test(tag[i]!)) i += 1;
    const quote = tag[i];
    if (quote !== '"' && quote !== "'") continue;
    const start = i + 1;
    const end = tag.indexOf(quote, start);
    if (end === -1) return undefined;
    return decodeXmlEntities(tag.slice(start, end));
  }
}

/** Конкатенація вмісту всіх `<t>`-вузлів фрагмента (rich-text `<si>` бʼється
 * на кілька `<r><t>`); `<rPh>` (японська фонетика) навмисно не
 * виокремлюється. */
function joinTextNodes(fragment: string, textOpen = T_OPEN_RE): string {
  let out = "";
  for (const t of scanElements(fragment, textOpen, { selfClosing: true })) {
    out += decodeXmlEntities(t.body ?? "");
  }
  return out;
}

// ─────────────────────────── Shared strings ──────────────────────────────

function parseSharedStrings(zip: ZipEntries): string[] {
  const bytes = zip.get("xl/sharedStrings.xml");
  if (!bytes) return [];
  const xml = bytes.toString("utf8");
  const out: string[] = [];
  for (const si of scanElements(xml, SI_OPEN_RE, { selfClosing: true })) {
    out.push(joinTextNodes(si.body ?? ""));
  }
  return out;
}

// ──────────────────────────── Number formats ─────────────────────────────

/** Вбудовані `numFmtId`, що є датою/часом за специфікацією ECMA-376. */
const BUILTIN_DATE_FMT_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

/** Чи описує `formatCode` дату/час: шукаємо d/m/y/h/s ПОЗА літералами в
 * лапках і поза escape-ами (`\.`), інакше формат `0.00" грн"` хибно
 * читався б як датовий через "р"→ні, але `"months"` — так. */
function isDateFormatCode(code: string): boolean {
  let inQuotes = false;
  let inBracket = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!;
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "[") inBracket = true;
    else if (ch === "]") inBracket = false;
    if (inQuotes || inBracket) continue;
    if ("dmyhsDMYHS".includes(ch)) return true;
  }
  return false;
}

/** `s`-індекс клітинки → чи датовий у неї числовий формат. */
function parseDateStyleFlags(zip: ZipEntries): boolean[] {
  const bytes = zip.get("xl/styles.xml");
  if (!bytes) return [];
  const xml = bytes.toString("utf8");

  const customDateIds = new Set<number>();
  // І самозакривний `<numFmt .../>`, і парний `<numFmt ...></numFmt>`:
  // Excel і перевірений Privat24-експорт пишуть перший варіант, але інший
  // генератор із другим лишив би `customDateIds` порожнім — і датові
  // клітинки з КАСТОМНИМ форматом приїхали б Excel-серіалом, який
  // `statementPreview` класифікує як `unparsed_date`.
  for (const el of scanElements(xml, NUMFMT_OPEN_RE, { selfClosing: true })) {
    const tag = `<numFmt${el.attrs}>`;
    const id = Number(attr(tag, "numFmtId"));
    const code = attr(tag, "formatCode") ?? "";
    if (Number.isFinite(id) && isDateFormatCode(code)) customDateIds.add(id);
  }

  const cellXfs = firstElement(xml, CELLXFS_OPEN_RE);
  if (!cellXfs) return [];
  const flags: boolean[] = [];
  for (const xf of scanElements(cellXfs.body ?? "", XF_OPEN_RE, {
    selfClosing: true,
  })) {
    const id = Number(attr(`<xf${xf.attrs}>`, "numFmtId") ?? "0");
    flags.push(BUILTIN_DATE_FMT_IDS.has(id) || customDateIds.has(id));
  }
  return flags;
}

// ───────────────────────────── Value coercion ────────────────────────────

/** Днів між епохою Excel (1899-12-30, з урахуванням «1900-високосного» бага
 * Lotus, який Excel відтворює) і Unix-епохою. */
const EXCEL_EPOCH_OFFSET_DAYS = 25569;
const EXCEL_1904_TO_1900_DAYS = 1462;
const MS_PER_DAY = 86_400_000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Excel-serial → `YYYY-MM-DD` (плюс ` HH:MM`, якщо є дробова частина).
 * `parseCalendarDateKey` читає обидві форми (хвостовий час ігнорує), тож
 * час лишаємо для читабельності sample-рядків у column-mapper.
 */
export function excelSerialToDateString(serial: number): string | null {
  if (!Number.isFinite(serial) || serial <= 0 || serial > 2_958_465)
    return null;
  const ms = Math.round((serial - EXCEL_EPOCH_OFFSET_DAYS) * MS_PER_DAY);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const day = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  return hh === 0 && mm === 0 ? day : `${day} ${pad2(hh)}:${pad2(mm)}`;
}

/**
 * Число → рядок без експоненти й без плаваючого шуму (`-1234.5600000000001`
 * → `-1234.56`). Копійчана точність — 2 знаки, але лишаємо 6 із запасом на
 * курсові колонки, які теж може обрати користувач у mapper-і.
 */
export function canonicalNumberString(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  return n.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

// ─────────────────────────────── Sheet read ──────────────────────────────

/** `"BC12"` → 0-based індекс колонки (54). */
export function columnRefToIndex(ref: string): number {
  let idx = 0;
  for (const ch of ref) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) break; // перша цифра — кінець літерної частини
    idx = idx * 26 + (code - 64);
  }
  return idx - 1;
}

interface SheetReadContext {
  shared: string[];
  dateStyles: boolean[];
  date1904: boolean;
}

const DEFAULT_SHEET_TAGS = {
  row: ROW_OPEN_RE,
  cell: C_OPEN_RE,
  value: V_OPEN_RE,
  text: T_OPEN_RE,
};

const SPREADSHEET_NAMESPACES: ReadonlySet<string> = new Set([
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  "http://purl.oclc.org/ooxml/spreadsheetml/main",
]);

function worksheetTags(xml: string): typeof DEFAULT_SHEET_TAGS {
  const { prefix, attrs } = WORKSHEET_OPEN_RE.exec(xml)?.groups ?? {};
  if (!prefix) return DEFAULT_SHEET_TAGS;

  const declarations = metadataAttributes(attrs);
  const namespace = declarations.get(`xmlns:${prefix}`);
  if (!namespace || !SPREADSHEET_NAMESPACES.has(namespace))
    return DEFAULT_SHEET_TAGS;

  // Крапка дозволена в префіксі XML. У регулярному виразі вона має бути буквальною.
  const qualifiedPrefix = `${prefix.replaceAll(".", "\\.")}:`;
  const tagPrefix =
    declarations.get("xmlns") === namespace
      ? `(?:${qualifiedPrefix})?`
      : qualifiedPrefix;
  // scanElements шукає закривальний тег за повним іменем із першої групи.
  const open = (name: string, boundary = "\\s|/?>") =>
    new RegExp(`<(${tagPrefix}${name})(?=${boundary})`, "g");
  return {
    row: open("row"),
    cell: open("c"),
    value: open("v", "\\s|>"),
    text: open("t"),
  };
}

function cellText(
  cellTag: string,
  inner: string,
  ctx: SheetReadContext,
  tags: typeof DEFAULT_SHEET_TAGS,
): string {
  const type = attr(cellTag, "t") ?? "n";

  if (type === "inlineStr") return joinTextNodes(inner, tags.text).trim();

  const v = firstElement(inner, tags.value);
  const rawValue = v ? decodeXmlEntities(v.body ?? "") : "";
  if (!rawValue) return "";

  switch (type) {
    case "s": {
      const idx = Number(rawValue);
      return (Number.isInteger(idx) ? ctx.shared[idx] : undefined) ?? "";
    }
    case "str":
      return rawValue.trim();
    case "b":
      return rawValue === "1" ? "TRUE" : "FALSE";
    case "e":
      // #N/A, #REF! — для імпорту це порожня клітинка, не текст помилки.
      return "";
    case "d":
      // ISO-дата прямо в `<v>` (рідкісний, але легальний варіант OOXML).
      return rawValue.trim();
    default: {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) return rawValue.trim();
      const styleIdx = Number(attr(cellTag, "s") ?? "0");
      if (ctx.dateStyles[styleIdx] === true) {
        const serial = ctx.date1904 && n >= 0 ? n + EXCEL_1904_TO_1900_DAYS : n;
        return excelSerialToDateString(serial) ?? canonicalNumberString(n);
      }
      return canonicalNumberString(n);
    }
  }
}

function parseSheet(
  xml: string,
  ctx: SheetReadContext,
  maxRows: number,
): string[][] {
  const rows: string[][] = [];
  const tags = worksheetTags(xml);
  // Самозакривний тег розпізнається ДО пошуку закривного (`selfClosing`),
  // і це не косметика: інакше `<row r="1"/><row r="2">…</row>` читався б
  // як один рядок, а `<c r="A1"/><c r="B1">…</c>` як ОДНА клітинка, і всі
  // наступні колонки рядка зсувались би вліво (знайдено юніт-тестом).
  for (const row of scanElements(xml, tags.row, { selfClosing: true })) {
    if (rows.length >= maxRows) break;
    const cells: string[] = [];
    let autoIndex = 0;

    for (const cell of scanElements(row.body ?? "", tags.cell, {
      selfClosing: true,
    })) {
      const tagAttrs = cell.attrs;
      const inner = cell.body ?? "";
      const ref = attr(`<c${tagAttrs}>`, "r");
      // `<c>` без `r` легальний — тоді колонка йде по порядку. З `r`
      // порожні клітинки в файлі просто відсутні, і без цього зсуву
      // колонки «зʼїхали б» уліво (типово для експортів з пропусками).
      const colIdx = ref ? columnRefToIndex(ref) : autoIndex;
      // Відкинута клітинка все одно посуває лічильник: інакше наступна `<c>`
      // без `r` сяде в чужу колонку в межах аркуша.
      if (colIdx >= MAX_SHEET_COLUMNS) {
        autoIndex = colIdx + 1;
        continue;
      }
      if (colIdx >= 0) {
        while (cells.length < colIdx) cells.push("");
        cells[colIdx] = cellText(`<c${tagAttrs}>`, inner, ctx, tags);
        autoIndex = colIdx + 1;
      }
    }
    rows.push(cells);
  }
  return rows;
}

// ───────────────────────────── Workbook entry ────────────────────────────

const WORKBOOK_DATE_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  "http://purl.oclc.org/ooxml/spreadsheetml/main",
]);

/** Читає лише метадані календаря до переліку аркушів книги. */
function workbookUses1904Dates(xml: string): boolean {
  const openingTag =
    /<!--|<\?|<((?:[\w.-]+:)?)(workbook|workbookPr|sheets)(?=\s|\/?>)/g;
  const attribute = /\s+([^\s=/"'<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let rootAttrs: Map<string, string> | undefined;
  let rootNamespace: string | undefined;

  for (let tag = openingTag.exec(xml); tag; tag = openingTag.exec(xml)) {
    if (tag[0] === "<!--" || tag[0] === "<?") {
      const closingTag = tag[0] === "<!--" ? "-->" : "?>";
      const end = xml.indexOf(closingTag, openingTag.lastIndex);
      if (end < 0) return false;
      openingTag.lastIndex = end + closingTag.length;
      continue;
    }

    const [, prefix, name] = tag;
    const attrs = new Map<string, string>();
    attribute.lastIndex = openingTag.lastIndex;
    for (let pair = attribute.exec(xml); pair; pair = attribute.exec(xml)) {
      const [, key, doubleQuoted, singleQuoted] = pair;
      if (key)
        attrs.set(key, decodeXmlEntities(doubleQuoted ?? singleQuoted ?? ""));
      openingTag.lastIndex = attribute.lastIndex;
    }

    const namespaceKey = prefix ? `xmlns:${prefix.slice(0, -1)}` : "xmlns";
    const namespace = attrs.get(namespaceKey) ?? rootAttrs?.get(namespaceKey);
    if (!rootAttrs) {
      if (
        name !== "workbook" ||
        !namespace ||
        !WORKBOOK_DATE_NAMESPACES.has(namespace)
      )
        return false;
      rootAttrs = attrs;
      rootNamespace = namespace;
      continue;
    }

    if (namespace !== rootNamespace) continue;
    if (name === "sheets") return false;
    if (name !== "workbookPr") continue;
    const compatibility = attrs.get("dateCompatibility")?.trim();
    if (compatibility === "0" || compatibility === "false") return false;
    const date1904 = attrs.get("date1904")?.trim();
    return date1904 === "1" || date1904 === "true";
  }
  return false;
}

const OFFICE_RELATIONSHIP_NAMESPACES: ReadonlySet<string> = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "http://purl.oclc.org/ooxml/officeDocument/relationships",
]);

function metadataAttributes(attrs = ""): Map<string, string> {
  // Читаємо атрибути послідовно з поточної позиції, не шукаємо імена
  // усередині значень у лапках.
  const attribute = /\s*([^\s=/"'<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  const result = new Map<string, string>();
  for (
    let match = attribute.exec(attrs);
    match;
    match = attribute.exec(attrs)
  ) {
    result.set(match[1]!, decodeXmlEntities(match[2] ?? match[3]!));
  }
  return result;
}

function firstSheetRelationshipId(xml: string): string | undefined {
  const workbook = firstElement(xml, WORKBOOK_OPEN_RE);
  const sheets = firstElement(workbook?.body ?? xml, SHEETS_OPEN_RE);
  const sheet = firstElement(
    sheets?.body ?? workbook?.body ?? xml,
    SHEET_OPEN_RE,
    {
      selfClosing: true,
    },
  );
  if (!sheet) return undefined;

  const workbookAttrs = metadataAttributes(workbook?.attrs);
  const sheetsAttrs = metadataAttributes(sheets?.attrs);
  const sheetAttrs = metadataAttributes(sheet.attrs);
  const namespaceOf = (prefix: string) => {
    const key = `xmlns:${prefix}`;
    return (
      sheetAttrs.get(key) ?? sheetsAttrs.get(key) ?? workbookAttrs.get(key)
    );
  };
  for (const [name, id] of sheetAttrs) {
    if (!name.endsWith(":id")) continue;
    const namespace = namespaceOf(name.slice(0, -3));
    if (namespace && OFFICE_RELATIONSHIP_NAMESPACES.has(namespace)) return id;
  }
  // Старі файли можуть не оголошувати r або писати id без префікса.
  return (
    (namespaceOf("r") === undefined ? sheetAttrs.get("r:id") : undefined) ??
    sheetAttrs.get("id")
  );
}

/** Шлях аркуша, на який показує ПЕРШИЙ `<sheet>` у `xl/workbook.xml`
 * (порядок вкладок = порядок у файлі), через `workbook.xml.rels`. */
function firstSheetPath(zip: ZipEntries, workbook: string): string | null {
  if (workbook) {
    const workbookXml = workbook.replace(PREFIXED_WORKBOOK_TAG_RE, "$1$2");
    const rid = firstSheetRelationshipId(workbookXml);
    const relsBytes = zip.get("xl/_rels/workbook.xml.rels");
    if (rid && relsBytes) {
      const relsXml = relsBytes
        .toString("utf8")
        .replace(PREFIXED_RELATIONSHIP_TAG_RE, "$1$2");
      for (const rel of scanElements(relsXml, RELATIONSHIP_OPEN_RE, {
        selfClosing: true,
      })) {
        const tag = `<Relationship${rel.attrs}>`;
        if (attr(tag, "Id") !== rid) continue;
        const target = attr(tag, "Target") ?? "";
        const path = target.startsWith("/")
          ? target.slice(1)
          : `xl/${target.replace(/^\.\//, "")}`;
        if (zip.has(path)) return path;
      }
    }
  }
  // Fallback: перший `xl/worksheets/sheetN.xml` за числовим порядком.
  const sheets = zip
    .names()
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort(
      (a, b) =>
        Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]),
    );
  return sheets[0] ?? null;
}

export class XlsxFormatError extends Error {}

/** Чи це взагалі OOXML-книга (а не інший ZIP — ODS, docx, звичайний архів). */
export function isXlsxZip(zip: ZipEntries): boolean {
  return (
    zip.has("xl/workbook.xml") ||
    zip.names().some((n) => n.startsWith("xl/worksheets/"))
  );
}

/**
 * Читає ПЕРШИЙ аркуш XLSX у сітку. Вибір аркуша користувачем - окрема
 * фіча, не цей шлях. `maxRows` обриває розбір, щойно стільки рядків
 * набрано: решту файлу викликач однаково відкине.
 */
export function xlsxToGrid(
  bytes: Buffer,
  maxRows = Number.POSITIVE_INFINITY,
): string[][] {
  if (!looksLikeZip(bytes)) throw new XlsxFormatError("Не ZIP-контейнер");
  let zip: ZipEntries;
  try {
    zip = readZip(bytes);
  } catch (err) {
    throw new XlsxFormatError(
      err instanceof ZipFormatError ? err.message : "Не вдалось прочитати ZIP",
    );
  }
  if (!isXlsxZip(zip))
    throw new XlsxFormatError("ZIP без частин xl/ — не XLSX");

  const workbook = zip.get("xl/workbook.xml")?.toString("utf8") ?? "";
  const sheetPath = firstSheetPath(zip, workbook);
  if (!sheetPath) throw new XlsxFormatError("У книзі немає жодного аркуша");
  const sheetBytes = zip.get(sheetPath);
  if (!sheetBytes) throw new XlsxFormatError("Аркуш не читається");

  return parseSheet(
    sheetBytes.toString("utf8"),
    {
      shared: parseSharedStrings(zip),
      dateStyles: parseDateStyleFlags(zip),
      date1904: workbookUses1904Dates(workbook),
    },
    maxRows,
  );
}
