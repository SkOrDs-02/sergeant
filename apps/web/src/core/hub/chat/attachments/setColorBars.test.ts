import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { AttachmentRecord } from "@sergeant/shared";
import { applySetColorBars } from "./applySetColorBars";
import { readSetColorBars, type PixelSource } from "./setColorBars";

const GYMUP_DIR = resolve(
  __dirname,
  "../../../../../../server/src/__fixtures__/attachments-eval/gymup",
);

/** Мінімальний декодер PNG 8 біт RGB/RGBA без інтерлейсу: лише для тесту. */
function decodePng(buf: Buffer): PixelSource {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  const channels = colorType === 6 ? 4 : 3;
  const idat: Buffer[] = [];
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    if (type === "IDAT") idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x] ?? 0;
      const a = x >= channels ? (rows[y * stride + x - channels] ?? 0) : 0;
      const b = y > 0 ? (rows[(y - 1) * stride + x] ?? 0) : 0;
      const c =
        x >= channels && y > 0
          ? (rows[(y - 1) * stride + x - channels] ?? 0)
          : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rows[y * stride + x] = (v + pred) & 0xff;
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rows[i * channels] ?? 0;
    data[i * 4 + 1] = rows[i * channels + 1] ?? 0;
    data[i * 4 + 2] = rows[i * channels + 2] ?? 0;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** Зменшення білінійно, як робить браузер при показі на іншій щільності. */
function scale(img: PixelSource, factor: number): PixelSource {
  const width = Math.round(img.width * factor);
  const height = Math.round(img.height * factor);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, (x + 0.5) / factor - 0.5);
      const sy = Math.min(img.height - 1, (y + 0.5) / factor - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const y0 = Math.max(0, Math.floor(sy));
      const x1 = Math.min(img.width - 1, x0 + 1);
      const y1 = Math.min(img.height - 1, y0 + 1);
      const fx = Math.max(0, sx - x0);
      const fy = Math.max(0, sy - y0);
      for (let ch = 0; ch < 4; ch++) {
        const at = (xx: number, yy: number) =>
          img.data[(yy * img.width + xx) * 4 + ch] ?? 0;
        const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
        const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
        data[(y * width + x) * 4 + ch] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  return { width, height, data };
}

/** Детермінований шум ±10 на канал, як після стиснення JPEG. */
function noisy(img: PixelSource): PixelSource {
  const data = new Uint8ClampedArray(img.data);
  let seed = 7;
  for (let i = 0; i < data.length; i++) {
    if (i % 4 === 3) continue;
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (data[i] ?? 0) + ((seed % 21) - 10);
  }
  return { ...img, data };
}

const W = { setType: "warmup", rpe: null };
const NONE = { setType: null, rpe: null };
const rpe = (n: number) => ({ setType: null, rpe: n });

/** Еталон з `expected.json`: вузька смужка поточного тренування. */
const EXPECTED = [
  ["gymup-01.png", [W, rpe(7), rpe(9), NONE]],
  ["gymup-02.png", [NONE, rpe(6), rpe(7), rpe(9)]],
  ["gymup-03.png", [W, rpe(7), rpe(9), NONE]],
  ["gymup-04.png", [W, rpe(8), rpe(9), rpe(9)]],
  ["gymup-05.png", [W, rpe(6), rpe(7), rpe(9)]],
  ["gymup-06.png", []],
] as const;

const images = new Map(
  EXPECTED.map(([name]) => [
    name,
    decodePng(readFileSync(resolve(GYMUP_DIR, name))),
  ]),
);

describe("readSetColorBars на еталонних скрінах GymUp", () => {
  it.each(EXPECTED)("%s в оригіналі", (name, marks) => {
    expect(readSetColorBars(images.get(name)!)).toEqual(marks);
  });

  it.each(EXPECTED)("%s у масштабі 0,5 з шумом", (name, marks) => {
    expect(readSetColorBars(noisy(scale(images.get(name)!, 0.5)))).toEqual(
      marks,
    );
  });

  it.each(EXPECTED)("%s у масштабі 0,6", (name, marks) => {
    expect(readSetColorBars(scale(images.get(name)!, 0.6))).toEqual(marks);
  });
});

describe("readSetColorBars: сумнів дає null", () => {
  it("колір вузької смужки поза палітрою", () => {
    const img = images.get("gymup-01.png")!;
    const data = new Uint8ClampedArray(img.data);
    // Фіолетова вузька смужка на всю висоту першого рядка.
    for (let y = 520; y < 655; y++) {
      for (let x = 27; x < 40; x++) {
        const i = (y * img.width + x) * 4;
        data[i] = 150;
        data[i + 1] = 40;
        data[i + 2] = 220;
      }
    }
    expect(readSetColorBars({ ...img, data })).toBeNull();
  });

  it("крихітна картинка не читається", () => {
    expect(
      readSetColorBars({ width: 10, height: 10, data: new Uint8Array(400) }),
    ).toBeNull();
  });
});

describe("applySetColorBars", () => {
  const set = (file: number | null) => ({
    weight: 20,
    reps: 10,
    durationSec: null,
    distanceM: null,
    setType: null,
    rpe: 5,
    file,
  });
  const record = (
    sets: ReturnType<typeof set>[][],
    sourceApp = "GymUp",
  ): AttachmentRecord => ({
    id: "r0",
    kind: "workout",
    sourceApp,
    files: [0, 1],
    confidence: 0.9,
    status: "ok",
    checks: [],
    data: {
      date: "2026-11-30",
      startTime: null,
      durationSec: 3497,
      shownTotals: null,
      exercises: sets.map((s, i) => ({
        nameSource: `E${i}`,
        catalogId: null,
        matchConfidence: 0,
        shownTotals: null,
        sets: s,
      })),
    },
  });
  const files = [new File(["a"], "a.png"), new File(["b"], "b.png")];
  const decode = async (f: File) =>
    images.get(f.name === "a.png" ? "gymup-01.png" : "gymup-02.png") ?? null;
  const effort = (r: { data: unknown }) =>
    (
      r.data as {
        exercises: Array<{ sets: Array<{ setType: unknown; rpe: unknown }> }>;
      }
    ).exercises.map((e) => e.sets.map((s) => [s.setType, s.rpe]));

  it("підходи кожного файлу отримують смужки за порядком", async () => {
    const r = record([
      [set(0), set(0), set(0), set(0)],
      [set(1), set(1), set(1), set(1)],
    ]);
    const out = await applySetColorBars(r, files, decode);
    expect(out.effortUnread).toBe(false);
    expect(effort(out.record)).toEqual([
      [
        ["warmup", null],
        [null, 7],
        [null, 9],
        [null, null],
      ],
      [
        [null, null],
        [null, 6],
        [null, 7],
        [null, 9],
      ],
    ]);
  });

  it("кількість не зійшлась: важкість цього файлу порожня", async () => {
    const r = record([
      [set(0), set(0), set(0)],
      [set(1), set(1), set(1), set(1)],
    ]);
    const out = await applySetColorBars(r, files, decode);
    expect(out.effortUnread).toBe(true);
    expect(effort(out.record)[0]).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect(effort(out.record)[1]![1]).toEqual([null, 6]);
  });

  it("підхід без файлу лишається порожнім і просить руками", async () => {
    const out = await applySetColorBars(record([[set(null)]]), files, decode);
    expect(out.effortUnread).toBe(true);
    expect(effort(out.record)).toEqual([[[null, null]]]);
  });

  it("інший застосунок не чіпається", async () => {
    const r = record([[set(0)]], "Strong");
    const out = await applySetColorBars(r, files, decode);
    expect(out).toEqual({ record: r, effortUnread: false });
  });
});
