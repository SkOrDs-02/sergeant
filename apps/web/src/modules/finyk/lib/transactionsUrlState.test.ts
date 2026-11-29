import { describe, expect, it } from "vitest";
import {
  applyTransactionsUrl,
  parseTransactionsUrl,
  transactionsHistoryMode,
} from "./transactionsUrlState";

const NOW = { year: 2026, month: 10 }; // листопад 2026 (0-based)
const q = (s: string) => new URLSearchParams(s);

describe("parseTransactionsUrl", () => {
  it("відкидає майбутній місяць `m`", () => {
    expect(parseTransactionsUrl(q("m=2026-12"), NOW).month).toEqual(NOW);
    expect(parseTransactionsUrl(q("m=2026-03"), NOW).month).toEqual({
      year: 2026,
      month: 2,
    });
  });

  it("`f`: вбудовані вкладки й відомі категорії, невідоме ігнорується", () => {
    const known = (id: string) => id === "food" || id === "custom_1";
    for (const f of ["expense", "income", "credit", "food", "custom_1"]) {
      expect(parseTransactionsUrl(q(`f=${f}`), NOW, known).filter).toBe(f);
    }
    expect(parseTransactionsUrl(q("f=zzz"), NOW, known).filter).toBe("all");
    // Без визначника категорій категорія з URL не приймається.
    expect(parseTransactionsUrl(q("f=food"), NOW).filter).toBe("all");
  });

  it("діапазон дрил-дауну `from`/`to` читається, майбутній початок відкидається", () => {
    expect(
      parseTransactionsUrl(q("from=2026-01-01&to=2026-12-31"), NOW).range,
    ).toEqual({ fromKey: "2026-01-01", toKey: "2026-12-31" });
    expect(
      parseTransactionsUrl(q("from=2026-12-01&to=2026-12-31"), NOW).range,
    ).toBeNull();
    expect(
      parseTransactionsUrl(q("from=2026-05-10&to=2026-05-01"), NOW).range,
    ).toBeNull();
    expect(
      parseTransactionsUrl(q("from=2026-02-30&to=2026-03-01"), NOW).range,
    ).toBeNull();
    expect(parseTransactionsUrl(q("from=2026-01-01"), NOW).range).toBeNull();
  });
});

describe("applyTransactionsUrl", () => {
  it("пише діапазон і не чіпає чужі параметри", () => {
    const state = parseTransactionsUrl(q("from=2026-01-01&to=2026-12-31"), NOW);
    const params = q("date=today&tx=1");
    applyTransactionsUrl(params, state, NOW);
    expect(params.get("from")).toBe("2026-01-01");
    expect(params.get("to")).toBe("2026-12-31");
    expect(params.get("date")).toBe("today");
    expect(params.has("m")).toBe(false);
  });

  it("прибирає діапазон, коли його знято", () => {
    const params = q("from=2026-01-01&to=2026-12-31&f=expense");
    applyTransactionsUrl(
      params,
      parseTransactionsUrl(q("f=expense"), NOW),
      NOW,
    );
    expect(params.has("from")).toBe(false);
    expect(params.has("to")).toBe(false);
  });

  it("зміна діапазону - крок історії", () => {
    const a = parseTransactionsUrl(q(""), NOW);
    const b = parseTransactionsUrl(q("from=2026-01-01&to=2026-12-31"), NOW);
    expect(transactionsHistoryMode(a, b)).toBe("push");
  });

  it("`scope=all` читається й пишеться; за замовчуванням в адресу не йде", () => {
    expect(parseTransactionsUrl(q(""), NOW).scope).toBe("month");
    expect(parseTransactionsUrl(q("scope=all"), NOW).scope).toBe("all");
    expect(parseTransactionsUrl(q("scope=zzz"), NOW).scope).toBe("month");
    const params = q("q=silpo");
    applyTransactionsUrl(
      params,
      parseTransactionsUrl(q("q=silpo&scope=all"), NOW),
      NOW,
    );
    expect(params.get("scope")).toBe("all");
    applyTransactionsUrl(params, parseTransactionsUrl(q("q=silpo"), NOW), NOW);
    expect(params.has("scope")).toBe(false);
  });

  it("зміна режиму пошуку - крок історії", () => {
    const a = parseTransactionsUrl(q("q=silpo"), NOW);
    const b = parseTransactionsUrl(q("q=silpo&scope=all"), NOW);
    expect(transactionsHistoryMode(a, b)).toBe("push");
  });
});
