/**
 * Status: Active
 *
 * Контрольні суми: код перераховує те, що застосунок сам показує на екрані
 * (тоннаж, повтори, підходи, сума чека), з витягнутих моделлю рядків.
 * Розбіжність не виправляється, а повертається як `ok: false`: web
 * підсвічує вправу й блокує «Записати» до перегляду (спека § Тренування).
 */
import type { AttachmentCheck, AttachmentWorkout } from "@sergeant/shared";
import type { ReceiptDraft } from "@sergeant/shared";

type Set = AttachmentWorkout["exercises"][number]["sets"][number];

interface Sums {
  tonnageKg: number;
  reps: number;
  sets: number;
}

function sum(sets: readonly Set[]): Sums {
  let tonnageKg = 0;
  let reps = 0;
  for (const s of sets) {
    reps += s.reps ?? 0;
    tonnageKg += (s.weight ?? 0) * (s.reps ?? 0);
  }
  return { tonnageKg, reps, sets: sets.length };
}

/** Допуск: 1 одиниця або 0,5 % (округлення «6,60 т» на екрані). */
function close(expected: number, actual: number): boolean {
  return Math.abs(expected - actual) <= Math.max(1, Math.abs(expected) * 0.005);
}

/**
 * Застосунки по-різному рахують розминку: GymUp включає її в тоннаж,
 * інші ні. Збіг хоча б з одним варіантом означає, що підходи витягнуто
 * правильно; `actual` тоді той варіант, що збігся.
 */
function pick(expected: number, all: number, working: number) {
  if (close(expected, all)) return { ok: true, actual: all };
  if (close(expected, working)) return { ok: true, actual: working };
  return { ok: false, actual: all };
}

function compare(
  out: AttachmentCheck[],
  shown: AttachmentWorkout["shownTotals"],
  all: Sums,
  working: Sums,
  codes: {
    tonnage: AttachmentCheck["code"];
    reps: AttachmentCheck["code"];
    sets: AttachmentCheck["code"];
  },
  exerciseIndex: number | null,
): void {
  if (!shown) return;
  const pairs = [
    [codes.tonnage, shown.tonnageKg, all.tonnageKg, working.tonnageKg],
    [codes.reps, shown.reps, all.reps, working.reps],
    [codes.sets, shown.sets, all.sets, working.sets],
  ] as const;
  for (const [code, expected, a, w] of pairs) {
    if (expected === null) continue;
    const r = pick(expected, a, w);
    out.push({
      code,
      ok: r.ok,
      expected,
      actual: Math.round(r.actual * 100) / 100,
      exerciseIndex,
    });
  }
}

export function workoutChecks(w: AttachmentWorkout): AttachmentCheck[] {
  const out: AttachmentCheck[] = [];
  const allSets: Set[] = [];
  const workingSets: Set[] = [];
  w.exercises.forEach((e, i) => {
    const working = e.sets.filter((s) => s.setType !== "warmup");
    allSets.push(...e.sets);
    workingSets.push(...working);
    compare(
      out,
      e.shownTotals,
      sum(e.sets),
      sum(working),
      {
        tonnage: "exercise_tonnage",
        reps: "exercise_reps",
        sets: "exercise_sets",
      },
      i,
    );
  });
  compare(
    out,
    w.shownTotals,
    sum(allSets),
    sum(workingSets),
    { tonnage: "total_tonnage", reps: "total_reps", sets: "total_sets" },
    null,
  );
  return out;
}

/**
 * Звіряємо лише повний перелік із відомими сумами та додатним підсумком.
 * Допуск 1 копійка на округлення вагових товарів.
 */
export function receiptChecks(r: ReceiptDraft): AttachmentCheck[] {
  if (r.totalKopiykas <= 0 || r.items.length === 0) return [];
  if (
    r.source === "vision" &&
    (!r.totalKnown ||
      !r.itemsComplete ||
      r.items.some((item) => !item.sumKnown))
  ) {
    return [];
  }
  const actual = r.items.reduce((acc, it) => acc + it.sumKopiykas, 0);
  return [
    {
      code: "receipt_items_sum",
      ok: Math.abs(actual - r.totalKopiykas) <= 1,
      expected: r.totalKopiykas,
      actual,
      exerciseIndex: null,
    },
  ];
}
