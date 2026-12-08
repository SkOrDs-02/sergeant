import { describe, expect, it } from "vitest";

import { ALL_CASES } from "../toolSelectionCases/index.js";
import { cliArgs, filterCasesByName } from "./cliHelpers.js";

describe("filterCasesByName (--only)", () => {
  it("без прапорця повертає весь набір", () => {
    expect(filterCasesByName(ALL_CASES, undefined)).toBe(ALL_CASES);
  });

  it("кілька підрядків через кому відбирають кейси за назвою", () => {
    const picked = filterCasesByName(
      ALL_CASES,
      "видалення конкретного факту, архівація звички",
    ).map((c) => c.name);
    expect(picked).toEqual(
      expect.arrayContaining([
        "видалення конкретного факту",
        "архівація звички",
      ]),
    );
    expect(picked.length).toBeLessThan(ALL_CASES.length);
  });

  it("порожній збіг кидає, а не міряє нуль кейсів", () => {
    expect(() => filterCasesByName(ALL_CASES, "немає такого кейса")).toThrow(
      /жоден кейс/,
    );
  });
});

describe("cliArgs", () => {
  it("знімає провідний `--`, який pnpm 9 передає скрипту дослівно", () => {
    expect(cliArgs(["node", "x.ts", "--", "--dry-run", "--repeat=3"])).toEqual([
      "--dry-run",
      "--repeat=3",
    ]);
  });

  it("без розділювача нічого не міняє", () => {
    expect(cliArgs(["node", "x.ts", "--repeat=3"])).toEqual(["--repeat=3"]);
  });

  it("розділювач усередині списку лишає", () => {
    expect(cliArgs(["node", "x.ts", "--a", "--", "b"])).toEqual([
      "--a",
      "--",
      "b",
    ]);
  });
});
