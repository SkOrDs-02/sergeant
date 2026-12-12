import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukTemplates: vi.fn(() => []),
  readFizrukInjuries: vi.fn(() => []),
  readFizrukWorkouts: vi.fn(() => []),
}));

import { readFizrukInjuries, readFizrukTemplates } from "./shared";
import { listFizrukItems } from "./listItems";

const run = (kind: string) =>
  listFizrukItems({ name: "list_fizruk_items", input: { kind } } as never);

beforeEach(() => {
  vi.clearAllMocks();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});
afterEach(() => clearFizrukSqliteCache());

describe("listFizrukItems", () => {
  it("невідомий kind", () => {
    expect(run("zzz")).toContain("Потрібен kind");
  });

  it("порожні шаблони й травми кажуть про це прямо", () => {
    expect(run("templates")).toContain("немає");
    expect(run("injuries")).toContain("немає");
  });

  it("шаблони віддають id", () => {
    vi.mocked(readFizrukTemplates).mockReturnValue([
      { id: "tpl1", name: "Груди", exerciseIds: ["deadlift"], updatedAt: "" },
    ] as never);
    const out = run("templates") as string;
    expect(out).toContain("Груди (id:tpl1)");
  });

  it("травми: активні й зняті окремо, з id", () => {
    vi.mocked(readFizrukInjuries).mockReturnValue([
      { id: "i1", site: "knee", startedAt: "", clearedAt: null, note: "" },
      { id: "i2", site: "shoulder", startedAt: "", clearedAt: "x", note: "" },
    ] as never);
    const out = run("injuries") as string;
    expect(out).toContain("Активні травми");
    expect(out).toContain("id:i1");
    expect(out).toContain("Зняті нещодавно");
  });

  it("програми віддають id для set_active_program", () => {
    const out = run("programs") as string;
    expect(out).toContain("id:");
    expect(out).toContain("set_active_program");
  });
});
