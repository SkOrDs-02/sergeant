// Status: Active
import { expect, test } from "@playwright/test";
import { billingStatus } from "../fixtures/worlds";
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

test("запізнілий скрін не підміняє нову виписку після повторного відкриття", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.addInitScript(() => {
    localStorage.setItem("sergeant.finyk.bankPrivacyAck.v1", "true");
  });
  await applyScenario(page, "finyk-month", "/finyk/transactions");

  const billing = billingStatus();
  await page.context().route("**/billing/status", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fallback();
    await route.fulfill({
      headers: {
        "access-control-allow-origin": request.headers()["origin"] ?? "",
        "access-control-allow-credentials": "true",
      },
      json: {
        ...billing,
        access: {
          ...billing.access,
          features: { ...billing.access.features, "ai.finykVision": true },
        },
      },
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });

  let releaseScreenshot = () => {};
  const screenshotGate = new Promise<void>((resolve) => {
    releaseScreenshot = resolve;
  });
  const row = {
    date: "2026-08-01",
    amountKopiykas: 25000,
    direction: "expense",
  };
  await page
    .context()
    .route("**/finyk/import/screenshot/analyze", async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fallback();
      await screenshotGate;
      await route.fulfill({
        headers: {
          "access-control-allow-origin": request.headers()["origin"] ?? "",
          "access-control-allow-credentials": "true",
        },
        json: {
          draft: {
            docType: "bank_screenshot",
            bank: "mono",
            rows: [{ ...row, description: "Старий скрін", confidence: 0.9 }],
          },
        },
      });
    });
  await page
    .context()
    .route("**/finyk/import/statement/preview", async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fallback();
      await route.fulfill({
        headers: {
          "access-control-allow-origin": request.headers()["origin"] ?? "",
          "access-control-allow-credentials": "true",
        },
        json: {
          profile: "privat24",
          needsMapping: false,
          rows: [{ ...row, description: "Нова виписка" }],
          skipped: [],
        },
      });
    });

  const imageBase64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 48;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#15362b";
    ctx.fillRect(0, 0, 48, 48);
    ctx.fillStyle = "#fff";
    ctx.fillRect(8, 8, 32, 8);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const openImport = page.getByRole("button", { name: "Імпорт документів" });
  await openImport.click();
  const oldRequest = page.waitForRequest(
    (request) =>
      request.url().endsWith("/import/screenshot/analyze") &&
      request.method() === "POST",
  );
  await page.getByLabel("Завантажити скрін банкінгу").setInputFiles({
    name: "old.png",
    mimeType: "image/png",
    buffer: Buffer.from(imageBase64, "base64"),
  });
  await oldRequest;
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Закрити" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openImport.click();
  await page.getByLabel("Завантажити виписку файлом").setInputFiles({
    name: "new.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("date,amount\n01.08.2026,-250"),
  });
  const description = page.getByRole("textbox", { name: "Опис" });
  await expect(description).toHaveValue("Нова виписка");
  const finished = page.waitForEvent("requestfinished", {
    predicate: (request) =>
      request.url().endsWith("/import/screenshot/analyze") &&
      request.method() === "POST",
  });
  releaseScreenshot();
  await finished;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect(description).toHaveValue("Нова виписка");
});
