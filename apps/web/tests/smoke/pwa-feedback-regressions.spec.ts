import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

// CI живе в UTC: після київської півночі день пристрою інший, і картка витрат
// правильно називає дату замість «сьогодні».
test.use({ timezoneId: "Europe/Kyiv" });

test("@critical legal documents scroll inside the fixed PWA shell", async ({
  page,
}) => {
  await page.goto("/legal/privacy");

  const scroller = page.getByTestId("legal-scroll-container");
  await expect(scroller).toBeVisible();
  const metrics = await scroller.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
  await scroller.evaluate((element) => element.scrollTo({ top: 700 }));

  await expect
    .poll(() => scroller.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
});

test("@critical перша витрата переживає перезапуск PWA, згода зʼявляється після запису", async ({
  page,
}) => {
  await page.goto("/welcome");
  await expect(page).toHaveURL(/\/$/);
  const consent = page.getByTestId("analytics-consent-banner");
  const start = page.getByText("Почни з одного запису");
  await expect(start).toBeVisible();
  await expect(consent).toHaveCount(0);
  await page.getByRole("button", { name: "Приклад «Кава»" }).click();
  await page.getByLabel("Сума, ₴").fill("68,50");
  await page.getByRole("button", { name: "Записати витрату" }).click();
  await expect(page.getByText("Витрату записано")).toBeVisible();
  await expect(consent).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/$/);
  await expect(consent).toBeVisible();
  await expect(
    page.getByText("Витрати сьогодні", { exact: true }),
  ).toBeVisible();
  await expect(start).toHaveCount(0);
});

test("@critical module headers keep their canonical names after onboarding", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("hub_onboarding_done_v1", "1");
    window.localStorage.setItem(
      "hub_onboarding_vibes_v1",
      JSON.stringify(["finyk", "fizruk", "routine", "nutrition"]),
    );
  });

  const modules = [
    { path: "/?module=finyk", heading: "Фінік" },
    { path: "/?module=fizruk", heading: "Фізрук" },
    { path: "/?module=routine", heading: "Рутина" },
    { path: "/?module=nutrition", heading: "ЇЖА" },
  ] as const;

  for (const module of modules) {
    await page.goto(module.path, { waitUntil: "domcontentloaded" });
    await expect(
      page
        .getByTestId("module-header-title")
        .filter({ hasText: module.heading })
        .first(),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "На хаб",
        exact: true,
      })
      .first()
      .click();
    await expect(
      page.getByRole("navigation", { name: "Розділи хабу" }),
    ).toBeVisible();
  }
});
