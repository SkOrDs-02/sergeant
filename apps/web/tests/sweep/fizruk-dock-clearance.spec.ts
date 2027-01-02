// Status: Active. Нижня панель не має перекривати перехід між вправами.
import { expect, test } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 620 } });

test("last exercise control can scroll clear of the fixed session dock", async ({
  page,
  baseURL,
}) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1")
    throw Error("Local preview required");
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
  await mockApi(page);
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts");
  await page.getByRole("button", { name: "Почати тренування" }).click();
  await page
    .getByRole("dialog", { name: "Почати тренування" })
    .getByRole("button", { name: /Підібрати вправи/ })
    .click();
  const picker = page.getByRole("dialog", { name: "Підібрати вправи" });
  for (let i = 0; i < 2; i++)
    await picker.locator('button[aria-pressed="false"]').first().click();
  await picker.getByRole("button", { name: /^Почати/ }).click();
  const rows = page.getByRole("button", { name: /Відкрити вправу:/ });
  await expect(rows).toHaveCount(2);
  await rows.first().click();
  const add = page.getByRole("button", { name: "+ Підхід", exact: true });
  for (let i = 0; i < 3; i++) {
    await add.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await add.click();
  }
  const next = page.getByRole("button", { name: /^Наступна вправа:/ });
  const dock = page.getByTestId("session-dock");
  await expect(dock).toBeVisible();
  await expect
    .poll(async () => {
      await next.evaluate((el) =>
        el.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      const [button, bar] = await Promise.all([
        next.boundingBox(),
        dock.boundingBox(),
      ]);
      if (!button || !bar) return false;
      return button.y >= 0 && button.y + button.height <= bar.y + 0.5;
    })
    .toBe(true);
  await next.click();
  await expect(
    page.getByRole("button", { name: /^Попередня вправа:/ }),
  ).toBeVisible();
});
