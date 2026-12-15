// Status: Active. Локальна перевірка вкладеного вибору заняття у Фізруку.
import { expect, test } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";
import { seedRichBackup } from "../utils/richBackup";

test.skip(
  process.env["SWEEP_RICH"] !== "1",
  "Потрібен Vite dev з імпортом резервної копії",
);
test.use({ serviceWorkers: "block" });

test("rich profile keeps the parent sheet open around the nested activity picker", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(300_000);
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") {
    throw Error("Local preview required");
  }
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
  await mockApi(page);
  await seedFTUX(page, "post-ftux");

  const seeded = await seedRichBackup(page);
  expect(
    seeded.ok,
    `rich account seed failed at ${seeded.stage}: ${seeded.detail}`,
  ).toBe(true);

  await page.goto("/fizruk/workouts");
  await page.getByRole("button", { name: "Записати проведене" }).click();
  const parent = page.getByRole("dialog").first();
  await expect(parent).toBeVisible();

  await parent.getByRole("button", { name: "Заняття", exact: true }).click();
  const dialogs = page.getByRole("dialog");
  await expect(dialogs).toHaveCount(2);
  await expect(dialogs.last()).toBeVisible();

  await dialogs.last().getByRole("button", { name: "Закрити" }).click();
  await expect(dialogs).toHaveCount(1);
  await expect(parent).toBeVisible();
});
