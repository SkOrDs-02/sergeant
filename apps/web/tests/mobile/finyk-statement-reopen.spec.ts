// Status: Active
import { expect, test } from "@playwright/test";
import { applyScenario } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test("закрита під час читання виписка не надсилається після повторного відкриття", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      const bytes = await read.call(this);
      if (this.name === "old.csv") {
        await new Promise<void>((resolve) => {
          window.addEventListener("release-old-statement", () => resolve(), {
            once: true,
          });
          document.documentElement.dataset.statementRead = "waiting";
        });
      }
      return bytes;
    };
  });
  await applyScenario(page, "finyk-month", "/finyk/transactions");

  const sentFiles: string[] = [];
  await page
    .context()
    .route("**/finyk/import/statement/preview", async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fallback();
      const { file_name } = request.postDataJSON() as { file_name: string };
      sentFiles.push(file_name);
      await route.fulfill({
        headers: {
          "access-control-allow-origin": request.headers()["origin"] ?? "",
          "access-control-allow-credentials": "true",
        },
        json: {
          profile: "mono",
          needsMapping: false,
          rows: [
            {
              date: "2026-08-01",
              amountKopiykas: 25000,
              direction: "expense",
              description:
                file_name === "new.csv" ? "Нова виписка" : "Стара виписка",
            },
          ],
          skipped: [],
        },
      });
    });

  const openImport = page.getByRole("button", { name: "Імпорт документів" });
  const filePicker = page.getByLabel("Завантажити виписку файлом");
  await openImport.click();
  await filePicker.setInputFiles({
    name: "old.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,amount\n01.08.2026,-250"),
  });
  await expect(page.locator("html")).toHaveAttribute(
    "data-statement-read",
    "waiting",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Закрити" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openImport.click();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("release-old-statement")),
  );

  await filePicker.setInputFiles({
    name: "new.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,amount\n01.08.2026,-250"),
  });
  await expect(page.getByRole("textbox", { name: "Опис" })).toHaveValue(
    "Нова виписка",
  );
  expect(sentFiles).toEqual(["new.csv"]);
});
