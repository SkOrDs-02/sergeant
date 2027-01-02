// Status: Active

import { expect, test } from "@playwright/test";
import {
  ImportStatementPreviewRequestSchema,
  ImportStatementPreviewResponseSchema,
} from "@sergeant/shared";
import {
  makeXlsx,
  makeZip,
} from "@sergeant/tabular-import/__fixtures__/makeXlsx";
import { xlsxToGrid } from "@sergeant/tabular-import/xlsxGrid";
import { readZip } from "@sergeant/tabular-import/zipReader";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

function makeStatement() {
  const serial = 46250;
  const workbook = readZip(
    makeXlsx({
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
          { kind: "number", value: serial },
        ],
      ],
    }),
  );
  return makeZip(
    workbook.names().map((name) => ({
      name,
      data:
        name === "xl/styles.xml"
          ? Buffer.from(
              '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
                '<cellXfs count="2"><xf/><xf numFmtId="14"/></cellXfs></styleSheet>',
            )
          : workbook.get(name)!,
    })),
  );
}

test("finyk: XLSX preview distinguishes the date style from the same numeric amount", async ({
  page,
}) => {
  const fileName = "statement-cell-styles.xlsx";
  const workbook = makeStatement();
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
    expect(route.request().method()).toBe("POST");
    const request = ImportStatementPreviewRequestSchema.parse(
      route.request().postDataJSON(),
    );
    expect(request.file_name).toBe(fileName);
    expect(request.file_base64).toBe(workbook.toString("base64"));
    previewRequests++;

    // Exercise the production XLSX grid parser with the bytes uploaded by the
    // browser. Only the HTTP response and the server's mapped row are fixtures.
    if (!request.mapping) {
      const [headers, ...sampleRows] = xlsxToGrid(
        Buffer.from(request.file_base64!, "base64"),
      );
      await route.fulfill({
        json: ImportStatementPreviewResponseSchema.parse({
          profile: null,
          needsMapping: true,
          headers,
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
    await route.fulfill({
      json: ImportStatementPreviewResponseSchema.parse({
        profile: "custom",
        needsMapping: false,
        rows: [
          {
            date: "2026-08-16",
            amountKopiykas: 4_625_000,
            direction: "income",
            description: "Повернення за квитки",
            occurrenceIndex: 0,
          },
        ],
        skipped: [],
      }),
    });
  });

  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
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
