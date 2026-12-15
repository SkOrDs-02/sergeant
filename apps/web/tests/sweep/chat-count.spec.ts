// Status: Active. Локальна браузерна перевірка лічильника бесід.
import { expect, test } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";

test.use({ serviceWorkers: "block" });

test("new chat increments session count even in an empty conversation", async ({
  page,
  baseURL,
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
  await page.goto("/chat");
  const details = page.getByRole("button", {
    name: "Деталі Сержанта",
    exact: true,
  });
  const count = page.getByText(/^Усі бесіди \(\d+\)$/);
  await details.click({ timeout: 6000 });
  const initial = Number((await count.innerText()).match(/\d+/)?.[0]);
  await page.keyboard.press("Escape");
  await expect(count).toBeHidden();
  await page.getByRole("button", { name: "Нова бесіда" }).click();
  await details.click({ timeout: 6000 });
  await expect(count).toHaveText("Усі бесіди (" + (initial + 1) + ")");
  const history = page.getByRole("dialog", { name: "Історія чатів" });
  await count.click();
  await history
    .getByRole("button", { name: "Нова бесіда", exact: true })
    .click();
  await expect(history).toBeHidden();
  await details.click();
  await expect(count).toHaveText(`Усі бесіди (${initial + 2})`);
  await count.click();
  const remove = history.getByRole("button", { name: /^Видалити бесіду / });
  await expect(remove).toHaveCount(initial + 2);
  await remove.first().click();
  await expect(remove).toHaveCount(initial + 1);
  await history.getByRole("button", { name: "Закрити список бесід" }).click();
  await expect(history).toBeHidden();
  await details.click();
  await expect(count).toHaveText(`Усі бесіди (${initial + 1})`);
});
