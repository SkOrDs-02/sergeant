// Status: Active

import { expect, test } from "@playwright/test";
import {
  ImportStatementPreviewRequestSchema,
  ImportStatementPreviewResponseSchema,
} from "@sergeant/shared";
import { makeXlsx } from "@sergeant/tabular-import/__fixtures__/makeXlsx";
import { xlsxToGrid } from "@sergeant/tabular-import/xlsxGrid";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

const cases = [
  { calendar: 1900, serial: 46250, workbookProperties: "" },
  {
    calendar: 1904,
    serial: 44788,
    workbookProperties: '<workbookPr date1904="1"/>',
  },
];

for (const { calendar, serial, workbookProperties } of cases) {
  test(`@extended finyk: XLSX preview preserves the calendar date and amount in a ${calendar} workbook`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const fileName = `statement-${calendar}.xlsx`;
    const workbook = makeXlsx({
      workbookProperties,
      sharedStrings: ["When", "What", "How much", "Повернення за квитки"],
      rows: [
        [
          { kind: "shared", index: 0 },
          { kind: "shared", index: 1 },
          { kind: "shared", index: 2 },
        ],
        [
          { kind: "date", serial },
          { kind: "shared", index: 3 },
          { kind: "number", value: 46250 },
        ],
      ],
    });
    const errors = await collectPageErrors(page);
    await installWorld(page, { ...getWorld("empty"), user: QA_USER });
    await seedFTUX(page, "post-ftux", {
      extra: {
        finyk_manual_only_v1: "1",
        [`hub_anon_migration_deferred_v1:${QA_USER.id}`]: "1",
      },
    });

    let previewRequests = 0;
    await page.route(/\/finyk\/import\/statement\/preview$/, async (route) => {
      const preview = route.request();
      if (preview.method() === "OPTIONS") return route.fallback();
      expect(preview.method()).toBe("POST");
      const origin = preview.headers()["origin"];
      const headers = origin
        ? {
            "access-control-allow-origin": origin,
            "access-control-allow-credentials": "true",
          }
        : {};
      const request = ImportStatementPreviewRequestSchema.parse(
        preview.postDataJSON(),
      );
      expect(request.file_name).toBe(fileName);
      const uploadedFile = request.file_base64;
      if (!uploadedFile)
        throw new Error("Statement preview did not upload XLSX bytes");
      expect(uploadedFile).toBe(workbook.toString("base64"));
      previewRequests++;

      // Both responses use values produced by the parser from the uploaded bytes.
      const [columnNames, ...sampleRows] = xlsxToGrid(
        Buffer.from(uploadedFile, "base64"),
      );
      if (!request.mapping) {
        await route.fulfill({
          headers,
          json: ImportStatementPreviewResponseSchema.parse({
            profile: null,
            needsMapping: true,
            headers: columnNames,
            sampleRows,
            rows: [],
            skipped: [],
          }),
        });
        return;
      }

      expect(request.mapping).toMatchObject({
        dateCol: "When",
        descriptionCol: "What",
        amountCol: "How much",
      });
      const [date, description, amount] = sampleRows[0] ?? [];
      await route.fulfill({
        headers,
        json: ImportStatementPreviewResponseSchema.parse({
          profile: "custom",
          needsMapping: false,
          rows: [
            {
              date,
              amountKopiykas: Number(amount) * 100,
              direction: "income",
              description,
              occurrenceIndex: 0,
            },
          ],
          skipped: [],
        }),
      });
    });

    await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: "Операції", exact: true }),
    ).toBeVisible({ timeout: 25_000 });
    await page.getByRole("button", { name: "Додати", exact: true }).click();
    await page.getByRole("button", { name: /^Документи/ }).click();

    const upload = page.getByRole("dialog", { name: "Додати документи" });
    const picker = upload.getByLabel("Завантажити виписку файлом");
    await expect(picker).toHaveAttribute("accept", /\.xlsx/);
    await picker.setInputFiles({
      name: fileName,
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: workbook,
    });

    const mapper = page.getByRole("dialog", { name: "Налаштуй колонки" });
    await expect(mapper.getByRole("columnheader")).toHaveText([
      "When",
      "What",
      "How much",
    ]);
    await expect(mapper.getByRole("cell")).toHaveText([
      "2026-08-16",
      "Повернення за квитки",
      "46250",
    ]);
    await mapper.getByLabel("Колонка дати").selectOption("When");
    await mapper
      .getByLabel("Колонка опису", { exact: true })
      .selectOption("What");
    await mapper
      .getByLabel("Колонка суми або витрат (дебет)")
      .selectOption("How much");
    await mapper.getByRole("button", { name: "Продовжити" }).click();

    const review = page.getByRole("dialog", { name: "Перевір рядки" });
    await expect(review.getByText("2026-08-16", { exact: true })).toBeVisible();
    await expect(review.getByRole("textbox", { name: "Опис" })).toHaveValue(
      "Повернення за квитки",
    );
    await expect(review.getByRole("textbox", { name: "Сума" })).toHaveValue(
      "46\u00a0250",
    );
    await expect(
      review.getByRole("button", { name: /^Напрям: надходження/ }),
    ).toBeVisible();
    expect(previewRequests).toBe(2);
    expect(errors, "Uncaught page errors").toEqual([]);
  });
}
