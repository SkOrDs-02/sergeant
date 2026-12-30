/** Status: Active. Пошук застарілих контрактів у клієнтському коді. */
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { promisify } from "node:util";

const runGit = promisify(execFile);

export async function findLegacyUsage(
  root: string,
  scanRoots: readonly string[],
  needles: readonly string[],
  skipFile: (file: string) => boolean,
): Promise<string[]> {
  for (const dir of scanRoots) {
    if (!(await stat(join(root, dir))).isDirectory()) {
      throw new Error(`Очікував каталог для сканування: ${dir}`);
    }
  }

  const sourcePaths = scanRoots.flatMap((dir) => {
    const path = dir.replaceAll(sep, "/");
    return [`:(glob)${path}/**/*.ts`, `:(glob)${path}/**/*.tsx`];
  });

  let stdout: string;
  try {
    // --no-index і --no-exclude-standard включають нові та ігноровані файли.
    ({ stdout } = await runGit(
      "git",
      [
        "grep",
        "--no-index",
        "--no-exclude-standard",
        "--threads=8",
        "--no-color",
        "--text",
        "-l",
        "-z",
        "-F",
        ...needles.flatMap((needle) => ["-e", needle]),
        "--",
        ...sourcePaths,
        ":(exclude,glob)**/src/generated*",
        ":(exclude,glob)**/src/generated*/**",
      ],
      { cwd: root, encoding: "utf8" },
    ));
  } catch (error) {
    // git grep повертає 1, якщо збігів немає.
    if (error instanceof Error && "code" in error && error.code === 1) {
      return [];
    }
    throw error;
  }

  const offenders: string[] = [];
  for (const path of stdout.split("\0")) {
    if (!path || skipFile(join(root, path))) continue;
    const text = await readFile(join(root, path), "utf8");
    for (const needle of needles) {
      if (text.includes(needle)) {
        offenders.push(`${path.replaceAll("/", sep)} -> ${needle}`);
      }
    }
  }
  return offenders;
}
