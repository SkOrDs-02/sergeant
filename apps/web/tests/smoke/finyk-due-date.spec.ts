// Status: Active
import { expect, test } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

const cases = [
  {
    kind: "борг",
    add: "Додати борг: я винен",
    dialog: "Новий борг",
    name: "Борг за ремонт",
    nameLabel: "Назва боргу (кредит, позика)",
    amountLabel: "Початкова сума боргу у гривнях",
    dateLabel: "Дата погашення",
    invalid: "2100-01-02",
    valid: "2100-01-01",
  },
  {
    kind: "дебіторка",
    add: "Додати борг: мені винні",
    dialog: "Новий актив",
    name: "Повернення за квитки",
    nameLabel: "Імʼя або назва боржника",
    amountLabel: "Сума у гривнях",
    dateLabel: "Дата повернення",
    invalid: "1969-12-31",
    valid: "1970-01-01",
  },
];

for (const fixture of cases) {
  test(`@extended ${fixture.kind} зберігається після виправлення дати`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux", {
      extra: { finyk_manual_only_v1: "1" },
    });
    await page.goto("/finyk/assets", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "finyk");
    await page.getByRole("button", { name: fixture.add, exact: true }).click();

    const row = page.getByRole("article", { name: fixture.name, exact: true });
    const form = page.getByRole("dialog", {
      name: fixture.dialog,
      exact: true,
    });
    await form
      .getByLabel(fixture.nameLabel, { exact: true })
      .fill(fixture.name);
    await form.getByLabel(fixture.amountLabel, { exact: true }).fill("1000");
    const date = form.getByLabel(fixture.dateLabel, { exact: true });
    const submit = form.getByRole("button", { name: "Додати", exact: true });

    await date.fill(fixture.invalid);
    await expect(submit).toBeDisabled();
    await expect(
      form
        .getByRole("alert")
        .filter({ hasText: "Дата поза допустимим діапазоном." }),
    ).toBeVisible();
    await expect(row).toHaveCount(0);

    await date.fill(fixture.valid);
    await expect(submit).toBeEnabled();
    await waitForSqliteRefreshAfter(page, "finyk", () => submit.click());
    await expect(form).toBeHidden();
    await expect(row).toBeVisible();

    for (const expectedDate of [fixture.valid, ""]) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForInitialSqliteRefresh(page, "finyk");
      await row
        .getByRole("button", { name: new RegExp("^" + fixture.name) })
        .click();
      await row
        .getByRole("button", {
          name: `Редагувати ${fixture.name}`,
          exact: true,
        })
        .click();
      const editor = page.getByRole("dialog", {
        name: fixture.name,
        exact: true,
      });
      const editingDate = editor.getByLabel(fixture.dateLabel, { exact: true });
      await expect(editingDate).toHaveValue(expectedDate);

      if (expectedDate !== "") {
        await editingDate.fill("");
        await waitForSqliteRefreshAfter(page, "finyk", () =>
          editor.getByRole("button", { name: "Зберегти", exact: true }).click(),
        );
        await expect(editor).toBeHidden();
      }
    }
  });
}
