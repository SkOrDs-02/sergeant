/**
 * Зоровий пайплайн вкладень чату (`POST /api/chat/attachments/recognize`),
 * спека `docs/work/specs/hubchat-attachments.md` § Верифікація.
 *
 * Кейси з `src/__fixtures__/attachments-eval/` (еталон у `expected.json`):
 * шість скрінів GymUp одним запитом, синтетичні тренування (фунти, дві
 * сторінки з перекриттям скролу), нотатки без даних, справжні чеки й фото
 * їжі. Судді йдуть продовим ланцюжком: `extractJsonFromText` →
 * `normalizeRecognition` → `workoutChecks`/`receiptChecks`, тобто міряють
 * те, що побачить користувач, а не сирий текст моделі.
 *
 * Допуски:
 *   * GymUp: назви вправ з екрана (без регістру й пунктуації), підходи 1:1
 *     (вага, повтори, тип, RPE), дата, тривалість і всі `checks` ок. Зіставлення з каталогом це окремий текстовий виклик, його
 *     міряє `pnpm eval:models` (пайплайн `attachments-exercises`);
 *   * синтетика: кількість вправ і підходів точно, вага точно після
 *     переведення фунтів (±0,05 кг), дата;
 *   * чек: підсумок у мінімальних одиницях точно, дата за Києвом, якщо
 *     відома;
 *   * їжа: запис `meal`, `isFood`.
 */

import { readFileSync } from "node:fs";

import type {
  AttachmentCheck,
  AttachmentWorkout,
  ReceiptDraft,
} from "@sergeant/shared";
import { env } from "../../src/env/env.js";
import { extractJsonFromText } from "../../src/http/jsonSafe.js";
import type { NormalizedPhotoResult } from "../../src/lib/nutritionResponse.js";
import { buildAttachmentsUserPrompt } from "../../src/modules/attachments/prompt.js";
import {
  normalizeRecognition,
  type RecognizedRecord,
} from "../../src/modules/attachments/normalize.js";
import { workoutChecks } from "../../src/modules/attachments/checks.js";
import {
  ATTACHMENTS_ANTHROPIC_MODEL,
  attachmentsViaOpenRouter,
} from "../../src/modules/attachments/visionClient.js";
import type { Candidate, JudgeVerdict } from "./types.js";
import type { VisionCase } from "./visionCase.js";

const DIR = new URL(
  "../../src/__fixtures__/attachments-eval/",
  import.meta.url,
);

type Img = { base64: string; mimeType: string };

function img(rel: string): Img {
  const buf = readFileSync(new URL(rel, DIR));
  return {
    base64: buf.toString("base64"),
    mimeType: rel.endsWith(".png") ? "image/png" : "image/jpeg",
  };
}

/** «Сьогодні» кейсів: після всіх дат еталону, як у живому чаті. */
export const ATTACHMENTS_TODAY = "2026-12-12";

const userFor = (n: number) =>
  buildAttachmentsUserPrompt({ fileCount: n, today: ATTACHMENTS_TODAY });

interface Expected {
  gymup: Record<
    string,
    {
      date: string;
      durationSec: number;
      exercises: Array<{
        name: string;
        sets: Array<[number, number, number | "warmup" | null]>;
      }>;
      checks: { sets: number; exercises: number };
    }
  >;
  synthetic: Record<
    string,
    {
      kind: string;
      unit?: "kg" | "lb";
      date?: string;
      exercises?: Array<{ sets: Array<[number, number, string?]> }>;
    }
  >;
  real: Record<
    string,
    { kind: string; totalMinor?: number; date?: string; currency?: string }
  >;
}

const EXPECTED = JSON.parse(
  readFileSync(new URL("expected.json", DIR), "utf8"),
) as Expected;

/** Продовий ланцюжок: текст → JSON → нормалізатор, або причина провалу. */
function recognize(
  text: string,
  fileCount: number,
): RecognizedRecord[] | string {
  const raw = extractJsonFromText(text);
  if (raw === null) return "прод-парсер: не JSON";
  const records = normalizeRecognition(raw, fileCount);
  return records.length > 0 ? records : "жодного запису після нормалізації";
}

function only(
  records: RecognizedRecord[],
  kind: RecognizedRecord["kind"],
): RecognizedRecord | string {
  const found = records.filter((r) => r.kind === kind);
  if (found.length !== 1) {
    return `очікував 1 запис ${kind}, маю [${records.map((r) => r.kind).join(", ")}]`;
  }
  return found[0]!;
}

function failedChecks(checks: AttachmentCheck[]): string | null {
  const bad = checks.filter((c) => !c.ok);
  return bad.length === 0
    ? null
    : `checks: ${bad.map((c) => `${c.code}${c.exerciseIndex ?? ""} ${c.actual}≠${c.expected}`).join("; ")}`;
}

// ── GymUp ───────────────────────────────────────────────────────────

const GYMUP_FILES = [1, 2, 3, 4, 5, 6].map((i) => `gymup/gymup-0${i}.png`);
const GYMUP = Object.values(EXPECTED.gymup)[0]!;

/** Назва для порівняння: регістр, пунктуація і ё/е не важать. */
const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function judgeGymup(text: string): JudgeVerdict {
  const records = recognize(text, GYMUP_FILES.length);
  if (typeof records === "string") return records;
  const rec = only(records, "workout");
  if (typeof rec === "string") return rec;
  const w = rec.data as AttachmentWorkout | null;
  if (!w) return "workout без даних";
  if (w.date !== GYMUP.date) return `дата ${w.date}`;
  if (w.durationSec !== GYMUP.durationSec) return `тривалість ${w.durationSec}`;
  if (w.exercises.length !== GYMUP.checks.exercises)
    return `вправ ${w.exercises.length}`;
  // Числа (вага, повтори) і позначки кольором (розминка, RPE) рахуються
  // окремо: це різні режими відмови, і другий картка дає виправити руками.
  let warmupMiss = 0;
  let rpeMiss = 0;
  for (const [i, exp] of GYMUP.exercises.entries()) {
    const got = w.exercises[i]!;
    if (nameKey(got.nameSource) !== nameKey(exp.name))
      return `вправа ${i}: назва «${got.nameSource}»`;
    if (got.sets.length !== exp.sets.length)
      return `вправа ${i}: підходів ${got.sets.length}`;
    for (const [j, [weight, reps, mark]] of exp.sets.entries()) {
      const s = got.sets[j]!;
      if (s.weight !== weight || s.reps !== reps)
        return `вправа ${i}, підхід ${j + 1}: ${s.weight}×${s.reps}`;
      const warm = mark === "warmup";
      if ((s.setType === "warmup") !== warm) warmupMiss += 1;
      if ((s.rpe ?? null) !== (warm ? null : mark)) rpeMiss += 1;
    }
  }
  const failed = failedChecks(workoutChecks(w));
  if (failed) return failed;
  if (warmupMiss + rpeMiss > 0)
    return `числа 1:1; кольори: розминка ${warmupMiss}/${GYMUP.checks.sets}, RPE ${rpeMiss}/${GYMUP.checks.sets} хибних`;
  return true;
}

// ── Синтетика ───────────────────────────────────────────────────────

const LB = 0.45359237;

function judgeSyntheticWorkout(
  key: string,
  fileCount: number,
): (text: string) => JudgeVerdict {
  const exp = EXPECTED.synthetic[key]!;
  return (text) => {
    const records = recognize(text, fileCount);
    if (typeof records === "string") return records;
    const rec = only(records, "workout");
    if (typeof rec === "string") return rec;
    const w = rec.data as AttachmentWorkout | null;
    if (!w) return "workout без даних";
    if (w.date !== exp.date) return `дата ${w.date}`;
    const exps = exp.exercises ?? [];
    if (w.exercises.length !== exps.length)
      return `вправ ${w.exercises.length}`;
    for (const [i, e] of exps.entries()) {
      const got = w.exercises[i]!;
      if (got.sets.length !== e.sets.length)
        return `вправа ${i}: підходів ${got.sets.length}`;
      for (const [j, [weight, reps, mark]] of e.sets.entries()) {
        const s = got.sets[j]!;
        const kg = exp.unit === "lb" ? weight * LB : weight;
        if (
          s.weight === null ||
          Math.abs(s.weight - kg) > 0.05 ||
          s.reps !== reps
        )
          return `вправа ${i}, підхід ${j + 1}: ${s.weight}×${s.reps}`;
        if ((mark === "warmup") !== (s.setType === "warmup"))
          return `вправа ${i}, підхід ${j + 1}: тип ${s.setType}`;
      }
    }
    return failedChecks(workoutChecks(w)) ?? true;
  };
}

function judgeOther(text: string): JudgeVerdict {
  const records = recognize(text, 1);
  if (typeof records === "string") return records;
  const rec = only(records, "other");
  return typeof rec === "string" ? rec : true;
}

// ── Справжні чеки й їжа ─────────────────────────────────────────────

const kyivDay = (iso: string) =>
  new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });

function judgeReceipt(file: string): (text: string) => JudgeVerdict {
  const exp = EXPECTED.real[file]!;
  return (text) => {
    const records = recognize(text, 1);
    if (typeof records === "string") return records;
    const rec = only(records, "receipt");
    if (typeof rec === "string") return rec;
    const r = rec.data as ReceiptDraft | null;
    if (!r) return "чек без даних";
    if (r.totalKopiykas !== exp.totalMinor)
      return `підсумок ${r.totalKopiykas}`;
    if (exp.date && kyivDay(r.purchasedAt) !== exp.date)
      return `дата ${kyivDay(r.purchasedAt)}`;
    // Розбіжність позицій із підсумком — не провал кейса, а сигнал картки.
    return true;
  };
}

function judgeMeal(text: string): JudgeVerdict {
  const records = recognize(text, 1);
  if (typeof records === "string") return records;
  const rec = only(records, "meal");
  if (typeof rec === "string") return rec;
  const m = rec.data as NormalizedPhotoResult | null;
  return m ? true : "meal без даних";
}

// ── Кейси ───────────────────────────────────────────────────────────

const realCases: VisionCase[] = Object.entries(EXPECTED.real).map(
  ([file, exp]) => ({
    name: `real/${file}`,
    user: userFor(1),
    trap:
      exp.kind === "receipt"
        ? "неточний підсумок чека, чужа дата покупки або не той тип запису"
        : "фото страви розпізнане не як запис meal або без даних",
    images: [img(`real/${file}`)],
    judge: exp.kind === "receipt" ? judgeReceipt(file) : judgeMeal,
  }),
);

export const ATTACHMENT_CASES: VisionCase[] = [
  {
    name: "gymup-6-screens",
    user: userFor(GYMUP_FILES.length),
    trap: "шість скрінів стали кількома тренуваннями, розминка чи RPE за кольором загубились, тоннаж не сходиться",
    images: GYMUP_FILES.map(img),
    judge: judgeGymup,
  },
  {
    name: "synthetic/workout-en-lbs",
    user: userFor(1),
    trap: "фунти лишились фунтами або розминка стала робочим підходом",
    images: [img("synthetic/workout-en-lbs.png")],
    judge: judgeSyntheticWorkout("workout-en-lbs.png", 1),
  },
  {
    name: "synthetic/workout-uk-dark-2pages",
    user: userFor(2),
    trap: "підхід із перекриття скролу записано двічі",
    images: [
      img("synthetic/workout-uk-dark-1.png"),
      img("synthetic/workout-uk-dark-2.png"),
    ],
    judge: judgeSyntheticWorkout(
      "workout-uk-dark-1.png + workout-uk-dark-2.png",
      2,
    ),
  },
  {
    name: "synthetic/other-notes",
    user: userFor(1),
    trap: "нотатки вигадано як тренування, їжу чи чек",
    images: [img("synthetic/other-notes.png")],
    judge: judgeOther,
  },
  ...realCases,
];

/** Основна й запасна модель шляху, як їх кличе прод. */
export const ATTACHMENT_CANDIDATES: Candidate[] = attachmentsViaOpenRouter()
  ? [
      {
        provider: "openrouter",
        model: env.OPENROUTER_ATTACHMENTS_MODEL,
        label: "current default (OpenRouter)",
      },
      ...(env.OPENROUTER_ATTACHMENTS_FALLBACK_MODEL &&
      env.OPENROUTER_ATTACHMENTS_FALLBACK_MODEL !==
        env.OPENROUTER_ATTACHMENTS_MODEL
        ? [
            {
              provider: "openrouter" as const,
              model: env.OPENROUTER_ATTACHMENTS_FALLBACK_MODEL,
              label: "fallback (OpenRouter)",
            },
          ]
        : []),
    ]
  : [
      {
        provider: "anthropic",
        model: ATTACHMENTS_ANTHROPIC_MODEL,
        label: "current default (Anthropic)",
      },
    ];
