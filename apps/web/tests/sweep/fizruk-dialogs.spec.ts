// Status: Active. Локальна перевірка вкладеного вибору заняття у Фізруку.
import { expect, test } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";
import { seedRichBackup } from "../utils/richBackup";

test.use({ serviceWorkers: "block" });

for (const profile of ["fresh", "rich"]) {
  test(
    profile +
      " profile closes the nested activity picker before the workout form",
    async ({ page, baseURL }) => {
      test.skip(
        profile === "rich" && process.env["SWEEP_RICH"] !== "1",
        "Імпорт копії потребує Vite dev",
      );
      test.setTimeout(300_000);
      if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") {
        throw Error("Local preview required");
      }
      await page.context().route("**/*", (route) => {
        const url = new URL(route.request().url());
        return url.origin === baseURL && !url.pathname.startsWith("/api/")
          ? route.continue()
          : route.abort();
      });
      await mockApi(page);
      await seedFTUX(page, "post-ftux");

      if (profile === "rich") {
        const seeded = await seedRichBackup(page);
        expect(
          seeded.ok,
          `rich account seed failed at ${seeded.stage}: ${seeded.detail}`,
        ).toBe(true);
      }

      await page.goto("/fizruk/workouts");
      await page.getByRole("button", { name: "Записати проведене" }).click();
      const parent = page.getByRole("dialog").first();
      await expect(parent).toBeVisible();

      await parent
        .getByRole("button", { name: "Заняття", exact: true })
        .click();
      const dialogs = page.getByRole("dialog");
      await expect(dialogs).toHaveCount(2);
      await expect(dialogs.last()).toBeVisible();

      await dialogs.last().getByRole("button", { name: "Закрити" }).click();
      await expect(dialogs).toHaveCount(1);
      await expect(parent).toBeVisible();

      await parent
        .getByRole("button", { name: "Заняття", exact: true })
        .click();
      await expect(dialogs).toHaveCount(2);
      await page.keyboard.press("Escape");
      await expect(dialogs).toHaveCount(1);
      await expect(
        parent.getByRole("button", { name: "Заняття", exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialogs).toHaveCount(0);
    },
  );
}
