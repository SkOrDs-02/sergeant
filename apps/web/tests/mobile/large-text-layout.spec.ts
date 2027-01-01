import { expect, test, type Page } from "@playwright/test";
import { applyScenario } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

async function largeText(page: Page) {
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedFTUX(page, "post-ftux");
});

test("назва Історії лишається цілою на 320 px при 200%", async ({ page }) => {
  await page.goto("/fizruk/history");
  const title = page.getByTestId("module-header-title");
  await expect(title).toHaveText("Історія");
  await largeText(page);

  // Звичайна перевірка переповнення пропустить колонку по одній літері.
  const lines = await title.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
  await expect(
    page.getByRole("button", { name: "На хаб", exact: true }),
  ).toBeInViewport();
});

test("у Журналі повністю видно назви страв на 320 px при 200%", async ({
  page,
}) => {
  await applyScenario(page, "nutrition-day", "/nutrition/log");
  await largeText(page);
  for (const name of [
    "Вівсянка з бананом",
    "Гречка з куркою",
    "Салат овочевий",
  ]) {
    const dish = page
      .getByText(name, { exact: true })
      .filter({ visible: true })
      .first();
    await expect(dish).toBeVisible();
    const clipped = await dish.evaluate(
      (el) =>
        el.scrollWidth > el.clientWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1,
    );
    expect(clipped, name).toBe(false);
  }
  await expect(
    page.getByRole("button", { name: /Додати: Вечеря/ }),
  ).toBeVisible();
});
