import { describe, expect, it } from "vitest";
import { chatExpenseDayKey, chatExpenseInstant } from "./chatExpenseInstant";
import { isExpenseDayPlaceholder } from "../../../../modules/finyk/components/manualExpenseForm";

// 09:15 UTC 30 листопада = 11:15 за Києвом; київське «сьогодні» — 2026-11-30.
const NOW = new Date("2026-11-30T09:15:42.000Z");

describe("chatExpenseInstant (prod-2026-11-30: витрата з чату о «00:00»)", () => {
  it("без дати — реальна мить запису", () => {
    expect(chatExpenseInstant(undefined, NOW)).toBe(NOW.toISOString());
  });

  it("сьогоднішній день без часу — реальна мить запису, не київська північ", () => {
    const iso = chatExpenseInstant("2026-11-30", NOW);
    expect(iso).toBe(NOW.toISOString());
    expect(isExpenseDayPlaceholder(Date.parse(iso))).toBe(false);
  });

  it("інший день без часу — плейсхолдер «лише день», як у формі, без вигаданого часу", () => {
    const iso = chatExpenseInstant("2026-11-28", NOW);
    expect(iso.slice(0, 10)).toBe("2026-11-28");
    expect(isExpenseDayPlaceholder(Date.parse(iso))).toBe(true);
  });

  it("названий моделлю час поважається (годинник пристрою)", () => {
    const iso = chatExpenseInstant("2026-11-28T08:30", NOW);
    expect(iso).toBe(new Date(2026, 10, 28, 8, 30).toISOString());
    const d = new Date(iso);
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([28, 8, 30]);
  });

  it("неможливий час не переносить день, а дає день без часу", () => {
    const iso = chatExpenseInstant("2026-11-28T25:10", NOW);
    expect(isExpenseDayPlaceholder(Date.parse(iso))).toBe(true);
    expect(iso.slice(0, 10)).toBe("2026-11-28");
  });

  it("незрозумілий формат — мить запису", () => {
    expect(chatExpenseInstant("вчора", NOW)).toBe(NOW.toISOString());
  });
});

describe("chatExpenseDayKey", () => {
  it("бере день із голого дня і з дня з часом", () => {
    expect(chatExpenseDayKey("2026-11-28")).toBe("2026-11-28");
    expect(chatExpenseDayKey("2026-11-28T08:30")).toBe("2026-11-28");
    expect(chatExpenseDayKey("2026-11-28 08:30:00")).toBe("2026-11-28");
  });

  it("інші форми — undefined", () => {
    expect(chatExpenseDayKey("28.11.2026")).toBeUndefined();
    expect(chatExpenseDayKey(undefined)).toBeUndefined();
  });
});
