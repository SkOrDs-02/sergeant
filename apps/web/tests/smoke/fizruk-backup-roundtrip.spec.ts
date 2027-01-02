// Status: Active
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { readZipText } from "../../src/shared/lib/files/zip";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@storage Фізрук відновлює мобільний бекап і зберігає дані у вебархіві", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/?tab=settings#settings-privacy", {
    waitUntil: "domcontentloaded",
  });
  const restore = page.getByRole("button", { name: "Відновити з файлу" });
  await expect(restore).toBeEnabled({ timeout: 20_000 });

  const startedAt = "2026-12-27T09:00:00.000Z";
  const set = {
    weightKg: 0,
    reps: 0,
    durationSec: 120,
    distanceM: 0,
    done: false,
    setType: "warmup",
  };
  const workout = {
    id: "backup-workout",
    startedAt,
    items: [{ id: "backup-item", measure: "distance_time", sets: [set] }],
  };
  const daily = {
    id: "backup-day",
    at: startedAt,
    weightKg: 81.4,
    sleepHours: 7.5,
    note: "Прогулянка",
  };
  const program = { activeProgramId: "backup-program" };
  const measurement = {
    id: "backup-measurement",
    at: startedAt,
    bodyFatPct: 18.5,
    bicepLCm: 31,
    bicepRCm: 33,
  };
  await page
    .locator('input[type="file"][accept*="application/json"]')
    .setInputFiles({
      name: "mobile-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          kind: "hub-backup",
          schemaVersion: 1,
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: {
              fizruk_workouts_v1: JSON.stringify([workout]),
              fizruk_daily_log_v1: JSON.stringify([daily]),
              fizruk_programs_v1: JSON.stringify(program),
              fizruk_measurements_v1: JSON.stringify([measurement]),
            },
          },
        }),
      ),
    });
  await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 40_000,
    }),
    page
      .getByRole("alertdialog", { name: "Додати дані з файлу?" })
      .getByRole("button", { name: "Додати відсутнє" })
      .click(),
  ]);
  await expect(restore).toBeEnabled({ timeout: 20_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Зберегти все" }).click(),
  ]);
  const archive = await readFile(await download.path());
  const raw = await readZipText(
    new Uint8Array(archive),
    (name) => name === "Відновлення.json",
  );
  if (raw === null) throw new Error("В архіві немає файлу відновлення");
  const { fizruk } = JSON.parse(raw) as {
    fizruk: { data: Record<string, string> };
  };
  expect(JSON.parse(fizruk.data.fizruk_workouts_v1)).toMatchObject({
    workouts: [workout],
  });
  expect(JSON.parse(fizruk.data.fizruk_daily_log_v1)).toMatchObject([daily]);
  expect(JSON.parse(fizruk.data.fizruk_programs_v1)).toEqual(program);
  expect(JSON.parse(fizruk.data.fizruk_measurements_v1)).toMatchObject([
    measurement,
  ]);
});
