// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { CrossModuleLinkCardProps } from "./CrossModuleLinkCard";
import { linkDraft, oddDays } from "./linkDiscussion";

const day = (n: number, a: number, b: number) => ({
  key: `2026-03-${String(n).padStart(2, "0")}`,
  valueA: String(a),
  valueB: String(b),
  a,
  b,
});

const link: CrossModuleLinkCardProps = {
  poleA: {
    module: "fizruk",
    metric: "sleep",
    label: "Фізрук",
    value: "7",
    unit: "годин сну",
  },
  poleB: {
    module: "finyk",
    metric: "spending",
    label: "Фінік",
    value: "400",
    unit: "₴ за день",
  },
  observations: 20,
  strength: -0.8,
  phrase: "Коли сну було більше, витрачено менше",
  comparison: "У середньому 300 ₴, коли сну було більше, і 700 ₴ в решту днів",
  // Десять днів за напрямком і один проти: багато сну й багато витрат.
  days: [
    ...Array.from({ length: 10 }, (_, i) =>
      day(i + 1, 5 + i * 0.3, 1000 - i * 50),
    ),
    day(11, 9, 1200),
  ],
};

describe("oddDays", () => {
  it("називає день, що йде проти напрямку, і не бере сьогодні", () => {
    expect(oddDays(link.days!, -0.8, "2026-04-01").map((d) => d.key)[0]).toBe(
      "2026-03-11",
    );
    expect(oddDays(link.days!, -0.8, "2026-03-11")).toEqual([]);
  });
});

describe("linkDraft", () => {
  it("дає чату пораховані числа й дні з одиницями", () => {
    const draft = linkDraft(link, false);
    expect(draft).toContain("Порівняно 20 днів із 60.");
    expect(draft).toContain("і 700 ₴ в решту днів.");
    expect(draft).toMatch(/11 бер.* \(9.год сну, 1200.₴\)/);
  });

  it("зі схованими сумами віддає дні без чисел", () => {
    const draft = linkDraft(link, true);
    expect(draft).not.toMatch(/₴/);
    expect(draft).toContain("11 бер");
  });
});
