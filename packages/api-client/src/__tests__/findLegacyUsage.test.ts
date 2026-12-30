/** Status: Active. Файлова перевірка сканування застарілих контрактів. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import { findLegacyUsage } from "./findLegacyUsage";

it("знаходить застарілі контракти в межах перевірок відновлення і синхронізації", async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), "sergeant-legacy-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));

  const web = join("apps", "web", "src");
  const mobile = join("apps", "mobile", "src");
  const client = join("packages", "api-client", "src");
  const shared = join("packages", "shared", "src");
  const accountRoute = ["/api/account", "recovery"].join("/");
  const accountType = ["Account", "Recovery"].join("");
  const syncRoutes = ["push", "pull", "push-all", "pull-all"].map(
    (endpoint) => `/api/sync/${endpoint}`,
  );
  const allNeedles = [accountRoute, accountType, ...syncRoutes].join("\n");
  const accountGuard = "accountRecoverySunset.test.ts";
  const syncGuard = "syncV1Sunset.test.ts";
  const browserSource = join(web, "browser.tsx");
  const sharedDotfile = join(shared, ".ts");
  const similarAccountGuard = join(client, `prefix-${accountGuard}`);
  const similarSyncGuard = join(client, `prefix-${syncGuard}`);
  const files = [
    [browserSource, allNeedles],
    [sharedDotfile, allNeedles],
    [similarAccountGuard, accountRoute],
    [similarSyncGuard, syncRoutes.join("\n")],
    [join(client, accountGuard), accountType],
    [join(client, syncGuard), syncRoutes.join("\n")],
    [join(web, "generated", "schema.ts"), allNeedles],
    [join(web, "generatedSchema.ts"), allNeedles],
    [".gitignore", "*.tsx"],
    [join(mobile, "fixture.js"), allNeedles],
    [join("apps", "server", "src", "server.ts"), allNeedles],
  ] as const;
  for (const [file, text] of files) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, "utf8");
  }

  const accountMatches = await findLegacyUsage(
    root,
    [web, mobile, client, shared],
    [accountRoute, accountType],
    (file) => basename(file) === accountGuard,
  );
  expect(accountMatches.sort()).toEqual(
    [
      `${browserSource} -> ${accountRoute}`,
      `${browserSource} -> ${accountType}`,
      `${sharedDotfile} -> ${accountRoute}`,
      `${sharedDotfile} -> ${accountType}`,
      `${similarAccountGuard} -> ${accountRoute}`,
    ].sort(),
  );

  const syncMatches = await findLegacyUsage(
    root,
    [web, mobile, client],
    syncRoutes,
    (file) => file.endsWith(syncGuard),
  );
  expect(syncMatches.sort()).toEqual(
    syncRoutes.map((needle) => `${browserSource} -> ${needle}`).sort(),
  );
});
