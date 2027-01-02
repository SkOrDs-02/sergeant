// Status: Active
import { expect, test } from "@playwright/test";
import { applyScenario, installWorld } from "../utils/scenario";
import { getWorld } from "../fixtures/worlds";
import fixture from "../fixtures/worlds/fizruk-active-session.json" with { type: "json" };

test("активне тренування займає власний рядок над меню", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    localStorage.setItem(
      "sergeant.analytics_consent_decision.v1",
      JSON.stringify({ v: "denied" }),
    );
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = "200%";
    });
  });
  await installWorld(page, getWorld("empty"));
  await page.goto("/");
  const resume = page.getByRole("button", {
    name: "Повернутись до активного тренування",
  });
  await expect(page.locator("nav.bottom-nav-shell")).toBeVisible();
  await expect(resume).toHaveCount(0);
  // Після трьох днів спрацьовує ще й нагадування про перерву.
  const world = getWorld("fizruk-active-session");
  await applyScenario(page, "fizruk-active-session", "/", {
    ...world,
    local: {
      ...fixture.local,
      fizrukWorkouts: fixture.local.fizrukWorkouts.map((workout) =>
        workout.active ? workout : { ...workout, daysAgo: workout.daysAgo + 3 },
      ),
    },
  });
  await expect(resume).toBeVisible({ timeout: 15000 });
  await expect(
    page.getByText("Продовжити тренування", { exact: true }),
  ).toHaveCount(0);
  for (const path of ["/", "/routine", "/nutrition", "/finyk"]) {
    if (path !== "/") await page.goto(path);
    await expect(resume).toBeVisible({ timeout: 15000 });
    await expect
      .poll(
        () =>
          resume.evaluate((button) => {
            const row = button.parentElement!;
            const nav = row.nextElementSibling;
            const r = row.getBoundingClientRect();
            const b = button.getBoundingClientRect();
            return (
              nav?.matches("nav.bottom-nav-shell") &&
              Math.abs(r.bottom - nav.getBoundingClientRect().top) < 1 &&
              b.left >= 0 &&
              b.right <= innerWidth &&
              b.height >= 44 &&
              button.scrollWidth <= button.clientWidth + 1 &&
              button.contains(
                document.elementFromPoint(
                  b.left + b.width / 2,
                  b.top + b.height / 2,
                ),
              )
            );
          }),
        { message: path },
      )
      .toBe(true);
  }
  const receipt = page.locator("[data-finyk-receipt]");
  await expect(receipt).toBeVisible();
  const gap = await receipt.evaluate((button) => {
    const bar = document.querySelector(
      "nav.bottom-nav-shell",
    )!.previousElementSibling!;
    return (
      bar.getBoundingClientRect().top - button.getBoundingClientRect().bottom
    );
  });
  expect(gap).toBeGreaterThanOrEqual(-1);
  expect(gap).toBeLessThanOrEqual(18);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect
    .poll(() =>
      receipt.evaluate((button) => {
        const row = document
          .querySelector("nav.bottom-nav-shell")
          ?.previousElementSibling?.querySelector("button");
        if (!row) return Infinity;
        return Math.abs(
          row.getBoundingClientRect().right -
            button.getBoundingClientRect().right,
        );
      }),
    )
    .toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 320, height: 700 });
  await resume.click();
  await expect(page).toHaveURL(/\/fizruk\//);
  await expect(resume).toHaveCount(0);
});
