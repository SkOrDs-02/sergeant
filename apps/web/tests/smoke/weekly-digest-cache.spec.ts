// Status: Active
import { expect, test } from "@playwright/test";
import { digestStorageKey } from "@sergeant/shared";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@extended звіт тижня показує збережений текст із частково пошкодженого кешу", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.clock.setFixedTime(new Date("2026-12-30T12:00:00.000Z"));
  const weekKey = "2026-12-28";
  const summary = "На продукти витрачено 700 гривень.";
  const tip = "Залиш резерв на наступний тиждень.";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", {
    extra: {
      [digestStorageKey(weekKey)]: JSON.stringify({
        weekKey,
        generatedAt: "broken",
        finyk: { summary, recommendations: [null, { text: "legacy" }] },
        overallRecommendations: [tip, { text: "legacy" }, null],
      }),
    },
  });
  const errors = await collectPageErrors(page);

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /^Порада Сержанта і звіт тижня/ })
    .click();
  await page.getByRole("button", { name: /^Звіт тижня/ }).click();

  await expect(page.getByText(summary, { exact: true })).toBeVisible();
  await expect(page.getByText(tip, { exact: true })).toBeVisible();
  await expect(page.getByText(/Invalid Date/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

const previousDigest = {
  weekKey: "2026-12-21",
  generatedAt: "2026-12-29T08:00:00.000Z",
  fizruk: {
    summary: "Минулого тижня виконано три тренування.",
    recommendations: [],
  },
  overallRecommendations: [],
};

const currentDigest = {
  weekKey: "2026-12-28",
  generatedAt: "2026-12-30T07:00:00.000Z",
  fizruk: {
    summary: "Цього тижня виконано одне тренування.",
    recommendations: [],
  },
  overallRecommendations: [],
};

for (const { title, digests, expected } of [
  {
    title: "відкриває свіжий звіт за минулий тиждень",
    digests: [previousDigest],
    expected: previousDigest,
  },
  {
    title: "відкриває поточний звіт, коли в кеші є обидва тижні",
    digests: [previousDigest, currentDigest],
    expected: currentDigest,
  },
]) {
  test(`@extended звіт тижня ${title}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.clock.setFixedTime(new Date("2026-12-30T08:00:00.000Z"));
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux", {
      extra: Object.fromEntries(
        digests.map((digest) => [
          digestStorageKey(digest.weekKey),
          JSON.stringify(digest),
        ]),
      ),
    });
    const errors = await collectPageErrors(page);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: /^Порада Сержанта і звіт тижня/ })
      .click();
    await page.getByRole("button", { name: /^Звіт тижня/ }).click();

    await expect(
      page.getByText(expected.fizruk.summary, { exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
}
