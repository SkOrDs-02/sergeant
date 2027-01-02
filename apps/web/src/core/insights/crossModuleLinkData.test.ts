// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { messages } from "@shared/i18n/uk";
import type {
  DailyMetric,
  DailySeries,
} from "../lib/chatActions/crossActions/dailySeries";
import { notablePairsFromSeries } from "./digestCorrelations";
import {
  pairSplit,
  pairwiseMeans,
  pairwiseDays,
  isCrossModule,
  linkFromPair,
  closestCrossModulePair,
  silentPoles,
  singleMetricPole,
} from "./crossModuleLinkData";
import { formatNumberUk } from "@sergeant/shared";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../modules/finyk/lib/sqliteReader";

function series(
  raw: Partial<Record<DailyMetric, (number | undefined)[]>>,
  n: number,
): DailySeries {
  const metrics = Object.keys(raw) as DailyMetric[];
  const days = Array.from(
    { length: n },
    (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`,
  );
  return { from: days[0]!, to: days[n - 1]!, days, raw, metrics };
}

describe("pairwiseMeans", () => {
  it("рахує середні лише по днях, де є ОБИДВІ метрики", () => {
    const out = pairwiseMeans(
      series(
        {
          // День 3 має тільки spending, день 4 — тільки workout_volume:
          // жоден із них не має входити в жодне з двох середніх.
          spending: [100, 200, 999, undefined, 300],
          workout_volume: [10, 20, undefined, 999, 30],
        },
        5,
      ),
      "spending",
      "workout_volume",
    );
    expect(out).toEqual({ meanA: 200, meanB: 20, n: 3 });
  });

  it("повертає null, коли спільних днів немає", () => {
    expect(
      pairwiseMeans(
        series({ spending: [1, undefined], kcal: [undefined, 2] }, 2),
        "spending",
        "kcal",
      ),
    ).toBeNull();
  });

  it("повертає null, коли метрики немає в рядах", () => {
    expect(
      pairwiseMeans(series({ spending: [1, 2] }, 2), "spending", "weight"),
    ).toBeNull();
  });
});

describe("pairwiseDays", () => {
  it("зберігає десяті кілограма, включно з нульовою десятою", () => {
    const data = series({ weight: [81.8, 82, 82.2], workouts: [0, 1, 2] }, 3);
    const days = pairwiseDays(data, "workouts", "weight");
    expect(days.map((d) => d.valueB)).toEqual(["82,2", "82,0", "81,8"]);
    expect(days.map((d) => d.valueA)).toEqual(["2", "1", "0"]);
  });
  it("віддає лише спільні дні, найновіші перші", () => {
    const out = pairwiseDays(
      series(
        {
          spending: [100, 200, 999, undefined, 300],
          workout_volume: [10, 20, undefined, 999, 30],
        },
        5,
      ),
      "spending",
      "workout_volume",
    );

    // Дні 3 і 4 мають лише одну метрику — у список не потрапляють, як і в
    // середні: обидва числа на картці описують ту саму множину днів.
    expect(out.map((d) => d.key)).toEqual([
      "2026-01-05",
      "2026-01-02",
      "2026-01-01",
    ]);
    expect(out[0]).toMatchObject({
      valueA: formatNumberUk(300),
      valueB: formatNumberUk(30),
    });
  });

  it("порожній список, коли спільних днів немає", () => {
    expect(
      pairwiseDays(
        series({ spending: [1, undefined], kcal: [undefined, 2] }, 2),
        "spending",
        "kcal",
      ),
    ).toEqual([]);
  });

  it("кількість днів збігається з `n`, який показує картка", () => {
    // Смуга доказів обіцяє «N спостережень» — розгорнутий список має
    // містити рівно стільки рядків, інакше перевірка спростовує підпис.
    const s = series(
      {
        spending: [100, 200, 300, undefined, 500],
        workout_volume: [10, 20, 30, 40, undefined],
      },
      5,
    );
    const means = pairwiseMeans(s, "spending", "workout_volume")!;
    expect(pairwiseDays(s, "spending", "workout_volume")).toHaveLength(means.n);
  });
});

describe("isCrossModule", () => {
  it("пара всередині одного модуля не є крос-модульною", () => {
    // Обидві метрики належать Фізруку — саме та пара з курованого набору,
    // яка легітимна для рядка дайджесту, але не для картки звʼязку.
    expect(isCrossModule("workout_volume", "wellbeing")).toBe(false);
    expect(isCrossModule("kcal", "protein")).toBe(false);
  });

  it("пара через межу модулів є крос-модульною", () => {
    expect(isCrossModule("workout_volume", "spending")).toBe(true);
    expect(isCrossModule("habit_rate", "kcal")).toBe(true);
  });

  it("самопочуття належить Фізруку, а не Рутині", () => {
    // Регресія: `wellbeing` пишеться в щоденник Фізрука
    // (`fizrukActions/wellbeing.ts`), звідки береться й вага. Коли воно
    // помилково рахувалось за Рутину, фільтр перевертався на двох парах:
    // `habit_rate × wellbeing` дарма відкидалась, `workout_volume ×
    // wellbeing` дарма проходила.
    expect(isCrossModule("habit_rate", "wellbeing")).toBe(true);
    expect(isCrossModule("weight", "wellbeing")).toBe(false);
  });
});

describe("linkFromPair", () => {
  it("будує два полюси з модулями, числами й одиницями", () => {
    // Вікно навмисно ≥ MIN_N (10): нижче порога пара мовчить, і тест
    // перевіряв би порожнечу. Патерн подвоєно, тож середні й r ті самі.
    const s = series(
      {
        spending: [100, 200, 300, 400, 500, 100, 200, 300, 400, 500],
        workout_volume: [10, 20, 30, 40, 50, 10, 20, 30, 40, 50],
      },
      10,
    );
    const pair = notablePairsFromSeries(s)[0]!;
    const link = linkFromPair(s, pair)!;

    expect(link.poleA.module).toBe("fizruk");
    expect(link.poleA.label).toBe(messages.crossModuleLink.moduleLabel.fizruk);
    expect(link.poleA.unit).toBe(
      messages.crossModuleLink.metricUnit.workout_volume,
    );
    expect(link.poleB.module).toBe("finyk");
    expect(link.poleB.value).toBe(formatNumberUk(300));
    expect(link.observations).toBe(10);
    expect(link.strength).toBeCloseTo(1, 5);
  });

  it("протилежні за знаком кореляції дають РІЗНІ формулювання", () => {
    // Зауваження власника 2026-08-05: без фрази картка при r=+0.74 і
    // r=−0.74 виглядала однаково (полюси, місток, ступінь — усе те саме),
    // тож два користувачі робили з неї протилежні висновки. Цей тест
    // фіксує, що напрямок таки доходить до UI.
    const rising = series(
      {
        spending: [1, 2, 3, 4, 5, 1, 2, 3, 4, 5],
        workout_volume: [10, 20, 30, 40, 50, 10, 20, 30, 40, 50],
      },
      10,
    );
    const falling = series(
      {
        spending: [1, 2, 3, 4, 5, 1, 2, 3, 4, 5],
        workout_volume: [50, 40, 30, 20, 10, 50, 40, 30, 20, 10],
      },
      10,
    );

    const up = linkFromPair(rising, notablePairsFromSeries(rising)[0]!)!;
    const down = linkFromPair(falling, notablePairsFromSeries(falling)[0]!)!;

    expect(up.phrase).toBeTruthy();
    expect(down.phrase).toBeTruthy();
    expect(up.phrase).not.toBe(down.phrase);
    expect(up.strength).toBeGreaterThan(0);
    expect(down.strength).toBeLessThan(0);
    // Велика літера: на картці це самостійне речення, не хвіст рядка.
    expect(up.phrase![0]).toBe(up.phrase![0]!.toUpperCase());
  });

  it("відкидає пару всередині одного модуля, навіть якщо вона помітна", () => {
    // Обидві в Фізруку: обʼєм тренування й самопочуття з того самого
    // щоденника.
    const s = series(
      {
        workout_volume: [
          1000, 2000, 3000, 4000, 5000, 1000, 2000, 3000, 4000, 5000,
        ],
        wellbeing: [1, 2, 3, 4, 5, 1, 2, 3, 4, 5],
      },
      10,
    );
    const pair = notablePairsFromSeries(s)[0];
    // Статистика її бачить — форма картки її не бере.
    expect(pair).toBeDefined();
    expect(linkFromPair(s, pair!)).toBeNull();
  });

  it("дрібні лічильники лишають десяткову, великі округляються", () => {
    // `kcal × wellbeing` — курована пара, крос-модульна (Їжа × Фізрук).
    // Самопочуття це бал 1–5, тобто дрібне число поруч із калоріями.
    const s = series(
      {
        kcal: [1800, 2000, 2200, 2100, 2300, 1800, 2000, 2200, 2100, 2300],
        wellbeing: [3, 4, 5, 4, 5, 3, 4, 5, 4, 5],
      },
      10,
    );
    const pair = notablePairsFromSeries(s)[0];
    expect(pair).toBeDefined();
    const link = linkFromPair(s, pair!)!;
    const values = [link.poleA.value, link.poleB.value];
    // 42/10 = 4.2 — ціле «4» стерло б різницю між «стабільно добре» і «так собі».
    expect(values).toContain(formatNumberUk(4.2));
    expect(values).toContain(formatNumberUk(2080));
  });
});

describe("closestCrossModulePair", () => {
  it("обирає крос-модульну пару з найбільшою кількістю спільних днів", () => {
    const s = series(
      {
        // workout_volume × wellbeing має найбільше спільних днів (5), але
        // обидві в Фізруку — має перемогти наступна за розміром КРОС-пара.
        workout_volume: [1, 2, 3, 4, 5],
        wellbeing: [1, 2, 3, 4, 5],
        habit_rate: [1, 2, 3, 4, undefined],
        kcal: [10, 20, 30, 40, undefined],
      },
      5,
    );
    const best = closestCrossModulePair(s)!;
    expect(isCrossModule(best.a, best.b)).toBe(true);
    expect(best).toMatchObject({ a: "habit_rate", b: "kcal", n: 4 });
  });

  it("на порожніх даних віддає пару з n=0, а не null", () => {
    const best = closestCrossModulePair(series({}, 0));
    expect(best).not.toBeNull();
    expect(best!.n).toBe(0);
    expect(isCrossModule(best!.a, best!.b)).toBe(true);
  });
});

describe("pairSplit", () => {
  it("ділить дні за медіаною і порівнює звичайні дні тієї самої метрики", () => {
    const s = series(
      {
        workout_volume: [0, 0, 0, 0, 100, 200, 300],
        kcal: [1000, 1100, 900, 1000, 2000, 2100, 1900],
      },
      7,
    );
    expect(pairSplit(s, "workout_volume", "kcal", 0.9)).toEqual({
      high: 2000,
      low: 1000,
      typical: true,
    });
  });

  it("усі звички виконано в більшості днів: порівнює ці дні з рештою", () => {
    const s = series(
      {
        habit_rate: [100, 100, 100, 100, 50, 0, 50],
        spending: [100, 100, 100, 100, 300, 300, 300],
      },
      7,
    );
    expect(pairSplit(s, "habit_rate", "spending", -0.9)).toEqual({
      high: 100,
      low: 300,
      typical: true,
    });
  });

  it("одна оренда не зсуває число, а нульові дні лишають середнє", () => {
    const rent = series(
      {
        sleep: [6, 6, 6, 6, 8, 8, 8],
        spending: [700, 800, 900, 14000, 200, 300, 400],
      },
      7,
    );
    expect(pairSplit(rent, "sleep", "spending", -0.8)).toEqual({
      high: 300,
      low: 850,
      typical: true,
    });
    const zeros = series(
      {
        habit_rate: [0, 0, 0, 0, 100, 100, 100],
        spending: [0, 0, 0, 0, 0, 0, 900],
      },
      7,
    );
    expect(pairSplit(zeros, "habit_rate", "spending", 0.5)).toEqual({
      high: 300,
      low: 0,
      typical: false,
    });
  });

  it("мовчить, коли група менша за три дні або різниця проти знака r", () => {
    const s = series(
      { water: [1, 1, 1, 1, 2, 2], kcal: [1, 1, 1, 1, 9, 9] },
      6,
    );
    expect(pairSplit(s, "water", "kcal", 0.9)).toBeNull();
    const t = series(
      { water: [1, 1, 1, 2, 2, 2], kcal: [1, 1, 1, 9, 9, 9] },
      6,
    );
    expect(pairSplit(t, "water", "kcal", -0.4)).toBeNull();
  });
});

describe("silentPoles", () => {
  it("дає модулі й одиниці без вигаданого числа", () => {
    const { poleA, poleB } = silentPoles("workout_volume", "spending");
    expect(poleA.module).toBe("fizruk");
    expect(poleB.module).toBe("finyk");
    // NaN не має протікати в UI як «NaN».
    expect(poleA.value).toBe("—");
    expect(poleB.value).toBe("—");
  });
});

describe("«Приховати суми» у звʼязках", () => {
  it("ховає гроші на полюсі й у днях, решту метрик лишає", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    const days = pairwiseDays(
      series({ spending: [460, 991], kcal: [1680, 1790] }, 2),
      "spending",
      "kcal",
    );
    expect(days.map((d) => d.valueA)).toEqual(["••••", "••••"]);
    expect(days[0]?.valueB).not.toContain("•");
    expect(singleMetricPole("spending", 583).value).toBe("••••");
    clearFinykSqliteCache();
  });
});
