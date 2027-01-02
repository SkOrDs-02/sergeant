import { beforeEach, describe, expect, it, vi } from "vitest";

const { state } = vi.hoisted(() => ({
  state: {
    manualExpenses: [] as Array<Record<string, unknown>>,
    hiddenTransactions: [] as string[],
    txCategories: {},
    customCategories: [],
  },
}));
vi.mock("../../../modules/finyk/lib/sqliteReader", async (orig) => ({
  ...(await orig<object>()),
  getCachedFinykSqliteState: () => state,
}));

import { duplicateDeleteAnswers } from "./duplicateDeleteGuard";
import { collectTurnRefs } from "./turnRefs";

const coffee = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  date: "2026-07-30T08:00:00Z",
  description: "кава",
  amount: 85,
  type: "expense",
  ...over,
});
const del = (tx_id: string, id = `tc_${tx_id}`) => ({
  id,
  name: "delete_transaction",
  input: { tx_id },
});

const sergeant = (m: { text: string; toolRefs?: string | undefined }) => ({
  role: "assistant",
  ...m,
});

beforeEach(() => {
  state.manualExpenses = [
    coffee("uuid-a"),
    coffee("uuid-b", { description: "Кава ", date: "2026-07-30T12:00:00Z" }),
    coffee("uuid-c", { amount: 90 }),
  ];
  state.hiddenTransactions = [];
});

describe("duplicateDeleteAnswers", () => {
  it("один з однакових записів: замість видалення питання з id обох", () => {
    const answer = duplicateDeleteAnswers([del("id:uuid-a", "tc")], []);
    expect(answer.get("tc")).toContain("однакових записів 2, «кава» на 85 грн");
    expect(answer.get("tc")).toContain("(id:uuid-a) (id:uuid-b)");
    expect(answer.get("tc")).not.toContain("uuid-c");
  });

  it("єдиний запис, усі однакові разом і невідомий id проходять", () => {
    const pass = (...ids: string[]) =>
      duplicateDeleteAnswers(
        ids.map((id) => del(id)),
        [],
      ).size;
    expect(pass("uuid-c")).toBe(0);
    expect(pass("uuid-a", "uuid-b")).toBe(0);
    expect(pass("nope")).toBe(0);
  });

  it("інший день або прихований двійник не робить запис неоднозначним", () => {
    state.manualExpenses[1] = coffee("uuid-b", {
      date: "2026-07-29T08:00:00Z",
    });
    expect(duplicateDeleteAnswers([del("uuid-a")], []).size).toBe(0);
    state.manualExpenses[1] = coffee("uuid-b");
    state.hiddenTransactions = ["manual_uuid-b"];
    expect(duplicateDeleteAnswers([del("uuid-a")], []).size).toBe(0);
  });

  it("після питання вдруге не питає", () => {
    const calls = [del("uuid-a")];
    const result = duplicateDeleteAnswers(calls, []).get("tc_uuid-a")!;
    // Відповідь мусить дожити до наступного ходу: звідти модель бере id.
    const toolRefs = collectTurnRefs(calls, [{ result, ok: true }]);
    expect(toolRefs).toContain("uuid-b");
    expect(
      duplicateDeleteAnswers(calls, [sergeant({ text: "", toolRefs })]).size,
    ).toBe(0);
    expect(
      duplicateDeleteAnswers(calls, [
        sergeant({ text: "Видалити один чи обидва?" }),
      ]).size,
    ).toBe(0);
  });

  it("стороннє питання в попередній репліці вибору не дозволяє", () => {
    const previous = [sergeant({ text: "Записав. Додати ще щось?" })];
    expect(duplicateDeleteAnswers([del("uuid-a")], previous).size).toBe(1);
  });

  it("щойно записану витрату видаляє, а зі списку двох питає", () => {
    const calls = [del("uuid-a")];
    const ask = (toolRefs: string) =>
      duplicateDeleteAnswers(calls, [sergeant({ text: "Готово.", toolRefs })])
        .size;
    expect(ask("- create_transaction: записано (id:uuid-a)")).toBe(0);
    expect(ask("- find_transaction: uuid-a: …; uuid-b: …")).toBe(1);
  });
});
