// Status: Active
import { expect, test, type Page } from "@playwright/test";

import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

async function uploadStatement(page: Page, csv: string) {
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/transactions");
  await waitForInitialSqliteRefresh(page, "finyk");

  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Документи/ })
    .click();

  const upload = page.getByRole("dialog", { name: "Додати документи" });
  await upload.getByLabel("Завантажити виписку файлом").setInputFiles({
    name: "short-statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });
  return page.getByRole("dialog", { name: "Налаштуй колонки" });
}

test("finyk: коротка CSV-виписка з комами в сумі й описі зберігає колонки", async ({
  page,
}) => {
  const description = "Продукти: молоко, хліб, яблука, сир, олія, яйця, чай";
  const csv = `Дата;Сума;Опис\r\n16.08.2026;-340,50;${description}`;
  const mapper = await uploadStatement(page, csv);

  await expect(mapper.getByRole("columnheader")).toHaveText([
    "Дата",
    "Сума",
    "Опис",
  ]);
  await expect(mapper.getByRole("cell")).toHaveText([
    "16.08.2026",
    "-340,50",
    description,
  ]);
  await mapper.getByRole("button", { name: "Продовжити" }).click();

  const review = page.getByRole("dialog", { name: "Перевір рядки" });
  await expect(review.getByRole("textbox", { name: "Опис" })).toHaveValue(
    description,
  );
  await expect(review.getByRole("textbox", { name: "Сума" })).toHaveValue(
    "340.5",
  );
  await expect(
    review.getByRole("button", { name: /^Напрям: витрата/ }),
  ).toBeVisible();
});

test("finyk: усічені клітинки і службова примітка не псують імпорт дебету й кредиту", async ({
  page,
}) => {
  const csv = [
    "Дата;Опис;Дебет;Кредит;Примітка",
    "21.09.2026;Кава;120,50",
    ";;;;Підсумок за період",
    "22.09.2026;Повернення;;75,50;",
  ].join("\r\n");
  const mapper = await uploadStatement(page, csv);
  await mapper
    .getByLabel("Колонка суми або витрат (дебет)")
    .selectOption("Дебет");
  await mapper
    .getByLabel("Колонка надходжень (кредит), якщо окрема")
    .selectOption("Кредит");
  await mapper
    .getByLabel("Колонка опису", { exact: true })
    .selectOption("Опис");

  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.request().method() === "POST" &&
        new URL(candidate.url()).pathname.endsWith(
          "/finyk/import/statement/preview",
        ),
    ),
    mapper.getByRole("button", { name: "Продовжити" }).click(),
  ]);
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    profile: "custom",
    skipped: [{ line: 3, reason: "empty" }],
  });

  const review = page.getByRole("dialog", { name: "Перевір рядки" });
  await expect(
    review.getByText("Пропущено з файлу: 1: порожній рядок.", { exact: true }),
  ).toBeVisible();
  const rows = review.getByRole("listitem").filter({
    has: page.getByRole("textbox", { name: "Опис", exact: true }),
  });
  await expect(rows).toHaveCount(2);
  const expense = rows.nth(0);
  await expect(expense.getByRole("textbox", { name: "Опис" })).toHaveValue(
    "Кава",
  );
  await expect(expense.getByRole("textbox", { name: "Сума" })).toHaveValue(
    "120.5",
  );
  await expect(
    expense.getByRole("button", { name: /^Напрям: витрата/ }),
  ).toBeVisible();
  const income = rows.nth(1);
  await expect(income.getByRole("textbox", { name: "Опис" })).toHaveValue(
    "Повернення",
  );
  await expect(income.getByRole("textbox", { name: "Сума" })).toHaveValue(
    "75.5",
  );
  await expect(
    income.getByRole("button", { name: /^Напрям: надходження/ }),
  ).toBeVisible();
});
