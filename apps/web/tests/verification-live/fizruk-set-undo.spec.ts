// Status: Active. Синтетичні акаунти лише на одноразовому локальному API.
import { test, expect } from "@playwright/test";
import { startWorkoutWithFirstExercise } from "../smoke/smokeHelpers";
import { seedFTUX } from "../utils/seedFTUX";
import { signUpLocal } from "./signUpLocal";

test.use({
  serviceWorkers: "block",
  viewport: { width: 390, height: 800 },
  hasTouch: true,
});
const sets = [
  ["21,5", "6", "Розминка", 3],
  ["42,5", "8", "Дроп", 7],
  ["63,5", "9", "До відмови", 10],
  ["84,5", "11", "Звичайний", null],
] as const;
for (const mode of ["Список", "Згорнути"] as const) {
  test(
    "Три видалення і шість порядків повернення через «" + mode + "»",
    async ({ page, baseURL }) => {
      test.setTimeout(420000);
      await signUpLocal(page, baseURL);
      await seedFTUX(page, "post-ftux");
      await page.goto("/fizruk/workouts");
      await startWorkoutWithFirstExercise(page);
      const button = (name: string | RegExp) =>
        page.getByRole("button", { name, exact: true });
      const exercise = button(/^Відкрити вправу:/).first();
      await exercise.tap();
      const weights = page.getByRole("textbox", { name: "Вага в кілограмах" });
      const reps = page.getByRole("spinbutton", {
        name: "Кількість повторень",
      });
      const type = (n: number) =>
        button(new RegExp("^Підхід " + n + ", .*змінити тип"));
      const effort = (n: number) =>
        button(new RegExp("^Підхід " + n + ": оцінка зусилля"));
      const undo = button("Повернути");
      for (const [i, [kg, count, label, rpe]] of sets.entries()) {
        if (i) await button("+ Підхід").tap();
        await weights.nth(i).fill(kg);
        await reps.nth(i).fill(count);
        await reps.nth(i).blur();
        if (rpe !== null) {
          await type(i + 1).tap();
          await button(label).tap();
          await effort(i + 1).tap();
          await button("RPE " + rpe).tap();
        }
      }
      const check = async (added = false) => {
        const expected = added
          ? [...sets, ["95,5", "12", "Звичайний", null] as const]
          : sets;
        await expect(weights).toHaveCount(expected.length, { timeout: 30000 });
        for (const [i, [kg, count, label, rpe]] of expected.entries()) {
          await expect(weights.nth(i)).toHaveValue(
            new RegExp("^" + kg.replace(",", "[.,]") + "$"),
          );
          await expect(reps.nth(i)).toHaveValue(count);
          await expect(type(i + 1)).toHaveAttribute(
            "aria-label",
            "Підхід " + (i + 1) + ", " + label.toLowerCase() + ": змінити тип",
          );
          await expect(effort(i + 1)).toHaveAttribute(
            "aria-label",
            rpe
              ? "Підхід " + (i + 1) + ": оцінка зусилля " + rpe
              : /не вказано/,
          );
        }
      };
      await check();
      // Індекс кнопки серед повідомлень, які ще видно після кожного натискання.
      for (const order of [
        [0, 0],
        [1, 0],
        [2, 0],
        [0, 1],
        [1, 1],
        [2, 1],
      ]) {
        await test.step(
          "Індекси повернення " + order.join(", ") + ", 0",
          async () => {
            for (const n of [4, 3, 2])
              await button(new RegExp("^Видалити підхід " + n + ":")).tap();
            await expect(undo).toHaveCount(3);
            await button("Список").tap();
            if (mode === "Згорнути") await button(mode).tap();
            else await expect(exercise).toBeVisible();
            for (const [i, index] of [...order, 0].entries()) {
              await undo.nth(index).tap({ timeout: 3000 });
              await expect(undo).toHaveCount(2 - i, { timeout: 3000 });
            }
            if (mode === "Згорнути") await button("Відкрити").tap();
            await exercise.tap();
            await check();
            await page.reload();
            await check();
          },
        );
      }
      await test.step("Новий підхід після повторного відкриття вправи", async () => {
        for (const n of [4, 3])
          await button(new RegExp("^Видалити підхід " + n + ":")).tap();
        await button("Список").tap();
        if (mode === "Згорнути") {
          await button(mode).tap();
          await button("Відкрити").tap();
        }
        await exercise.tap();
        await button(/^Видалити підхід 2:/).tap();
        await button("+ Підхід").tap();
        await weights.last().fill("95,5");
        await reps.last().fill("12");
        await reps.last().blur();
        for (const count of [3, 2, 1]) {
          await expect(undo).toHaveCount(count, { timeout: 3000 });
          await undo.first().tap({ timeout: 3000 });
        }
        await check(true);
        await page.reload();
        await check(true);
      });
    },
  );
}
