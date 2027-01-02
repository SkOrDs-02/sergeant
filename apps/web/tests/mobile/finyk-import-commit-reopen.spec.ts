// Status: Active
import { expect, test } from "@playwright/test";
import { applyScenario } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test("завершення запису старої виписки не підміняє новий імпорт", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await applyScenario(page, "finyk-month", "/finyk/transactions");

  await page
    .context()
    .route("**/finyk/import/statement/preview", async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fallback();
      const { file_name } = request.postDataJSON() as { file_name: string };
      await route.fulfill({
        headers: {
          "access-control-allow-origin": request.headers()["origin"] ?? "",
          "access-control-allow-credentials": "true",
        },
        json: {
          profile: "privat24",
          needsMapping: false,
          rows: [
            {
              date: "2026-08-01",
              amountKopiykas: 25000,
              direction: "expense",
              description:
                file_name === "old.csv" ? "Стара виписка" : "Нова виписка",
            },
          ],
          skipped: [],
        },
      });
    });
  let releaseCommit = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseCommit = resolve;
  });
  await page.context().route("**/finyk/import/commit", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fallback();
    const { rows } = request.postDataJSON() as {
      rows: { description: string }[];
    };
    const isOld = rows[0]?.description === "Стара виписка";
    if (isOld) await gate;
    await route.fulfill({
      headers: {
        "access-control-allow-origin": request.headers()["origin"] ?? "",
        "access-control-allow-credentials": "true",
      },
      json: {
        batchId: isOld ? 81 : 82,
        created: 1,
        linked: 0,
        skipped: { monoMatched: 0, duplicate: 0 },
        rows: [{ id: isOld ? "imp1:old" : "imp1:new", status: "created" }],
      },
    });
  });

  const open = page.getByRole("button", { name: "Імпорт документів" });
  const picker = page.getByLabel("Завантажити виписку файлом");
  const importButton = page.getByRole("button", { name: "Імпортувати" });
  const description = page.getByRole("textbox", { name: "Опис" });
  const oldCommitSent = page.waitForRequest(
    (request) =>
      request.url().endsWith("/import/commit") && request.method() === "POST",
  );
  await open.click();
  await picker.setInputFiles({
    name: "old.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,amount\n01.08.2026,-250"),
  });
  await expect(description).toHaveValue("Стара виписка");
  await importButton.click();
  await oldCommitSent;
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Закрити" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await open.click();
  await picker.setInputFiles({
    name: "new.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,amount\n01.08.2026,-250"),
  });
  await expect(description).toHaveValue("Нова виписка");
  await importButton.click();
  await expect(page.getByText("Створено: 1")).toBeVisible();
  const oldFinished = page.waitForEvent("requestfinished", {
    predicate: (request) =>
      request.url().endsWith("/import/commit") &&
      request.postData()?.includes("Стара виписка") === true,
  });
  releaseCommit();
  await oldFinished;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect(page.getByText("Створено: 1")).toBeVisible();
  await expect(page.getByText("Створено: 2")).toHaveCount(0);
});
