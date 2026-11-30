import { describe, expect, it } from "vitest";
import { planVoiceSets } from "./voiceSetPlan";

describe("planVoiceSets", () => {
  it("відмовляє без повторів: «80 кг» і «три підходи» не є підходом", () => {
    expect(
      planVoiceSets({ weight: 80, reps: null, sets: null }, [], false),
    ).toEqual({
      ok: false,
    });
    expect(
      planVoiceSets({ weight: null, reps: null, sets: 3 }, [], false),
    ).toEqual({
      ok: false,
    });
    expect(
      planVoiceSets({ weight: 80, reps: 0, sets: null }, [], false),
    ).toEqual({
      ok: false,
    });
  });

  it("«3 підходи по 10» дає три зарахованих підходи", () => {
    const plan = planVoiceSets({ weight: 60, reps: 10, sets: 3 }, [], false);
    expect(plan).toMatchObject({ ok: true, appended: 3 });
    if (plan.ok) {
      expect(plan.sets).toEqual([
        { weightKg: 60, reps: 10, done: true },
        { weightKg: 60, reps: 10, done: true },
        { weightKg: 60, reps: 10, done: true },
      ]);
    }
  });

  it("заповнює порожній плановий рядок, а не дописує в кінець", () => {
    const plan = planVoiceSets(
      { weight: null, reps: 8, sets: null },
      [
        { weightKg: 50, reps: 8 },
        { weightKg: 55, reps: 0, done: false },
      ],
      false,
    );
    expect(plan).toMatchObject({ ok: true, appended: 0 });
    if (plan.ok) {
      expect(plan.sets).toEqual([
        { weightKg: 50, reps: 8 },
        { weightKg: 55, reps: 8, done: true },
      ]);
    }
  });

  it("у ретро не ставить done", () => {
    const plan = planVoiceSets({ weight: 40, reps: 5, sets: null }, [], true);
    if (plan.ok) expect(plan.sets).toEqual([{ weightKg: 40, reps: 5 }]);
    else throw new Error("expected ok");
  });

  it("стеля підходів з однієї фрази", () => {
    const plan = planVoiceSets({ weight: 1, reps: 1, sets: 99 }, [], false);
    if (plan.ok) expect(plan.sets).toHaveLength(10);
    else throw new Error("expected ok");
  });

  it("слово «вага» в назві без розпізнаної ваги — нерозпізнано", () => {
    expect(
      planVoiceSets(
        { weight: null, reps: 10, sets: null, exerciseName: "По з вагою" },
        [],
        false,
      ),
    ).toEqual({ ok: false });
  });

  it("не заповнює порожню розминку робочим підходом, а дописує", () => {
    const plan = planVoiceSets(
      { weight: 60, reps: 5, sets: null },
      [{ weightKg: 20, reps: 0, done: false, setType: "warmup" }],
      false,
    );
    if (!plan.ok) throw new Error("expected ok");
    expect(plan.appended).toBe(1);
    expect(plan.sets[0]?.reps).toBe(0);
  });

  it("ретро: плановий done:false рядок після голосу зарахований", () => {
    const plan = planVoiceSets(
      { weight: 60, reps: 5, sets: null },
      [{ weightKg: 0, reps: 0, done: false }],
      true,
    );
    if (!plan.ok) throw new Error("expected ok");
    expect(plan.sets[0]?.done).toBe(true);
  });
});
