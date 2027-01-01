// Status: Active. Синтетичний акаунт лише на одноразовому локальному стенді.
import { test, expect } from "@playwright/test";
import { signUpLocal } from "./signUpLocal";
import { seedFTUX } from "../utils/seedFTUX";
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 800 } });
test("Фізрук · поєднання фільтрів, скидання й розгортання програм", async ({
  page,
  baseURL,
}) => {
  await signUpLocal(page, baseURL);
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/programs", { waitUntil: "domcontentloaded" });
  const filters = ["Днів", "Місце", "Рівень"].map((name) =>
    page.getByRole("combobox", { name, exact: true }),
  );
  await expect(filters[0]!).toBeVisible({ timeout: 30000 });
  const [days, places, levels] = await Promise.all(
    filters.map((f) =>
      f
        .locator("option")
        .evaluateAll((os) =>
          os.map(
            (o) => [(o as HTMLOptionElement).value, o.textContent!] as const,
          ),
        ),
    ),
  );
  const cards = page.locator("section button[aria-expanded]");
  const read = () =>
    cards.evaluateAll((bs) =>
      bs.map(
        (b) =>
          [
            b.closest("section")!.querySelector("h2")!.textContent,
            b.textContent,
          ] as const,
      ),
    );
  const all = await read();
  expect(all.length).toBeGreaterThan(10);
  let count = 0,
    empty = 0;
  for (const [d, day] of days!)
    for (const [p, place] of places!)
      for (const [l, level] of levels!) {
        const target = [d, p, l];
        for (const [i, f] of filters.entries())
          if ((await f.inputValue()) !== target[i])
            await f.selectOption(target[i]!);
        const expected = all.filter(
          ([h, t]) =>
            (!d || h === day) &&
            (!p || t!.includes(place + " ·")) &&
            (!l || t!.includes("· " + level)),
        );
        expect(await read(), JSON.stringify(target)).toEqual(expected);
        count++;
        if (!expected.length) {
          empty++;
          await page.getByRole("button", { name: "Скинути фільтри" }).click();
          expect(await read()).toEqual(all);
          for (const f of filters) await expect(f).toHaveValue("");
        }
      }
  expect(count).toBeGreaterThanOrEqual(108);
  expect(empty).toBeGreaterThan(0);
  for (const f of filters) await f.selectOption("");
  for (let i = 0; i < all.length; i++) {
    const c = cards.nth(i);
    await c.click();
    await expect(c).toHaveAttribute("aria-expanded", "true");
    await c.click();
    await expect(c).toHaveAttribute("aria-expanded", "false");
  }
});
