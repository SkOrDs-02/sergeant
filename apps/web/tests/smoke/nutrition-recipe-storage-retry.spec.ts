// Status: Active

import { expect, test, type Page } from "@playwright/test";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

const title = "Гречка з грибами";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

async function seedRecipe(page: Page) {
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await page.route(/\/api\/v2\/sync\/pull(?:\?|$)/, (route) =>
    route.fulfill({ json: { ops: [], next_cursor: null } }),
  );
  await seedFTUX(page, "post-ftux", {
    extra: { [`hub_anon_migration_deferred_v1:${QA_USER.id}`]: "1" },
  });
  await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await page.evaluate(
    ({ title, ownerId }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("sergeant-db");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction("nutrition_recipes", "readwrite");
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onabort = () => {
              db.close();
              reject(tx.error);
            };
            tx.objectStore("nutrition_recipes").put({
              id: "qa-recipe-storage",
              ownerId,
              title,
              servings: 2,
              timeMinutes: 20,
              ingredients: ["гречка", "гриби"],
              steps: [],
              tips: [],
              macros: { kcal: 290, protein_g: 9, fat_g: 7, carbs_g: 48 },
              createdAt: 1,
              updatedAt: 1,
            });
          } catch (error) {
            db.close();
            reject(error);
          }
        };
      }),
    { title, ownerId: QA_USER.id },
  );
}

async function openRecipeBook(page: Page) {
  await page.getByRole("button", { name: "Меню", exact: true }).click();
  await page.getByRole("tab", { name: "Рецепти", exact: true }).click();
  await page.getByRole("button", { name: /Мої рецепти/ }).click();
}

test("@storage retries a failed recipe restore and keeps the recipe after reload", async ({
  page,
}) => {
  const errors = await collectPageErrors(page);
  await seedRecipe(page);
  await openRecipeBook(page);
  const row = page.getByRole("button", { name: new RegExp(title) });
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Видалити", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Видалити рецепт?" });
  await dialog.getByRole("button", { name: "Видалити", exact: true }).click();
  await expect(row).toHaveCount(0);

  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === "nutrition_recipes") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException(
          "Synthetic failed recipe write",
          "QuotaExceededError",
        );
      }
      return put.call(this, value, key);
    };
  });
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  await expect(
    page.getByText("Не вдалося зберегти рецепт", { exact: true }),
  ).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Повторити", exact: true }).click();
  await expect(row).toBeVisible();

  await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await openRecipeBook(page);
  await expect(row).toBeVisible();
  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@storage retries a failed recipe book read", async ({ page }) => {
  const errors = await collectPageErrors(page);
  await seedRecipe(page);
  await page.evaluate(() => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (
      query?: IDBValidKey | IDBKeyRange | null,
      count?: number,
    ) {
      if (
        this.name === "nutrition_recipes" &&
        this.transaction.db.name === "sergeant-db"
      ) {
        IDBObjectStore.prototype.getAll = getAll;
        throw new DOMException("Synthetic failed recipe read", "UnknownError");
      }
      return getAll.call(this, query, count);
    };
  });
  await openRecipeBook(page);
  const failure = page.getByText("Не вдалося прочитати збережені рецепти.");
  await expect(failure).toBeVisible();
  await page.getByRole("button", { name: "Спробувати ще раз" }).click();
  await expect(
    page.getByRole("button", { name: new RegExp(title) }),
  ).toBeVisible();
  await expect(failure).toHaveCount(0);
  expect(errors, "Uncaught page errors").toEqual([]);
});
