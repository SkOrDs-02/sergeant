/**
 * Status: Active
 * Guards the design-system contract for module-tinted soft surfaces.
 */
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { listSourceFiles, scanSourceFiles } from "./helpers/sourceContractScan";

const MODULES = ["finyk", "fizruk", "routine", "nutrition"] as const;

const MODULE_PATTERNS = MODULES.map((module) => ({
  surface:
    module === "routine"
      ? /(?:^|[\s"'])bg-routine-(?:soft|surface)(?:\s|["'])/
      : new RegExp(`(?:^|[\\s"'])bg-${module}-soft(?:\\s|["'])`),
  staticInk: new RegExp(
    `(?:text-${module}-strong|dark:text-${module}(?:-300)?)`,
  ),
}));

describe("module soft foreground contract", () => {
  it("does not pair a soft module fill with static light-theme ink", async () => {
    const root = process.cwd();
    const files = listSourceFiles(
      join(root, "src"),
      (name) =>
        [".ts", ".tsx"].includes(extname(name)) &&
        !name.includes(".test.") &&
        !name.includes(".spec."),
    );
    const offenders = await scanSourceFiles(files, (file, source) => {
      if (!source.includes("bg-")) return [];
      return source.split(/\r?\n/).flatMap((line, index) => {
        if (/^\s*(?:\/\/|\*)/.test(line)) return [];
        return MODULE_PATTERNS.flatMap(({ surface, staticInk }) =>
          surface.test(line) && staticInk.test(line)
            ? [`${relative(root, file)}:${index + 1}`]
            : [],
        );
      });
    });

    expect(offenders).toEqual([]);
  });
});
