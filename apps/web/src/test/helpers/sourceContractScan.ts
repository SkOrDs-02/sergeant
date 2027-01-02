/** Status: Active */
import { readdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export function listSourceFiles(
  root: string,
  include: (name: string) => boolean,
  skippedDirectory?: string,
): string[] {
  const files: string[] = [];

  function walk(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      const isDirectory =
        entry.isDirectory() ||
        (entry.isSymbolicLink() && statSync(file).isDirectory());
      if (isDirectory) {
        if (entry.name !== skippedDirectory) walk(file);
      } else if (include(entry.name)) {
        files.push(file);
      }
    }
  }

  walk(root);
  return files;
}

export async function scanSourceFiles(
  files: readonly string[],
  inspect: (file: string, source: string) => readonly string[],
): Promise<string[]> {
  const findings: string[] = [];
  const batchSize = 64;
  for (let start = 0; start < files.length; start += batchSize) {
    const batch = await Promise.all(
      files
        .slice(start, start + batchSize)
        .map(async (file) => inspect(file, await readFile(file, "utf8"))),
    );
    findings.push(...batch.flat());
  }
  return findings;
}
