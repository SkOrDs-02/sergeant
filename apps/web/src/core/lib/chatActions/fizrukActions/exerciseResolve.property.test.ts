/**
 * Резолвер назв вправ чату на повному каталозі: вбудовані вправи плюс
 * синтетичні користувацькі до 450 загалом. Стереже, що точна назва й кожен
 * аліас вбудованої вправи ведуть саме в неї, що регістр, апостроф і зайві
 * пробіли не плодять дублів, і що довільний рядок ніколи не кидає.
 */
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FizrukData } from "@sergeant/fizruk-domain";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";
import {
  __resetPendingChatExercisesForTests,
  createChatExerciseResolver,
} from "./exerciseResolve";

const RUNS = { numRuns: 200 };
const BUILTIN = FizrukData.EXERCISES;
const CATALOG_SIZE = 450;

const CUSTOM: FizrukData.RawExerciseDef[] = Array.from(
  { length: CATALOG_SIZE - BUILTIN.length },
  (_, i) => ({
    id: `custom_syn_${i}`,
    name: { uk: `Синтетична вправа ${i}`, en: `Synthetic move ${i}` },
    primaryGroup: "full_body",
    muscles: { primary: [], secondary: [] },
    _custom: true,
  }),
);

beforeEach(() => {
  __resetPendingChatExercisesForTests();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({ customExercises: CUSTOM });
});
afterEach(() => clearFizrukSqliteCache());

const labelsOf = (ex: FizrukData.RawExerciseDef): string[] =>
  [ex.name?.uk, ex.name?.en, ...(ex.aliases ?? [])].filter(
    (l): l is string => typeof l === "string" && l.trim() !== "",
  );

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Мітка → вправи, у яких вона є (колізії між вправами каталогу). */
const owners = new Map<string, Set<string>>();
for (const ex of BUILTIN) {
  for (const label of labelsOf(ex)) {
    const k = key(label);
    owners.set(k, (owners.get(k) ?? new Set()).add(ex.id));
  }
}
const uniqueLabels = BUILTIN.flatMap((ex) =>
  labelsOf(ex)
    .filter((l) => owners.get(key(l))?.size === 1)
    .map((label) => ({ id: ex.id, label })),
);

describe("резолвер на каталозі з 450 вправ", () => {
  it("каталог справді з 450 вправ", () => {
    expect(BUILTIN.length + CUSTOM.length).toBe(CATALOG_SIZE);
  });

  it("точна назва й кожен аліас вбудованої вправи ведуть саме в неї", () => {
    const r = createChatExerciseResolver();
    const wrong = uniqueLabels
      .map(({ id, label }) => ({ id, label, got: r.resolve(label).id }))
      .filter((x) => x.got !== x.id);
    expect(wrong).toEqual([]);
    expect(r.created).toHaveLength(0);
  });

  it("синтетичні користувацькі вправи знаходяться за назвою", () => {
    const r = createChatExerciseResolver();
    for (const ex of CUSTOM) expect(r.resolve(ex.name.uk).id).toBe(ex.id);
    expect(r.created).toHaveLength(0);
  });

  it("регістр, зайві пробіли й варіант апострофа не плодять дубль", () => {
    const withApostrophe = uniqueLabels.filter(({ label }) =>
      /[ʼ’']/.test(label),
    );
    fc.assert(
      fc.property(
        fc.constantFrom(...uniqueLabels, ...withApostrophe),
        fc.constantFrom("upper", "lower", "pad", "inner"),
        // Бектик («зап`ястя») `foldApostrophes` не згортає: це рішення
        // `@sergeant/shared`, не резолвера.
        fc.constantFrom("'", "’", "ʼ", "‘"),
        ({ id, label }, mode, apostrophe) => {
          __resetPendingChatExercisesForTests();
          let q = label.replace(/[ʼ’'`]/g, apostrophe);
          if (mode === "upper") q = q.toLocaleUpperCase("uk");
          if (mode === "lower") q = q.toLocaleLowerCase("uk");
          if (mode === "pad") q = `  ${q}\t `;
          if (mode === "inner") q = q.replace(/ /g, "  ");
          const r = createChatExerciseResolver();
          expect(r.resolve(q).id).toBe(id);
          expect(r.created).toHaveLength(0);
        },
      ),
      RUNS,
    );
  });

  // Порожню назву відсіюють виконавці до резолвера (`log_set`, `log_workout`,
  // `plan_workout`), тож тут лише непорожні рядки.
  it("довільний рядок не кидає й дає непорожній id; повтор у новому виклику ту саму вправу", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (raw) => {
        const name = raw.trim() ? raw : `x${raw}`;
        __resetPendingChatExercisesForTests();
        const first = createChatExerciseResolver();
        const a = first.resolve(name);
        expect(a.id.length).toBeGreaterThan(0);
        expect(first.created.length).toBeLessThanOrEqual(1);
        // Другий tool call того ж ходу: інший резолвер, кеш ще не оновився.
        const b = createChatExerciseResolver().resolve(name);
        expect(b.id).toBe(a.id);
      }),
      RUNS,
    );
  });

  it("два паралельні виклики з тією самою невідомою назвою в різному регістрі дають одну вправу", () => {
    const a = createChatExerciseResolver().resolve("Мій рух на кільцях");
    const b = createChatExerciseResolver().resolve("  мій РУХ на кільцях ");
    expect(b.id).toBe(a.id);
  });

  // «тяга» є аліасом станової, тож це точний збіг; «жим» не є нічиїм
  // аліасом і має два десятки часткових збігів, тож стає новою вправою.
  it("короткі омоніми: точний аліас веде у свою вправу, інакше нова вправа, не перша-ліпша", () => {
    for (const q of ["жим", "тяга", "присід", "махи", "біцепс"]) {
      __resetPendingChatExercisesForTests();
      const r = createChatExerciseResolver();
      const ex = r.resolve(q);
      const exact = owners.get(key(q));
      if (exact?.size === 1) {
        expect(ex.id).toBe([...exact][0]);
      } else {
        const partial = BUILTIN.filter((b) =>
          labelsOf(b).some((l) => key(l).includes(key(q))),
        );
        if (partial.length === 1) expect(ex.id).toBe(partial[0]!.id);
        else expect(r.created).toEqual([ex]);
      }
    }
  });
});
