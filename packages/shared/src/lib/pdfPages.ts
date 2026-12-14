/**
 * Status: Active
 *
 * Скільки сторінок у PDF, без бібліотеки PDF: ліміт вкладень чату (до 10
 * сторінок, спека `docs/work/specs/hubchat-attachments.md` § PR-5) перевіряють
 * і клієнт до відправки, і сервер до виклику моделі, тож лічильник один.
 *
 * Джерело числа: `/Count` кореневого `/Type /Pages` (найбільший серед вузлів
 * дерева сторінок), а без нього кількість обʼєктів `/Type /Page`. PDF 1.5+
 * ховає словники в стиснених потоках обʼєктів (`/Type /ObjStm`), тому їх
 * розпаковуємо функцією, яку дає середовище (zlib на сервері,
 * `DecompressionStream` у браузері). `null`: порахувати не вдалося
 * (зашифрований чи битий файл, потік обʼєктів з іншим фільтром, бюджет
 * розпаковки вичерпано); такий PDF не відправляється. Рахунок навмисно
 * обережний: з двох джерел береться більше число.
 */

/** Розпаковка FlateDecode; `null`, якщо потік не розпаковується. */
export type PdfInflate = (data: Uint8Array) => Promise<Uint8Array | null>;

const PAGE_RE = /\/Type\s*\/Page(?![A-Za-z0-9])/g;
const PAGES_RE = /\/Type\s*\/Pages(?![A-Za-z0-9])/g;
const COUNT_RE = /\/Count\s+(\d+)/;
/** Скільки тексту навколо `/Type /Pages` шукати `/Count`. */
const PAGES_WINDOW = 400;
/** Стеля потоків обʼєктів на файл: захист від файлу-бомби. */
const MAX_OBJECT_STREAMS = 200;
/** Стеля збігів `/Type /Pages`, які розбираємо: кожен коштує вікна тексту. */
const MAX_PAGES_NODES = 2000;
/** Сумарний бюджет розпакованих байтів на файл (zip-бомба з багатьох потоків). */
export const PDF_MAX_INFLATED_TOTAL = 20 * 1024 * 1024;

function latin1(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

/** Файл починається з `%PDF-` (допускаємо сміття до 1 КБ, як рідери). */
export function isPdfBytes(bytes: Uint8Array): boolean {
  return latin1(bytes.subarray(0, 1024)).includes("%PDF-");
}

interface PageStats {
  pageObjects: number;
  maxCount: number;
  /** Вузлів дерева сторінок більше за стелю: рахунок неповний, відмова. */
  overflow: boolean;
  nodes: number;
}

function scan(text: string, stats: PageStats): void {
  stats.pageObjects += text.match(PAGE_RE)?.length ?? 0;
  for (const m of text.matchAll(PAGES_RE)) {
    if (++stats.nodes > MAX_PAGES_NODES) {
      stats.overflow = true;
      return;
    }
    const at = m.index ?? 0;
    // Межі обʼєкта шукаємо лише у вікні: пошук по всьому тексту на кожен
    // збіг робив розбір квадратичним.
    const from = Math.max(0, at - PAGES_WINDOW);
    const before = text.slice(from, at);
    const after = text.slice(at, at + PAGES_WINDOW);
    const objStart = before.lastIndexOf(" obj");
    const objEnd = after.indexOf("endobj");
    const window =
      (objStart === -1 ? before : before.slice(objStart)) +
      (objEnd === -1 ? after : after.slice(0, objEnd));
    const count = COUNT_RE.exec(window);
    if (count) stats.maxCount = Math.max(stats.maxCount, Number(count[1]));
  }
}

/**
 * Стиснені потоки обʼєктів: [початок, кінець) даних потоку в байтах.
 * `null`: є потік обʼєктів, який ми не розпакуємо (інший фільтр, ланцюжок
 * фільтрів чи забагато потоків). Словники сторінок у ньому невидимі, тож
 * число було б заниженим, і такий файл краще не рахувати зовсім.
 */
function objectStreams(text: string): Array<[number, number]> | null {
  const out: Array<[number, number]> = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (out.length >= MAX_OBJECT_STREAMS) return null;
    const start = m.index + m[0].length;
    if (text.slice(m.index - 3, m.index) === "end") continue;
    const header = text.slice(Math.max(0, m.index - 2000), m.index);
    const dict = header.slice(header.lastIndexOf(" obj") + 1);
    const end = text.indexOf("endstream", start);
    if (end === -1) break;
    re.lastIndex = end;
    if (!/\/Type\s*\/ObjStm/.test(dict)) continue;
    const filters =
      dict.match(
        /\/(?:FlateDecode|ASCIIHexDecode|ASCII85Decode|LZWDecode|RunLengthDecode|DCTDecode|JBIG2Decode|JPXDecode|CCITTFaxDecode|Crypt)\b/g,
      ) ?? [];
    if (filters.length !== 1 || filters[0] !== "/FlateDecode") return null;
    // Точна довжина з `/Length N` (не посилання `N 0 R`), інакше кінець
    // без переносу перед `endstream`: браузерний `DecompressionStream`,
    // на відміну від zlib, падає на байтах після кінця даних.
    const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let stop = end;
    if (len && start + Number(len[1]) <= end) stop = start + Number(len[1]);
    else while (stop > start && /[\r\n]/.test(text[stop - 1] ?? "")) stop--;
    out.push([start, stop]);
  }
  return out;
}

export async function countPdfPages(
  bytes: Uint8Array,
  inflate: PdfInflate,
): Promise<number | null> {
  if (!isPdfBytes(bytes)) return null;
  const text = latin1(bytes);
  // Зашифрований PDF: потоки не розпакувати, число було б вигадкою.
  if (/\/Encrypt\s/.test(text)) return null;
  const stats: PageStats = {
    pageObjects: 0,
    maxCount: 0,
    overflow: false,
    nodes: 0,
  };
  scan(text, stats);
  if (stats.overflow) return null;
  const streams = objectStreams(text);
  if (streams === null) return null;
  let inflated = 0;
  for (const [start, end] of streams) {
    const data = await inflate(bytes.subarray(start, end)).catch(() => null);
    if (!data) return null;
    inflated += data.length;
    if (inflated > PDF_MAX_INFLATED_TOTAL) return null;
    scan(latin1(data), stats);
    if (stats.overflow) return null;
  }
  // Більше з двох: файл, у якому `/Count` занижено відносно реальних
  // обʼєктів сторінок, не проходить під лімітом.
  const pages = Math.max(stats.maxCount, stats.pageObjects);
  return pages > 0 ? pages : null;
}
