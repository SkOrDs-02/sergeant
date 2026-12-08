import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";

vi.mock("./dualWriteBridge", () => ({
  finykChatWrite: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("./entityLookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./entityLookup")>()),
  finykTransactionExists: vi.fn((id: string) => id !== "ghost"),
  finykCategoryExists: vi.fn(() => true),
}));
vi.mock("../../../../modules/finyk/lib/monoMirrorReader", () => ({
  getVisibleFinykMonoMirrorState: vi.fn(() => ({
    transactions: [
      { id: "bank1", description: "Сільпо", amount: -34000, mcc: 5411 },
    ],
  })),
}));

import { finykChatWrite } from "./dualWriteBridge";
import { annotateTransaction, merchantRule } from "./annotate";
import type { ChatActionUndoableResult } from "../types";

const write = vi.mocked(finykChatWrite);

const annotate = (input: Record<string, unknown>) =>
  annotateTransaction({ name: "annotate_transaction", input } as never);
const rule = (input: Record<string, unknown>) =>
  merchantRule({ name: "merchant_rule", input } as never);

beforeEach(() => {
  vi.clearAllMocks();
  __setFinykSqliteStateCacheForTests({
    manualExpenses: [
      { id: "m1", date: "2026-12-01", amount: 80, description: "Кава" },
    ],
    txNotes: {},
    txTags: {},
    merchantRules: [],
  } as never);
});
afterEach(() => clearFinykSqliteCache());

describe("annotateTransaction", () => {
  it("нотатка до ручного запису лягає під manual_<id>", () => {
    annotate({ tx_id: "m1", note: "з Олею" });
    const [key, value] = write.mock.calls[0]!;
    expect(key).toBe("finyk_tx_notes");
    expect(value).toEqual({ manual_m1: "з Олею" });
  });

  it("нотатка до банківської операції лягає під її id", () => {
    annotate({ tx_id: "bank1", note: "x" });
    expect(write.mock.calls[0]![1]).toEqual({ bank1: "x" });
  });

  it("теги записуються, undo повертає попередні", () => {
    const out = annotate({
      tx_id: "bank1",
      tags: ["подарунок"],
    }) as ChatActionUndoableResult;
    expect(write.mock.calls[0]![0]).toBe("finyk_tx_tags");
    expect(out.result).toContain("подарунок");
    out.undo?.();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("порожня нотатка її прибирає", () => {
    annotate({ tx_id: "bank1", note: "  " });
    expect(write.mock.calls[0]![1]).toEqual({});
  });

  it("відмови без запису: порожній виклик, вигаданий id, забагато тегів", () => {
    expect(annotate({ tx_id: "bank1" })).toContain("Не вказано");
    expect(annotate({ tx_id: "ghost", note: "x" })).toContain("ghost");
    expect(
      annotate({
        tx_id: "bank1",
        tags: Array.from({ length: 50 }, (_, i) => `t${i}`),
      }),
    ).toContain("Забагато тегів");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("merchantRule", () => {
  it("створює правило за банківською операцією, undo відкочує", () => {
    const out = rule({
      tx_id: "bank1",
      category_id: "food",
    }) as ChatActionUndoableResult;
    expect(write.mock.calls[0]![0]).toBe("finyk_merchant_rules");
    expect(write.mock.calls[0]![1]).toHaveLength(1);
    expect(out.result).toContain("Правило збережено");
    out.undo?.();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("для ручного запису чесно відмовляє", () => {
    expect(rule({ tx_id: "m1", category_id: "food" })).toContain("не діє");
    expect(write).not.toHaveBeenCalled();
  });

  it("видаляє правило за rule_id", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [],
      merchantRules: [
        {
          id: "mr1",
          kind: "merchant",
          merchantKey: "silpo",
          categoryId: "food",
          label: "Сільпо",
          updatedAt: "",
        },
      ],
    } as never);
    const out = rule({
      rule_id: "mr1",
      remove: true,
    }) as ChatActionUndoableResult;
    expect(write.mock.calls[0]![1]).toEqual([]);
    expect(out.result).toContain("прибрано");
  });

  it("невідоме правило не вигадується", () => {
    expect(rule({ rule_id: "zzz", remove: true })).toContain(
      "Не знайшов правило",
    );
    expect(write).not.toHaveBeenCalled();
  });
});
