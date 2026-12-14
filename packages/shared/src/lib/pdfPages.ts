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
 * (зашифрований чи битий файл); такий PDF не відправляється.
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
}

function scan(text: string, stats: PageStats): void {
  stats.pageObjects += text.match(PAGE_RE)?.length ?? 0;
  for (const m of text.matchAll(PAGES_RE)) {
    const at = m.index ?? 0;
    // Межі обʼєкта, якщо вони є (поза потоком обʼєктів), інакше вікно.
    const objStart = text.lastIndexOf(" obj", at);
    const objEnd = text.indexOf("endobj", at);
    const from = Math.max(objStart, at - PAGES_WINDOW, 0);
    const to =
      objEnd === -1 ? at + PAGES_WINDOW : Math.min(objEnd, at + PAGES_WINDOW);
    const count = COUNT_RE.exec(text.slice(from, to));
    if (count) stats.maxCount = Math.max(stats.maxCount, Number(count[1]));
  }
}

/** Стиснені потоки обʼєктів: [початок, кінець) даних потоку в байтах. */
function objectStreams(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && out.length < MAX_OBJECT_STREAMS) {
    const start = m.index + m[0].length;
    if (text.slice(m.index - 3, m.index) === "end") continue;
    const header = text.slice(Math.max(0, m.index - 2000), m.index);
    const dict = header.slice(header.lastIndexOf(" obj") + 1);
    const end = text.indexOf("endstream", start);
    if (end === -1) break;
    re.lastIndex = end;
    if (/\/Type\s*\/ObjStm/.test(dict) && /\/FlateDecode/.test(dict)) {
      // Точна довжина з `/Length N` (не посилання `N 0 R`), інакше кінець
      // без переносу перед `endstream`: браузерний `DecompressionStream`,
      // на відміну від zlib, падає на байтах після кінця даних.
      const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      let stop = end;
      if (len && start + Number(len[1]) <= end) stop = start + Number(len[1]);
      else while (stop > start && /[\r\n]/.test(text[stop - 1] ?? "")) stop--;
      out.push([start, stop]);
    }
  }
  return out;
}

export async function countPdfPages(
  bytes: Uint8Array,
  inflate: PdfInflate,
): Promise<number | null> {
  if (!isPdfBytes(bytes)) return null;
  const text = latin1(bytes);
  const stats: PageStats = { pageObjects: 0, maxCount: 0 };
  scan(text, stats);
  for (const [start, end] of objectStreams(text)) {
    const data = await inflate(bytes.subarray(start, end)).catch(() => null);
    if (data) scan(latin1(data), stats);
  }
  const pages = stats.maxCount || stats.pageObjects;
  return pages > 0 ? pages : null;
}
