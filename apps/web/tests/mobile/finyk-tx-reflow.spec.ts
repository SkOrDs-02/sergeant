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
  await dialog.getByPlaceholder("0", { exact: true }).fill("1250000,50");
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
  // Навіть із «Повторити» число, копійки й валюта мають читатись разом.
  const amount = item
    .locator("xpath=following-sibling::div[1]")
    .getByText(/1\s*250\s*000,50\s*₴/);
  await expect(amount).toBeVisible();
  for (const size of ["240%", "200%"]) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size;
    }, size);
    await expect
      .poll(() =>
        amount.evaluate((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          const box = text.getBoundingClientRect();
          return (
            box.height <= parseFloat(getComputedStyle(el).lineHeight) + 1 &&
            box.left >= 0 &&
            box.right <= window.innerWidth
          );
        }),
      )
      .toBe(true);
  }
  const today = page
    .getByRole("button", { name: /сьогодні/i, expanded: true })
    .getByText(/^сьогодні$/i);
  await expect(today).toBeVisible();
  expect(
    await today.evaluate((el) => {
      return (
        el.getBoundingClientRect().height -
        parseFloat(getComputedStyle(el).lineHeight)
      );
    }),
  ).toBeLessThanOrEqual(1);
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

test.describe("На телефоні", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("довга назва не виштовхує Повторити з рядка", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 850 });
    await applyScenario(page, "finyk-month", "/finyk/transactions");
    await expect(
      page.getByText("Сільпо", { exact: true }).first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Запис", exact: true }).click();
    const dialog = page.getByRole("dialog").last();
    const label = "Продукти на тиждень у Сільпо біля дому";
    await dialog.getByPlaceholder("0", { exact: true }).fill("1250");
    await dialog.getByPlaceholder("Назва", { exact: true }).fill(label);
    await dialog.getByRole("button", { name: "Додати витрату" }).click();
    await expect(dialog).toBeHidden();
    const row = page
      .getByText(label, { exact: true })
      .first()
      .locator("xpath=ancestor::button[1]");
    const repeat = page
      .getByRole("button", { name: /Повторити.*Продукти на тиждень/ })
      .first();
    await expect(repeat).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    for (const width of [393, 360]) {
      await page.setViewportSize({ width, height: 850 });
      await expect
        .poll(async () => {
          const a = await row.boundingBox(),
            b = await repeat.boundingBox();
          return (
            !!a &&
            !!b &&
            b.y + b.height / 2 >= a.y &&
            b.y + b.height / 2 <= a.y + a.height &&
            b.x >= a.x + a.width - 1
          );
        })
        .toBe(true);
    }
  });
});
