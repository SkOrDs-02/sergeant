/**
 * Юніт-тести push Фініка (Ф-4 (б)): гейт, тексти, час проходу, тригер синку.
 * Поведінку з базою (дедуп, стеля, перегони) тримає
 * `finykPush.integration.test.ts`.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../push/send.js", () => ({
  sendToUserQuietly: vi.fn(),
}));

import { userClockFromRow } from "../../../lib/reminders/userClock.js";
import { finykLimitPushNeeded } from "../../sync/finyk/limitPushTrigger.js";
import { loadAmountsHidden } from "./amountVisibility.js";
import type { FinykPushDb } from "./db.js";
import { finykLimitGateOutcome, type FinykPushGate } from "./gate.js";
import { finykDueAtHm, finykQuietEndHm, isDueThisMinute } from "./sweep.js";
import {
  FINYK_PLANNING_URL,
  buildFinykDuePush,
  buildFinykLimitPush,
} from "./texts.js";

// 2026-11-19 12:00 за Києвом (UTC+2).
const NOON_KYIV = new Date("2026-11-19T10:00:00.000Z");
// 2026-11-19 23:30 за Києвом: у дефолтних тихих годинах 22:00-08:00.
const NIGHT_KYIV = new Date("2026-11-19T21:30:00.000Z");

const LIMIT = {
  id: "b1",
  type: "limit" as const,
  categoryId: "food",
  limit: 1000,
  period: "month" as const,
};

function gate(over: Partial<FinykPushGate> = {}): FinykPushGate {
  return {
    enabled: true,
    hasTarget: true,
    clock: userClockFromRow(undefined, NOON_KYIV, null),
    budgets: [LIMIT],
    ...over,
  };
}

describe("finykLimitGateOutcome", () => {
  it("ok, коли тумблер увімкнений, є куди слати й місячний ліміт", () => {
    expect(finykLimitGateOutcome(gate())).toBe("ok");
  });

  it("тумблер вимкнено: disabled раніше за все інше", () => {
    expect(
      finykLimitGateOutcome(gate({ enabled: false, hasTarget: false })),
    ).toBe("disabled");
  });

  it("немає підписки чи пристрою: no_target", () => {
    expect(finykLimitGateOutcome(gate({ hasTarget: false }))).toBe("no_target");
  });

  it("разовий ліміт push не отримує: no_limits", () => {
    expect(
      finykLimitGateOutcome(
        gate({ budgets: [{ ...LIMIT, period: "one_time" }] }),
      ),
    ).toBe("no_limits");
    expect(finykLimitGateOutcome(gate({ budgets: [] }))).toBe("no_limits");
  });

  it("тиха година відкладає, а не скасовує", () => {
    expect(
      finykLimitGateOutcome(
        gate({ clock: userClockFromRow(undefined, NIGHT_KYIV, null) }),
      ),
    ).toBe("quiet_deferred");
  });

  it("вимкнені тихі години вночі не гейтять", () => {
    const clock = userClockFromRow(
      { user_id: "u", quiet_hours_enabled: false },
      NIGHT_KYIV,
      null,
    );
    expect(finykLimitGateOutcome(gate({ clock }))).toBe("ok");
  });
});

describe("тексти push", () => {
  it("80 %: «майже вичерпано», суми й відсоток, Планування", () => {
    const p = buildFinykLimitPush(
      {
        budgetId: "b1",
        label: "Продукти",
        threshold: 80,
        spentMinor: 85_000,
        limitMinor: 100_000,
        pctRaw: 85,
        periodKey: "2026-11",
      },
      false,
    );
    expect(p.title).toBe("Ліміт «Продукти» майже вичерпано");
    expect(p.body).toBe("850 ₴ з 1 000 ₴, 85% використано");
    expect(p.url).toBe(`${FINYK_PLANNING_URL}?limit=b1&period=2026-11`);
    expect(p.tag).toBe("finyk-limit-b1-2026-11");
  });

  it.each([
    [99_999, "майже вичерпано", "999,99 ₴ з 1\u00a0000 ₴, 99% використано"],
    [100_000, "вичерпано", "1\u00a0000 ₴ з 1\u00a0000 ₴, 100% використано"],
    [100_001, "перевищено", "Перевищення на 0,01 ₴, понад 100% використано"],
  ] as const)("копійки на межі, витрачено %d", (spentMinor, state, body) => {
    const input = {
      budgetId: "b&1",
      label: "Продукти",
      threshold: spentMinor < 100_000 ? (80 as const) : (100 as const),
      spentMinor,
      limitMinor: 100_000,
      pctRaw: spentMinor / 1000,
      periodKey: "2026-W45",
    };
    expect(buildFinykLimitPush(input, false)).toMatchObject({
      title: `Ліміт «Продукти» ${state}`,
      body,
      url: "/finyk/budgets?limit=b%261&period=2026-W45",
    });
    expect(buildFinykLimitPush(input, true).body).not.toContain("₴");
  });

  it("понад 100 %: «перевищено», той самий тег, що й 80 %", () => {
    const p = buildFinykLimitPush(
      {
        budgetId: "b1",
        label: "Продукти",
        threshold: 100,
        spentMinor: 105_000,
        limitMinor: 100_000,
        pctRaw: 105,
        periodKey: "2026-11",
      },
      false,
    );
    expect(p.title).toBe("Ліміт «Продукти» перевищено");
    expect(p.tag).toBe("finyk-limit-b1-2026-11");
  });

  it("один платіж: назва в заголовку, невідома сума чесно", () => {
    const one = buildFinykDuePush(
      [
        {
          flowId: "sub-1",
          kind: "subscription",
          name: "Netflix",
          amountMinor: 29_900,
          currency: "₴",
          dueDayKey: "2026-11-20",
        },
      ],
      "2026-11-20",
      false,
    );
    expect(one.title).toBe("Завтра спишеться «Netflix»");
    expect(one.body).toBe("Сума 299 ₴");
    expect(one.url).toBe(FINYK_PLANNING_URL);

    const unknown = buildFinykDuePush(
      [
        {
          flowId: "debt-1",
          kind: "debt",
          name: null,
          amountMinor: null,
          currency: "₴",
          dueDayKey: "2026-11-20",
        },
      ],
      "2026-11-20",
      false,
    );
    expect(unknown.title).toBe("Завтра спишеться «Борг»");
    expect(unknown.body).toBe("Сума поки невідома");
  });

  it("невідома валюта списання: суму не показуємо і не підставляємо ₴", () => {
    const charge = {
      flowId: "sub-9",
      kind: "subscription" as const,
      name: "Netflix",
      amountMinor: 999,
      currency: "",
      dueDayKey: "2026-11-20",
    };
    const one = buildFinykDuePush([charge], "2026-11-20", false);
    expect(one.title).toBe("Завтра спишеться «Netflix»");
    expect(one.body).toBe("Сума поки невідома");
    expect(one.body).not.toContain("₴");
    const many = buildFinykDuePush(
      [charge, { ...charge, flowId: "sub-8", name: "Spotify", currency: "₴" }],
      "2026-11-20",
      false,
    );
    expect(many.body).toBe("«Netflix», «Spotify» 10 ₴");
  });

  it("кілька платежів: кількість із плюралем, перші три й «ще N»", () => {
    const charges = ["A", "B", "C", "D"].map((name, i) => ({
      flowId: `sub-${i}`,
      kind: "subscription" as const,
      name,
      amountMinor: 10_000,
      currency: "₴",
      dueDayKey: "2026-11-20",
    }));
    const p = buildFinykDuePush(charges, "2026-11-20", false);
    expect(p.title).toBe("Завтра спишеться 4 платежі");
    expect(p.body).toBe("«A» 100 ₴, «B» 100 ₴, «C» 100 ₴, ще 1");
    expect(buildFinykDuePush(charges.slice(0, 2), "x", false).title).toBe(
      "Завтра спишеться 2 платежі",
    );
  });

  it("суми приховано: лишаються назви й відсоток, жодної суми", () => {
    const limit = buildFinykLimitPush(
      {
        budgetId: "b1",
        label: "Продукти",
        threshold: 80,
        spentMinor: 85_000,
        limitMinor: 100_000,
        pctRaw: 85,
        periodKey: "2026-11",
      },
      true,
    );
    expect(limit.title).toBe("Ліміт «Продукти» майже вичерпано");
    expect(limit.body).toBe("85% використано");

    const charge = {
      flowId: "sub-1",
      kind: "subscription" as const,
      name: "Netflix",
      amountMinor: 29_900,
      currency: "₴",
      dueDayKey: "2026-11-20",
    };
    const one = buildFinykDuePush([charge], "2026-11-20", true);
    expect(one.title).toBe("Завтра спишеться «Netflix»");
    expect(one.body).toBe("Суму приховано");
    const many = buildFinykDuePush(
      [charge, { ...charge, flowId: "sub-2", name: "Spotify" }],
      "2026-11-20",
      true,
    );
    expect(many.body).toBe("«Netflix», «Spotify»");
  });
});

describe("loadAmountsHidden", () => {
  const dbWith = (query: FinykPushDb["query"]): FinykPushDb => ({ query });

  it("рядка немає або суми видно: не ховаємо; вимкнено: ховаємо", async () => {
    const rows = (r: unknown[]) =>
      dbWith(
        vi.fn().mockResolvedValue({ rows: r, rowCount: r.length }) as never,
      );
    expect(await loadAmountsHidden(rows([]), "u")).toBe(false);
    expect(await loadAmountsHidden(rows([{ show_balance: true }]), "u")).toBe(
      false,
    );
    expect(await loadAmountsHidden(rows([{ show_balance: false }]), "u")).toBe(
      true,
    );
  });

  it("збій читання: ховаємо", async () => {
    const db = dbWith(vi.fn().mockRejectedValue(new Error("down")) as never);
    expect(await loadAmountsHidden(db, "u")).toBe(true);
  });
});

describe("час проходу", () => {
  it("«завтра спишеться» о 09:00, у тихих годинах на їх кінці", () => {
    expect(finykDueAtHm({ quiet: null })).toBe("09:00");
    expect(finykDueAtHm({ quiet: { startMin: 1320, endMin: 480 } })).toBe(
      "09:00",
    );
    expect(finykDueAtHm({ quiet: { startMin: 1320, endMin: 600 } })).toBe(
      "10:00",
    );
  });

  it("досилання порогів лише за увімкнених тихих годин", () => {
    expect(finykQuietEndHm({ quiet: null })).toBeNull();
    expect(finykQuietEndHm({ quiet: { startMin: 1320, endMin: 480 } })).toBe(
      "08:00",
    );
  });

  it("хвилина збігається або наздоганяється, але не повторюється", () => {
    expect(isDueThisMinute("09:00", { hm: "09:00", fromHm: "08:59" })).toBe(
      true,
    );
    expect(isDueThisMinute("09:00", { hm: "09:03", fromHm: "08:58" })).toBe(
      true,
    );
    expect(isDueThisMinute("09:00", { hm: "09:01", fromHm: "09:00" })).toBe(
      false,
    );
  });
});

describe("finykLimitPushNeeded", () => {
  it("ручні записи, категорії й спліти перераховують; видалення запису ні", () => {
    expect(
      finykLimitPushNeeded([{ table: "finyk_manual_expenses", op: "upsert" }]),
    ).toBe(true);
    expect(
      finykLimitPushNeeded([{ table: "finyk_tx_categories", op: "delete" }]),
    ).toBe(true);
    expect(
      finykLimitPushNeeded([{ table: "finyk_manual_expenses", op: "delete" }]),
    ).toBe(false);
    expect(
      finykLimitPushNeeded([{ table: "routine_habits", op: "upsert" }]),
    ).toBe(false);
  });
});
