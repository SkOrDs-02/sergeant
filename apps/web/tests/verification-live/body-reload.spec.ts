// Status: Active. Перевіряємо саме момент показу підтвердження запису.
import { expect, test } from "@playwright/test";
import { goto, reload } from "../utils/liveJourneyHelpers";
import { seedFTUX } from "../utils/seedFTUX";

for (const withNote of [false, true]) {
  test(`Журнал тіла після негайного reload ${withNote ? "з нотаткою" : "без нотатки"}`, async ({
    page,
    baseURL,
  }) => {
    expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
    await seedFTUX(page, "post-ftux");
    await goto(page, "/fizruk/body");
    await page.getByLabel("Вага (кг)").fill("81.2");
    await page.getByLabel("Сон (год)").fill("7.5");
    if (withNote) {
      await page.getByRole("button", { name: "Додати нотатку" }).click();
      await page.getByPlaceholder(/Як почуваєшся сьогодні/).fill("Контроль");
    }
    await page.getByRole("button", { name: "Записати" }).click();
    await expect(page.getByText(/Записано/).first()).toBeVisible();
    await reload(page);
    await page.getByRole("button", { name: /^Журнал/ }).click();
    await expect(
      page.getByRole("button", { name: /81,2 кг.*7,5 год/ }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Частина записів не збереглась/)).toHaveCount(
      0,
    );
  });
}
