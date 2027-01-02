import { describe, expect, it } from "vitest";
import { extname, join, relative } from "node:path";
import { listSourceFiles, scanSourceFiles } from "./helpers/sourceContractScan";

const SOURCE_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".jsx",
  ".json",
  ".ts",
  ".tsx",
]);

const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

describe("UI copy encoding", () => {
  it("does not ship Unicode replacement characters in web source", async () => {
    const root = process.cwd();
    const files = listSourceFiles(join(root, "src"), (name) =>
      SOURCE_EXTENSIONS.has(extname(name)),
    );
    const offenders = await scanSourceFiles(files, (file, source) => {
      if (!source.includes(REPLACEMENT_CHAR)) return [];
      return source
        .split(/\r?\n/)
        .flatMap((line, index) =>
          line.includes(REPLACEMENT_CHAR)
            ? [`${relative(root, file)}:${index + 1}`]
            : [],
        );
    });

    expect(offenders).toEqual([]);
  });
});
