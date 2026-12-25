/**
 * Status: Active
 *
 * Маленький ZIP без залежності: запис для архіву «Зберегти все» і читання
 * одного файлу з нього назад.
 *
 * Пишемо без стиснення (метод 0): `CompressionStream("deflate-raw")` є не на
 * кожному iOS, а кілька мегабайтів тексту різниці не роблять. Читаємо і
 * стиснуте: людина може розпакувати архів і зібрати його знову.
 */
export interface ZipFile {
  /** Шлях в архіві; кирилиця можлива (прапорець UTF-8). */
  name: string;
  text: string;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;
/** Файл відновлення росте з історією, але сотні мегабайтів це вже не він. */
const MAX_ENTRY_BYTES = 200 * 1024 * 1024;

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc = (crcTable[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Час у форматі MS-DOS: година пристрою, крок дві секунди. */
function dosDateTime(d: Date): { time: number; date: number } {
  /* eslint-disable sergeant-design/prefer-kyiv-time -- ADR-0078: час файлу в
     архіві читає файловий менеджер того самого пристрою, пояса ZIP не має. */
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date:
      ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
  /* eslint-enable sergeant-design/prefer-kyiv-time */
}

export function createZip(
  files: readonly ZipFile[],
  now: Date = new Date(),
): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const { time, date } = dosDateTime(now);
  const entries = files.map((f) => {
    const data = enc.encode(f.text);
    return { name: enc.encode(f.name), data, crc: crc32(data), offset: 0 };
  });
  const size =
    entries.reduce((n, e) => n + 76 + 2 * e.name.length + e.data.length, 0) +
    22;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let p = 0;
  const u16 = (v: number) => {
    view.setUint16(p, v, true);
    p += 2;
  };
  const u32 = (v: number) => {
    view.setUint32(p, v, true);
    p += 4;
  };
  const put = (b: Uint8Array) => {
    out.set(b, p);
    p += b.length;
  };
  /** Спільні поля локального й центрального заголовків. */
  const common = (e: (typeof entries)[number]) => {
    u16(20);
    u16(UTF8_FLAG);
    u16(0);
    u16(time);
    u16(date);
    u32(e.crc);
    u32(e.data.length);
    u32(e.data.length);
    u16(e.name.length);
    u16(0);
  };

  for (const e of entries) {
    e.offset = p;
    u32(SIG_LOCAL);
    common(e);
    put(e.name);
    put(e.data);
  }
  const centralStart = p;
  for (const e of entries) {
    u32(SIG_CENTRAL);
    u16(20);
    common(e);
    u16(0);
    u16(0);
    u16(0);
    u32(0);
    u32(e.offset);
    put(e.name);
  }
  const centralSize = p - centralStart;
  u32(SIG_EOCD);
  u16(0);
  u16(0);
  u16(entries.length);
  u16(entries.length);
  u32(centralSize);
  u32(centralStart);
  u16(0);
  return out;
}

export function looksLikeZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) ===
      SIG_LOCAL
  );
}

async function inflateRaw(
  data: Uint8Array<ArrayBuffer>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("ZIP: файл завеликий");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/**
 * Текст першого файлу, чий шлях підходить під `match`; `null`, коли такого
 * немає. Кидає на пошкодженому архіві.
 */
export async function readZipText(
  bytes: Uint8Array<ArrayBuffer>,
  match: (name: string) => boolean,
): Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== SIG_EOCD) eocd -= 1;
  if (eocd < 0) throw new Error("ZIP: кінець архіву не знайдено");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(p, true) !== SIG_CENTRAL) {
      throw new Error("ZIP: пошкоджений каталог");
    }
    const method = view.getUint16(p + 10, true);
    const packed = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (match(name)) {
      const start =
        local +
        30 +
        view.getUint16(local + 26, true) +
        view.getUint16(local + 28, true);
      if (start + packed > bytes.length) {
        throw new Error("ZIP: файл обірваний");
      }
      const raw = bytes.slice(start, start + packed);
      if (method === 0) return dec.decode(raw);
      if (method === 8) {
        return dec.decode(await inflateRaw(raw, MAX_ENTRY_BYTES));
      }
      throw new Error(`ZIP: метод стиснення ${method}`);
    }
    p +=
      46 +
      nameLen +
      view.getUint16(p + 30, true) +
      view.getUint16(p + 32, true);
  }
  return null;
}
