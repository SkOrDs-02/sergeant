// Status: Active

import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { readZipText } from "../../src/shared/lib/files/zip";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { gotoWithAbortRetry } from "./routineHelpers";

const privacyPath = "/?tab=settings#settings-privacy";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

type Purchase = { name: string; qty: number; unit: string };

async function restorePantry(
  page: Page,
  pantry: { id: string; name: string; item: Purchase; sources?: Purchase[] },
  mode: "merge" | "replace",
) {
  await gotoWithAbortRetry(page, privacyPath);
  const restore = page.getByRole("button", { name: "Відновити з файлу" });
  await expect(restore).toBeEnabled({ timeout: 20_000 });
  await page
    .locator('input[type="file"][accept*="application/json"]')
    .setInputFiles({
      name: "nutrition-pantry.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          kind: "hub-backup",
          schemaVersion: 1,
          nutrition: {
            kind: "hub-nutrition-backup",
            schemaVersion: 2,
            data: {
              stateSchemaVersion: 1,
              pantries: [
                {
                  id: pantry.id,
                  name: pantry.name,
                  text: "",
                  items: [{ ...pantry.item, sources: pantry.sources }],
                },
              ],
            },
          },
        }),
      ),
    });
  if (mode === "replace") {
    await page.getByRole("radio", { name: /Замінити даними з файлу/ }).click();
  }
  const action = mode === "merge" ? "Додати відсутнє" : "Замінити дані";
  await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 30_000,
    }),
    page.getByRole("button", { name: action, exact: true }).click(),
  ]);
}

test("@storage pantry restore keeps existing rows on merge and replaces them only on request", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");

  const lentils = {
    id: "lentils",
    name: "Комора",
    item: { name: "Сочевиця", qty: 300, unit: "г" },
  };
  const milk = {
    id: "milk",
    name: "Холодильник",
    item: { name: "Молоко", qty: 500, unit: "мл" },
    sources: [{ name: "Молоко 500 мл", qty: 500, unit: "мл" }],
  };

  await restorePantry(page, lentils, "merge");
  await restorePantry(page, milk, "merge");
  await gotoWithAbortRetry(page, "/nutrition/pantry");
  const lentilsRow = page.getByRole("button", { name: "Редагувати Сочевиця" });
  const milkRow = page.getByRole("button", { name: "Редагувати Молоко" });
  await expect(lentilsRow).toBeVisible();
  await expect(milkRow).toBeVisible();

  await restorePantry(page, milk, "replace");
  await gotoWithAbortRetry(page, "/nutrition/pantry");
  await expect(milkRow).toBeVisible();
  await expect(lentilsRow).toHaveCount(0);

  await gotoWithAbortRetry(page, privacyPath);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Зберегти все", exact: true }).click(),
  ]);
  const archive = await readFile(await download.path());
  const raw = await readZipText(
    new Uint8Array(archive),
    (name) => name === "Відновлення.json",
  );
  if (raw === null) throw new Error("В архіві немає файлу відновлення");
  const { nutrition } = JSON.parse(raw) as {
    nutrition: { data: { pantries: { items: Purchase[] }[] } };
  };
  expect(nutrition.data.pantries.flatMap(({ items }) => items)).toMatchObject([
    { ...milk.item, sources: milk.sources },
  ]);
});
