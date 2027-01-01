// Status: Active. Лише одноразовий локальний API, чисте сховище другого сеансу.
import { test, expect } from "@playwright/test";
import { signUpLocal } from "./signUpLocal";
import { seedFTUX } from "../utils/seedFTUX";
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 800 } });
test("Фізрук · заміна й зупинка програми з перевіркою в іншому сеансі", async ({
  page,
  baseURL,
  browser,
}) => {
  test.setTimeout(300000);
  await signUpLocal(page, baseURL);
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/programs", { waitUntil: "domcontentloaded" });
  const filters = ["Днів", "Місце", "Рівень"].map((name) =>
    page.getByRole("combobox", { name, exact: true }),
  );
  await expect(filters[0]!).toBeVisible({ timeout: 30000 });
  const cards = page.locator("section button[aria-expanded]");
  const titles = await cards.evaluateAll((bs) =>
    bs.map((b) => (b as HTMLElement).innerText.split("\n")[0]),
  );

  const activate = page.getByRole("button", {
    name: "Активувати",
    exact: true,
  });
  const stop = page.getByRole("button", { name: "Зупинити", exact: true });
  const current = (title: string) =>
    page.getByRole("heading", { name: title, exact: true });
  expect(titles.length).toBe(22);
  for (const [i, title] of titles.entries()) {
    const card = cards.nth(i);
    await card.click();
    if (i) {
      const previous = titles[i - 1]!;
      await expect(
        page.getByText("Активація замінить програму «" + previous + "».", {
          exact: true,
        }),
      ).toBeVisible();
      await card.click();
      await expect(current(previous)).toBeVisible();
      await card.click();
    }
    await activate.click();
    await expect(current(title!)).toBeVisible();
    await expect(activate).toHaveCount(0);
    await expect(stop).toBeVisible();
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(current(titles.at(-1)!)).toBeVisible({ timeout: 30000 });
  await stop.click();
  await expect(stop).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(filters[0]!).toBeVisible({ timeout: 30000 });
  await expect(stop).toHaveCount(0);
  await cards.last().click();
  await expect(activate).toBeVisible();
  const ctx = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
    serviceWorkers: "block",
  });
  try {
    await expect
      .poll(
        async () => {
          const res = await ctx.request.get(
            "/api/v2/sync/pull?since=0&limit=500",
          );
          expect(res.ok()).toBeTruthy();
          const { ops } = (await res.json()) as {
            ops: { table: string; row: { active_program_id: string | null } }[];
          };
          return ops.filter((o) => o.table === "fizruk_programs").at(-1)?.row
            .active_program_id;
        },
        { timeout: 60000, intervals: [1000, 3000, 5000] },
      )
      .toBe(null);
    const other = await ctx.newPage();
    await ctx.route("**/*", (r) =>
      new URL(r.request().url()).origin === baseURL ? r.continue() : r.abort(),
    );
    await seedFTUX(other, "post-ftux");
    await Promise.all([
      other.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
        timeout: 60000,
      }),
      other.goto("/fizruk/programs", { waitUntil: "domcontentloaded" }),
    ]);
    await expect(other.locator("section button[aria-expanded]")).toHaveCount(
      22,
      { timeout: 30000 },
    );
    await expect(
      other.getByRole("button", { name: "Зупинити", exact: true }),
    ).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
