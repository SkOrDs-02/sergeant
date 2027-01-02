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
test("Повернення до тренування зі збереженими вагою, повторами та зусиллям", async ({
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
  const exercise = page
    .getByRole("button", { name: /^Відкрити вправу:/ })
    .first();
  const weight = page
    .getByRole("textbox", { name: "Вага в кілограмах" })
    .first();
  const reps = page
    .getByRole("spinbutton", { name: "Кількість повторень" })
    .first();
  const effort = page.getByRole("button", {
    name: /^Підхід 1: оцінка зусилля/,
  });
  await exercise.tap();
  await weight.fill("46,5");
  await reps.fill("11");
  await reps.blur();
  await effort.tap();
  await b("RPE 8").tap();
  await expect(effort).toHaveAttribute("aria-label", /зусилля 8$/);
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

    await expect(exercise).toBeVisible({ timeout: 30000 });
    await expect(resume).toHaveCount(0);
    await exercise.tap();
    await expect(weight).toHaveValue(/^46[.,]5$/);
    await expect(reps).toHaveValue("11");
    await expect(effort).toHaveAttribute("aria-label", /зусилля 8$/);
  }
});
