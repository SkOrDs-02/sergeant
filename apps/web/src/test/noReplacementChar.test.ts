import { describe, expect, it } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";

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

async function collectSourceFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(fullPath)));
      continue;
    }
    if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

describe("UI copy encoding", () => {
  it("does not ship Unicode replacement characters in web source", async () => {
    const root = process.cwd();
    const files = await collectSourceFiles(join(root, "src"));
    const offenders: string[] = [];
    const batchSize = 32;
    for (let start = 0; start < files.length; start += batchSize) {
      const batch = await Promise.all(
        files.slice(start, start + batchSize).map(async (file) => {
          const source = await readFile(file, "utf8");
          if (!source.includes(REPLACEMENT_CHAR)) return [];
          return source
            .split(/\r?\n/)
            .flatMap((line, index) =>
              line.includes(REPLACEMENT_CHAR)
                ? [`${relative(root, file)}:${index + 1}`]
                : [],
            );
        }),
      );
      offenders.push(...batch.flat());
    }
    expect(offenders).toEqual([]);
  }, // Повний обхід дерева залежить від швидкості файлової системи.
  90_000);
});
