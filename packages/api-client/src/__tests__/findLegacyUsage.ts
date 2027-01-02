/** Status: Active. Пошук застарілих контрактів у клієнтському коді. */
import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";

const EXTENSIONS = new Set([".ts", ".tsx"]);
const BATCH_SIZE = 32;

async function listFiles(dir: string, skipFilename: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (path.includes(join("src", "generated"))) continue;
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path, skipFilename)));
    } else if (
      entry.isFile() &&
      entry.name !== skipFilename &&
      EXTENSIONS.has(extname(entry.name))
    ) {
      files.push(path);
    }
  }
  return files;
}

export async function findLegacyUsage(
  root: string,
  scanRoots: readonly string[],
  needles: readonly string[],
  skipFilename: string,
): Promise<string[]> {
  const roots = await Promise.all(
    scanRoots.map((dir) => listFiles(join(root, dir), skipFilename)),
  );
  const files = roots.flat();
  const offenders: string[] = [];
  for (let start = 0; start < files.length; start += BATCH_SIZE) {
    const batch = files.slice(start, start + BATCH_SIZE);
    const matches = await Promise.all(
      batch.map(async (file) => {
        const text = await readFile(file, "utf8");
        return needles
          .filter((needle) => text.includes(needle))
          .map((needle) => `${relative(root, file)} -> ${needle}`);
      }),
    );
    offenders.push(...matches.flat());
  }
  return offenders;
}
