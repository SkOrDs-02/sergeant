import { expect, test } from "@playwright/test";

import { seedFTUX } from "../utils/seedFTUX";

async function documentScrollTop(page: import("@playwright/test").Page) {
  return page.evaluate(
    () =>
      window.scrollY ||
      document.scrollingElement?.scrollTop ||
      document.documentElement.scrollTop,
  );
}

test("@critical пропуск входу повертає гостя до першого запису", async ({
  page,
}) => {
  await seedFTUX(page, "cold");
  await page.goto("/welcome");

  const authCta = page.getByRole("button", {
    name: "Профіль",
  });
  await expect(authCta).toBeVisible();
  await expect.poll(() => documentScrollTop(page)).toBe(0);

  await authCta.tap();

  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(
    page.getByRole("heading", { name: "Вхід в акаунт" }),
  ).toBeVisible();
  await expect.poll(() => documentScrollTop(page)).toBe(0);

  await page.getByRole("button", { name: "Поки що пропустити" }).tap();
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await expect(
    page.getByRole("heading", { name: "Почни з одного запису" }),
  ).toBeVisible();
  await expect(page.getByTestId("analytics-consent-banner")).toHaveCount(0);
  await expect(authCta).toBeVisible();
  await expect.poll(() => documentScrollTop(page)).toBe(0);
});

test("settings privacy hash scroll keeps the Hub shell pinned", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.goto("/?tab=settings#settings-privacy");

  await expect(
    page.getByRole("tablist", { name: "Групи налаштувань" }),
  ).toBeVisible();
  await expect.poll(() => documentScrollTop(page)).toBe(0);

  const nav = page.getByRole("navigation", { name: "Розділи хабу" });
  await expect(nav).toBeVisible();
  const geometry = await nav.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const root = document.querySelector<HTMLElement>("#root");
    const rootRect = root?.getBoundingClientRect();
    const underlay = getComputedStyle(element, "::before");
    const apron = getComputedStyle(element, "::after");
    return {
      height: rect.height,
      navBottomGap: (rootRect?.bottom ?? window.innerHeight) - rect.bottom,
      rootBottomGap: window.innerHeight - (rootRect?.bottom ?? 0),
      rootPosition: root ? getComputedStyle(root).position : null,
      underlayContent: underlay.content,
      apronContent: apron.content,
    };
  });

  expect(geometry.height).toBeLessThan(140);
  expect(Math.abs(geometry.navBottomGap)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.rootBottomGap)).toBeLessThanOrEqual(1);
  expect(geometry.rootPosition).not.toBe("fixed");
  expect(["none", "normal"]).toContain(geometry.underlayContent);
  expect(["none", "normal"]).toContain(geometry.apronContent);
});
