// Status: Active
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { readZipText } from "../../src/shared/lib/files/zip";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

function chooseBackup(
  page: Page,
  name: string,
  expense: { id: string; description: string },
  routine?: { kind: string; data: unknown },
) {
  return page
    .locator('input[type="file"][accept*="application/json"]')
    .setInputFiles({
      name,
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          kind: "hub-backup",
          schemaVersion: 1,
          finyk: {
            version: 3,
            manualExpenses: [
              { ...expense, amount: 420, date: "2026-12-27", kind: "expense" },
            ],
          },
          routine,
        }),
      ),
    });
}

for (const [label, routineData] of [
  ["список звичок", { habits: {} }],
  ["журнал відміток", { completions: { walk: "2026-12-27" } }],
] as const) {
  test(`@storage пошкоджений ${label} Рутини зупиняє імпорт усього файла`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const existingExpense = {
      id: "e-existing",
      description: "Тестова витрата з придатної копії",
    };
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
    await page.goto("/?tab=settings#settings-privacy", {
      waitUntil: "domcontentloaded",
    });
    const restore = page.getByRole("button", { name: "Відновити з файлу" });
    const confirm = page.getByRole("button", { name: "Додати відсутнє" });
    await expect(restore).toBeEnabled({ timeout: 20_000 });
    await chooseBackup(page, "valid-finyk.json", existingExpense);
    await Promise.all([
      page.waitForEvent("framenavigated", {
        predicate: (frame) => frame === page.mainFrame(),
        timeout: 30_000,
      }),
      confirm.click(),
    ]);
    await expect(restore).toBeEnabled({ timeout: 20_000 });

    await chooseBackup(
      page,
      "malformed-routine.json",
      { id: "e-malformed", description: "Тестова витрата з пошкодженої копії" },
      { kind: "hub-routine-backup", data: routineData },
    );
    await confirm.click();
    await expect(
      page.getByText(/Пошкоджений файл: розділ Рутини/),
    ).toBeVisible();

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
    const { finyk } = JSON.parse(raw) as {
      finyk: { manualExpenses: Array<{ id: string; description: string }> };
    };
    expect(finyk.manualExpenses).toMatchObject([existingExpense]);
  });
}
