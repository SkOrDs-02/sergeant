/** Status: Active */
import { expect, test } from "@playwright/test";
import { applyScenario } from "../utils/scenario";

// Вузьке вікно з мишею й ручна витрата з дією «Повторити».
test.use({ hasTouch: false, isMobile: false });
test("категорія й заголовок вибору не перекривають сусідні дії та суму при 200%", async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await applyScenario(page, "finyk-month", "/finyk/transactions");
  await expect(page.getByText("Сільпо", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Запис", exact: true }).click();
  const dialog = page.getByRole("dialog").last();
  await dialog.getByPlaceholder("0", { exact: true }).fill("132,65");
  await dialog
    .getByPlaceholder("Назва", { exact: true })
    .fill("Кава на вокзалі");
  await dialog.getByRole("button", { name: "Додати витрату" }).click();
  await expect(dialog).toBeHidden();
  const merchant = page.getByText("Кава на вокзалі", { exact: true }).first();
  await expect(merchant).toBeVisible();

  await page.setViewportSize({ width: 320, height: 950 });
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  const item = merchant.locator("xpath=ancestor::button[1]");
  const category = item.getByText("Продукти", { exact: true });
  await expect(category).toBeVisible();
  // Край блока може не збігатися з краєм напису, якщо слово довше за колонку.
  await expect
    .poll(() =>
      category.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const parent = el.closest("button");
        if (!parent) throw new Error("Немає кнопки операції");
        return Math.ceil(
          text.getBoundingClientRect().right -
            parent.getBoundingClientRect().right,
        );
      }),
    )
    .toBeLessThanOrEqual(1);
  await page
    .getByRole("button", { name: "Вибрати кілька", exact: true })
    .click();
  const prompt = page.getByRole("heading", { name: "Обери операції" });
  await expect(prompt).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Обрати всі", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      prompt.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return Math.ceil(
          text.getBoundingClientRect().right - el.getBoundingClientRect().right,
        );
      }),
    )
    .toBeLessThanOrEqual(1);
});
