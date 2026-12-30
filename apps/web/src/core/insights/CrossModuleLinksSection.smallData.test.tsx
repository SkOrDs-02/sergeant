/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import CrossModuleLinksSection from "./CrossModuleLinksSection";
import { buildCrossModuleSeries } from "./digestCorrelations";

vi.mock("./digestCorrelations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./digestCorrelations")>()),
  buildCrossModuleSeries: vi.fn(),
}));

type Series = ReturnType<typeof buildCrossModuleSeries>;

function renderWith(raw: Record<string, (number | undefined)[]>) {
  const days = ["04", "05", "06", "07", "08"].map((d) => `2027-01-${d}`);
  vi.mocked(buildCrossModuleSeries).mockReturnValue({
    from: days[0],
    to: days[4],
    days,
    raw,
    metrics: Object.keys(raw),
  } as unknown as Series);
  render(<CrossModuleLinksSection />);
}

afterEach(cleanup);

it("витрати: дні без операцій не названо днями із записом", () => {
  renderWith({ spending: [731, 0, 0, 0, 169] });
  expect(
    screen.getByText(/у середньому 180 ₴ на день за 5 днів/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/із записом/)).toBeNull();
});

it("їжа: рахуються лише дні із записом, підпис лишається", () => {
  renderWith({ kcal: [2000, undefined, undefined, undefined, 1800] });
  expect(screen.getByText(/2 дні із записом/)).toBeInTheDocument();
});
