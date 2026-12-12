// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../lib/sqliteReader";
import { AssetLinkSuggestions } from "./AssetLinkSuggestions";
import type { AssetLinkSuggestion } from "./useAssetLinks";
import { __resetBalanceFirstPaintMirrorForTests } from "../../lib/balanceVisibility";

const suggestion = {
  tx: {
    id: "b1",
    amount: -10_292_533,
    description: "Купівля облігацій",
    time: Math.floor(new Date("2026-11-12T12:00:00").getTime() / 1000),
  } as unknown as Transaction,
  type: "contribution",
  assets: [],
  kind: "ovdp",
} as AssetLinkSuggestion;

const renderIt = () =>
  render(
    <AssetLinkSuggestions
      suggestions={[suggestion]}
      accept={vi.fn()}
      reject={vi.fn()}
      createFrom={vi.fn()}
    />,
  );

afterEach(() => {
  clearFinykSqliteCache();
  __resetBalanceFirstPaintMirrorForTests();
});

describe("AssetLinkSuggestions: «Приховати суми»", () => {
  it("відкритий режим: сума операції видна", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    const { container } = renderIt();
    expect(container.textContent).toContain("102");
  });

  it("прихований режим: сума замінена маскою", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    const { container } = renderIt();
    expect(container.textContent).toContain("Купівля облігацій · ••••");
    expect(container.textContent).not.toContain("102");
  });
});
