// @vitest-environment jsdom
/** Status: Active. */
import { afterEach, describe, expect, it } from "vitest";
import { safeRemoveLS } from "@shared/lib/storage/storage";

import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";
import {
  readReceiptLinks,
  RECEIPT_LINKS_KEY,
  writeReceiptLink,
} from "../../../../modules/finyk/lib/receiptLinks";
import {
  markReceiptPantryApplied,
  RECEIPT_PANTRY_APPLIED_KEY,
} from "../../../../modules/nutrition/lib/receiptPantry";
import { listFinykItems } from "./items";

function listReceipts() {
  return listFinykItems({
    name: "list_finyk_items",
    input: { kind: "receipts" },
  });
}

afterEach(() => {
  safeRemoveLS(RECEIPT_LINKS_KEY);
  safeRemoveLS(RECEIPT_PANTRY_APPLIED_KEY);
  clearFinykSqliteCache();
});

describe("чеки в list_finyk_items", () => {
  it("читає порожній локальний список, поки кеш SQLite ще холодний", () => {
    clearFinykSqliteCache();
    expect(listReceipts()).toBe(
      "Чеків, зісканованих на цьому пристрої, немає.",
    );
  });

  it("показує чек з операцією, позначку комори й окремий чек без доступного підпису", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "manual-receipt",
          description: "Книгарня",
          date: "2026-04-09",
          amount: 123.45,
          category: "shopping",
        },
      ],
    });
    writeReceiptLink("manual-receipt", 41);
    writeReceiptLink("unavailable-transaction", 63);
    markReceiptPantryApplied(41);
    const links = readReceiptLinks();

    const result = listReceipts();
    expect(result).toContain(
      "Чеки: чек id:63; чек id:41 «Книгарня» на 123,45 грн · уже в коморі.",
    );
    expect(result).toContain("apply_receipt_to_pantry");
    expect(readReceiptLinks()).toEqual(links);
  });

  it("залишає 30 найновіших чеків незалежно від порядку запису", () => {
    for (let id = 31; id > 0; id--) writeReceiptLink(`tx-${id}`, id);

    const result = listReceipts();
    if (typeof result !== "string") throw new Error("expected a receipt list");
    expect(result.match(/чек id:(\d+)/g)).toEqual(
      Array.from({ length: 30 }, (_, index) => `чек id:${31 - index}`),
    );
    expect(result).toContain("(показано 30 з 31)");
  });
});
