// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { compressImageFile } from "./compressImage";
import {
  stripPngChunks,
  stripPngWebpMetadata,
  stripWebpChunks,
} from "./stripPngWebpMetadata";

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const u32be = (v: number) => [
  v >>> 24,
  (v >> 16) & 0xff,
  (v >> 8) & 0xff,
  v & 0xff,
];
const u32le = (v: number) => [
  v & 0xff,
  (v >> 8) & 0xff,
  (v >> 16) & 0xff,
  v >>> 24,
];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Координати у вигляді тексту: шукаємо їх у виході як доказ витоку. */
const GPS_MARK = ascii("GPS:50.4501,30.5234");

/** Чанк PNG; CRC тут не рахується, стрипер його не читає й не переписує. */
function pngChunk(type: string, data: number[]): number[] {
  return [
    ...u32be(data.length),
    ...ascii(type),
    ...data,
    0xde,
    0xad,
    0xbe,
    0xef,
  ];
}

function png(...chunks: number[][]): Uint8Array {
  return new Uint8Array([...PNG_SIGNATURE, ...chunks.flat()]);
}

const IHDR = pngChunk("IHDR", new Array<number>(13).fill(1));
const IDAT = pngChunk("IDAT", [1, 2, 3, 4, 5]);
const IEND = pngChunk("IEND", []);

function webpChunk(type: string, data: number[]): number[] {
  return [
    ...ascii(type),
    ...u32le(data.length),
    ...data,
    ...(data.length & 1 ? [0] : []),
  ];
}

function webp(...chunks: number[][]): Uint8Array {
  const body = chunks.flat();
  return new Uint8Array([
    ...ascii("RIFF"),
    ...u32le(4 + body.length),
    ...ascii("WEBP"),
    ...body,
  ]);
}

/** VP8X: прапорці (1 байт) + 3 резервні + ширина й висота по 3 байти. */
const vp8x = (flags: number) =>
  webpChunk("VP8X", [flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
const VP8 = webpChunk("VP8 ", [9, 8, 7, 6, 5]);

function includes(haystack: Uint8Array, needle: number[]): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let k = 0; k < needle.length; k++) {
      if (haystack[i + k] !== needle[k]) continue outer;
    }
    return true;
  }
  return false;
}

describe("stripPngChunks", () => {
  it("викидає eXIf, tEXt, zTXt, iTXt і tIME, решту лишає байт у байт", () => {
    const source = png(
      IHDR,
      pngChunk("eXIf", GPS_MARK),
      pngChunk("tEXt", ascii("Author\0Олена")),
      pngChunk("zTXt", [1, 2, 3]),
      pngChunk("iTXt", [...ascii("XML:com.adobe.xmp\0"), ...GPS_MARK]),
      pngChunk("tIME", [7, 234, 12, 15, 10, 0, 0]),
      pngChunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]),
      IDAT,
      IEND,
    );

    const out = stripPngChunks(source);

    expect(out).not.toBeNull();
    expect(Array.from(out!)).toEqual(
      Array.from(
        png(
          IHDR,
          pngChunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]),
          IDAT,
          IEND,
        ),
      ),
    );
    expect(includes(out!, GPS_MARK)).toBe(false);
  });

  it("PNG без метаданих не чіпає", () => {
    expect(stripPngChunks(png(IHDR, IDAT, IEND))).toBeNull();
  });

  it("не PNG і бита структура дають null, а не обрізаний файл", () => {
    expect(stripPngChunks(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(stripPngChunks(webp(VP8))).toBeNull();
    const truncated = png(IHDR, pngChunk("eXIf", GPS_MARK), IDAT).subarray(
      0,
      PNG_SIGNATURE.length + IHDR.length + 20,
    );
    expect(stripPngChunks(truncated)).toBeNull();
    // Довжина чанка більша за файл.
    const lying = png(IHDR, [...u32be(9999), ...ascii("eXIf"), 1, 2, 3, 4]);
    expect(stripPngChunks(lying)).toBeNull();
  });
});

describe("stripWebpChunks", () => {
  it("викидає EXIF і XMP, гасить їхні прапорці у VP8X, перераховує розмір", () => {
    // 0x10 = альфа: чужий прапорець має пережити чистку.
    const source = webp(
      vp8x(0x10 | 0x08 | 0x04),
      VP8,
      webpChunk("EXIF", GPS_MARK),
      webpChunk("XMP ", [...ascii("<x:xmpmeta>"), ...GPS_MARK]),
    );

    const out = stripWebpChunks(source);

    expect(out).not.toBeNull();
    expect(Array.from(out!)).toEqual(Array.from(webp(vp8x(0x10), VP8)));
    expect(includes(out!, GPS_MARK)).toBe(false);
  });

  it("WebP без метаданих не чіпає", () => {
    expect(stripWebpChunks(webp(VP8))).toBeNull();
    expect(stripWebpChunks(webp(vp8x(0x10), VP8))).toBeNull();
  });

  it("не WebP і бита структура дають null", () => {
    expect(stripWebpChunks(png(IHDR, IDAT, IEND))).toBeNull();
    expect(stripWebpChunks(new Uint8Array(30))).toBeNull();
    const lying = new Uint8Array([
      ...ascii("RIFF"),
      ...u32le(40),
      ...ascii("WEBP"),
      ...ascii("EXIF"),
      ...u32le(9999),
      ...new Array<number>(28).fill(7),
    ]);
    expect(stripWebpChunks(lying)).toBeNull();
  });
});

describe("stripPngWebpMetadata", () => {
  it("повертає файл того самого типу й імені без метаданих", async () => {
    const original = new File(
      [png(IHDR, pngChunk("eXIf", GPS_MARK), IDAT, IEND) as BlobPart],
      "screen.png",
      { type: "image/png", lastModified: 42 },
    );

    const result = await stripPngWebpMetadata(original);

    expect(result).toMatchObject({
      name: "screen.png",
      type: "image/png",
      lastModified: 42,
    });
    const bytes = new Uint8Array(await result!.arrayBuffer());
    expect(includes(bytes, GPS_MARK)).toBe(false);
  });

  it("інші типи не читає взагалі", async () => {
    const jpeg = new File([new Uint8Array([0xff, 0xd8])], "a.jpg", {
      type: "image/jpeg",
    });
    expect(await stripPngWebpMetadata(jpeg)).toBeNull();
  });
});

describe("compressImageFile: малі PNG і WebP", () => {
  it("малий PNG з eXIf іде далі без координат", async () => {
    const original = new File(
      [png(IHDR, pngChunk("eXIf", GPS_MARK), IDAT, IEND) as BlobPart],
      "dish.png",
      { type: "image/png" },
    );

    const result = await compressImageFile(original);

    expect(result).toMatchObject({ name: "dish.png", type: "image/png" });
    const bytes = new Uint8Array(await result!.arrayBuffer());
    expect(includes(bytes, GPS_MARK)).toBe(false);
  });

  it("малий WebP з EXIF іде далі без координат", async () => {
    const original = new File(
      [webp(vp8x(0x08), VP8, webpChunk("EXIF", GPS_MARK)) as BlobPart],
      "dish.webp",
      { type: "image/webp" },
    );

    const result = await compressImageFile(original);

    expect(result).toMatchObject({ name: "dish.webp", type: "image/webp" });
    const bytes = new Uint8Array(await result!.arrayBuffer());
    expect(includes(bytes, GPS_MARK)).toBe(false);
  });

  it("малий PNG без метаданих лишається оригіналом (null)", async () => {
    const original = new File([png(IHDR, IDAT, IEND) as BlobPart], "a.png", {
      type: "image/png",
    });
    expect(await compressImageFile(original)).toBeNull();
  });
});
