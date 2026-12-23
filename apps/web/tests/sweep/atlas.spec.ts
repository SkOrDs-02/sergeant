// Status: Active. Локальна браузерна перевірка геометрії атласу.
import { expect, test } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";

test.use({ serviceWorkers: "block" });

test("atlas selects each muscle on the visible silhouette", async ({
  page,
  baseURL,
  hasTouch,
}) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") {
    throw Error("Local preview required");
  }
  await page
    .context()
    .route("**/*", (route) =>
      new URL(route.request().url()).origin === baseURL &&
      !new URL(route.request().url()).pathname.startsWith("/api/")
        ? route.continue()
        : route.abort(),
    );
  await mockApi(page);
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/atlas");
  await page.getByRole("button", { name: /^Усі мʼязи/ }).click();

  for (const [side, count] of [
    ["Спереду", 11],
    ["Ззаду", 10],
  ] as const) {
    if (side === "Ззаду") {
      await page.getByText(side, { exact: true }).click();
    }

    const muscles = page.locator('svg g[role="button"]');
    await expect(muscles).toHaveCount(count);
    for (const control of await muscles.all()) {
      const label = (await control.getAttribute("aria-label")) ?? "";
      const chip = page.getByRole("button", {
        name: `${label}, показати деталі`,
        exact: true,
      });
      const contours = page
        .locator('svg g[aria-hidden="true"]')
        .filter({
          has: page.locator("title").filter({ hasText: label }),
        })
        .locator('path[style*="url("]');
      expect(await contours.count(), label ?? undefined).toBeGreaterThan(0);
      for (const contour of await contours.all()) {
        // Мʼяз, видимий з обох боків: інакше вибір поверне фігуру.
        const reset = page.getByRole("button", {
          name: `${label === "Шия" ? "Литки" : "Шия"}, показати деталі`,
          exact: true,
        });
        await reset.press("Enter");
        await expect(control).toHaveAttribute("aria-pressed", "false");
        await contour.scrollIntoViewIfNeeded();
        // SVG groups can enclose empty space. Take a point inside the
        // actual painted contour, without dispatching events directly.
        const point = await contour.evaluate((node) => {
          const path = node as SVGGeometryElement;
          const rect = path.getBoundingClientRect();
          const transform = path.getScreenCTM()?.inverse();
          if (!transform) return null;
          for (const y of [0.5, 0.3, 0.7, 0.15, 0.85]) {
            for (const x of [0.5, 0.3, 0.7, 0.15, 0.85]) {
              const screenPoint = new DOMPoint(
                rect.left + rect.width * x,
                rect.top + rect.height * y,
              );
              if (path.isPointInFill(screenPoint.matrixTransform(transform))) {
                return { x: screenPoint.x, y: screenPoint.y };
              }
            }
          }
          return null;
        });
        expect(point, label ?? undefined).not.toBeNull();
        if (!point) throw Error(`Missing contour point for ${label}`);

        if (hasTouch) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
        await expect(control).toHaveAttribute("aria-pressed", "true");
        await expect(chip).toHaveAttribute("aria-pressed", "true");
      }
    }
  }
});
