// Status: Active. Лише на одноразовому локальному API.
import { test, expect } from "@playwright/test";
import { signUpLocal } from "./signUpLocal";
import { seedFTUX } from "../utils/seedFTUX";
import { startWorkoutWithFirstExercise } from "../smoke/smokeHelpers";
test.use({
  serviceWorkers: "block",
  hasTouch: true,
  viewport: { width: 320, height: 700 },
});
test("Повернення до того самого тренування після переходів між модулями", async ({
  page,
  baseURL,
}) => {
  await signUpLocal(page, baseURL);
  await seedFTUX(page, "post-ftux");
  const go = (path: string) =>
    page.goto(path, { waitUntil: "domcontentloaded" });
  await go("/fizruk/workouts");
  await expect(
    page.getByRole("button", { name: "Почати тренування" }),
  ).toBeVisible({ timeout: 45000 });
  await startWorkoutWithFirstExercise(page);
  await expect(
    page.getByRole("button", { name: /^Відкрити вправу:/ }).first(),
  ).toBeVisible({ timeout: 30000 });
  const workout = page.url();
  expect(workout).toMatch(/fizruk\/workout\//);
  const b = (name: string) => page.getByRole("button", { name, exact: true });
  const resume = b("Повернутись до активного тренування");
  for (const path of ["/finyk/transactions", "/routine", "/nutrition", "/"]) {
    await go(path);
    await expect(resume).toBeVisible({ timeout: 30000 });
    if (path.startsWith("/finyk")) {
      await b("Чек").tap();
      await expect(page.getByRole("dialog").last()).toBeVisible();
      await expect(page.getByRole("dialog").last()).toContainText(
        "Завантажити фото",
      );
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await b("Запис").tap();
      await expect(
        page.getByPlaceholder("0", { exact: true }).last(),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await resume.tap();
    await expect(page).toHaveURL(workout);

    await expect(
      page.getByRole("button", { name: /^Відкрити вправу:/ }).first(),
    ).toBeVisible({ timeout: 30000 });
    await expect(resume).toHaveCount(0);
  }
});
