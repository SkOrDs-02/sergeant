// Status: Active. Еталон у копійках не використовує код застосунку.
import { expect, test } from "@playwright/test";
import { addExpense, goto, reload } from "../utils/liveJourneyHelpers";
import { seedFTUX } from "../utils/seedFTUX";

test("дві витрати після reload сходяться на огляді й в аналітиці", async ({
  page,
  baseURL,
}) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await addExpense(page, "Контрольна кава", "20.06");
  await addExpense(page, "Контрольний обід", "123.45");
  await reload(page);
  const summary = page.locator('button[aria-expanded="false"]').filter({
    hasText: /^Сьогодні/,
  });
  if (await summary.count()) await summary.first().click();
  for (const title of ["Контрольна кава", "Контрольний обід"]) {
    await expect(page.getByText(title, { exact: true })).toBeVisible();
  }
  // Підсумки Money показують цілі гривні. Округлення кожного рядка
  // до додавання дало б 143 замість 144.
  const total = 2006 + 12345;
  const money = new RegExp(`Витрати\\s+${Math.round(total / 100)}\\s*₴`);
  for (const path of ["/finyk", "/finyk/analytics"]) {
    await goto(page, path);
    const body = page.locator("body");
    await expect(body, path).toContainText(money, { useInnerText: true });
    if (path === "/finyk") {
      await expect(body).toContainText(
        /Контрольна кава\s+\d\d?:\d\d\s+−20,06\s*₴/,
        { useInnerText: true },
      );
      await expect(body).toContainText(
        /Контрольний обід\s+\d\d?:\d\d\s+−123,45\s*₴/,
        { useInnerText: true },
      );
    }
  }
});
