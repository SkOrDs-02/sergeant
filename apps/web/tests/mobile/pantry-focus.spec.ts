// Status: Active
import { expect, test } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import receiptNames from "../fixtures/worlds/pantry-receipt-names.json" with { type: "json" };
import { applyScenario } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.beforeEach(async ({ page }) => {
  await seedFTUX(page, "post-ftux");
});

test("видалення й «Повернути» тримають пошук і фокус у списку комори", async ({
  page,
}) => {
  await applyScenario(page, "pantry-receipt-names", "/nutrition/pantry");
  const rows = page.getByRole("button", { name: /^Редагувати / });
  await page.getByRole("button", { name: "Шукати в коморі" }).click();
  const search = page.getByRole("searchbox", { name: "Пошук у коморі" });
  await search.fill("350");
  const total = await rows.count();
  expect(total).toBeGreaterThan(0);

  const remove = async () => {
    const name = (await rows.first().getAttribute("aria-label")) ?? "";
    await rows.first().click();
    await page.getByRole("button", { name: "Прибрати з комори" }).click();
    return page.getByRole("button", { name, exact: true });
  };
  let removed = rows.first();
  for (let left = total - 1; left >= 0; left--) {
    removed = await remove();
    await expect(rows).toHaveCount(left);
    await expect(left > 0 ? rows.first() : search).toBeFocused();
  }

  await page.getByRole("button", { name: "Повернути" }).last().click();
  await expect(removed).toBeFocused();
  await expect(rows).toHaveCount(1);
  await expect(search).toHaveValue("350");
});

test("останній продукт Комори: фокус на способі додавання, потім на продукті", async ({
  page,
}) => {
  const world = getWorld("pantry-receipt-names");
  await applyScenario(page, "pantry-receipt-names", "/nutrition/pantry", {
    ...world,
    local: {
      ...receiptNames.local,
      pantryItems: receiptNames.local.pantryItems.slice(0, 1),
    },
  });
  const row = page.getByRole("button", { name: /^Редагувати / });
  const single = page.getByRole("button", { name: "По одному" });
  await expect(row).toBeVisible();
  // Онлайн порожня комора до 10 с чекає на перший pull без форми додавання.
  await page.context().setOffline(true);

  await row.click();
  await page.getByRole("button", { name: "Прибрати з комори" }).click();
  await expect(single).toBeFocused();
  await page.getByRole("button", { name: "Повернути" }).last().click();
  await expect(row).toBeFocused();

  await row.click();
  await page.getByRole("button", { name: "Закінчилось" }).click();
  await page.keyboard.press("Escape");
  await expect(single).toBeFocused();
});

test("вкладки «Додати продукти» цілі на 320 px при 200%", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/nutrition/pantry");
  const tabs = page.getByRole("group").getByRole("button");
  const single = page.getByRole("button", { name: "По одному" });
  await expect(single).toBeVisible({ timeout: 15000 });
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
  });
  const clipped = await tabs.evaluateAll((els) =>
    els
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent),
  );
  expect(clipped).toEqual([]);
  await expect(single).toHaveText("По одному");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBe(0);
});
