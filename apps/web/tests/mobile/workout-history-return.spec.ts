/** Status: Active */
import { expect, test } from "@playwright/test";
import fixture from "../fixtures/worlds/fizruk-active-session.json" with { type: "json" };
import { getWorld } from "../fixtures/worlds";
import { applyScenario } from "../utils/scenario";

test("Назад повертає до відкритого тренування за межами першого екрана", async ({
  page,
}) => {
  const sample = fixture.local.fizrukWorkouts[0]!;
  const older = Array.from({ length: 60 }, (_, i) => ({
    ...sample,
    id: "old-" + i,
    daysAgo: i + 3,
    items: sample.items.map((item) => ({
      ...item,
      id: item.id + "-" + i,
      nameUk: "Присідання " + (i + 1),
    })),
  }));
  await applyScenario(page, "fizruk-active-session", "/fizruk/history", {
    ...getWorld("fizruk-active-session"),
    local: {
      ...fixture.local,
      fizrukWorkouts: [...fixture.local.fizrukWorkouts, ...older],
    },
  });
  const first = page.getByText("Тяга штанги в нахилі").first();
  await expect(first).toBeVisible();
  const row = page.getByRole("button", { name: /Присідання 35\b/ });
  await expect(row).toHaveCount(0);
  await first.evaluate((el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === "auto") p.scrollTop = 2150;
    }
  });
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  await expect(row).toBeInViewport({ ratio: 0.95 });
  const top = () => row.evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  for (const back of ["browser", "app"]) {
    await row.click();
    await expect(page).toHaveURL(/\/fizruk\/workout\/old-34$/);
    await expect(
      page.getByRole("heading", { name: "Тренування завершено" }),
    ).toBeVisible();
    if (back === "browser") await page.goBack();
    else await page.getByRole("button", { name: "До історії" }).click();
    await expect(page).toHaveURL(/\/fizruk\/history$/);
    await expect(page.getByRole("heading", { name: "Історія" })).toBeAttached();
    await expect(row).toBeFocused({ timeout: 4500 });
    await expect(row).toBeInViewport({ ratio: 0.95 });
    await expect
      .poll(async () => Math.abs((await top()) - before))
      .toBeLessThan(3);
  }

  await row.click();
  await page.getByText("Інші дії", { exact: true }).click();
  await page
    .getByRole("button", { name: "Видалити тренування", exact: true })
    .click();
  await expect(page).toHaveURL(/\/fizruk\/history$/);
  await expect(
    page.getByRole("button", { name: /Присідання 36\b/ }),
  ).toBeFocused();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  await expect(row).toBeVisible();
  await expect(row).toBeFocused();

  // Після повернення користувач сам пересунув список і видалив рядок свайпом.
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await row.click();
  await page.getByRole("button", { name: "До історії" }).click();
  await expect(row).toBeFocused();
  const viewport = page
    .locator(".overflow-y-auto")
    .filter({
      has: page.getByRole("heading", { name: "Історія" }),
    })
    .last();
  const saved = await top();
  await viewport.evaluate((el) => {
    el.scrollTop += 250;
  });
  await expect
    .poll(async () => Math.abs((await top()) - saved + 250))
    .toBeLessThan(3);
  const scrolled = await viewport.evaluate((el) => el.scrollTop);
  const { x, y } = await row.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width * 0.8, y: box.top + box.height / 2 };
  });
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (const delta of [30, 70, 110, 150]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x - delta, y }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await cdp.detach();
  }
  await expect(row).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Присідання 36\b/ }),
  ).toBeFocused();
  await expect
    .poll(
      async () =>
        Math.abs((await viewport.evaluate((el) => el.scrollTop)) - scrolled),
      { timeout: 2000 },
    )
    .toBeLessThan(3);
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  await expect(row).toBeFocused();
  await expect
    .poll(async () =>
      Math.abs((await viewport.evaluate((el) => el.scrollTop)) - scrolled),
    )
    .toBeLessThan(3);
});
