import { test, expect, type Page } from "@playwright/test";
import { completeSignUp, waitForSignUpOutcome } from "./smokeEmailVerification";

// Новий браузер, заздалегідь надана згода для перевірки подій.
test.use({ storageState: { cookies: [], origins: [] } });
const FRESH_USER_LS: Record<string, string> = {
  "sergeant.analytics_consent_decision.v1": JSON.stringify({ v: "granted" }),
};

async function seedFreshUserLocalStorage(page: Page) {
  await page.addInitScript((entries: Record<string, string>) => {
    try {
      for (const [k, v] of Object.entries(entries)) {
        window.localStorage.setItem(k, v);
      }
    } catch {
      /* ignore */
    }
  }, FRESH_USER_LS);
}

type AnalyticsEvent = {
  eventName: string;
  payload: Record<string, unknown>;
  timestamp: string;
};

test("@critical перший запис на Головній і реєстрація", async ({ page }) => {
  await seedFreshUserLocalStorage(page);

  // Додаємо до звіту події консолі, якщо у буфері немає першого запису.
  const analyticsConsoleEvents: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "log" && msg.text().startsWith("[analytics]")) {
      analyticsConsoleEvents.push(msg.text());
    }
  });

  const nonce = crypto.randomUUID();
  const email = `smoke_${nonce}@example.com`;
  const password = `pw_${nonce}_long_enough`;

  await page.goto("/welcome", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await page.getByRole("button", { name: "Приклад «Кава»" }).click();
  const save = page.getByRole("button", { name: "Записати витрату" });
  await expect(save).toBeDisabled();
  await page.getByLabel("Сума, ₴").fill("68,50");
  await save.click();
  await expect(page.getByText("Витрату записано")).toBeVisible();
  await expect(page.getByText("Почни з одного запису")).toHaveCount(0);
  await expect(page.getByTestId("analytics-consent-banner")).toHaveCount(0);
  const entries = await page.evaluate(() =>
    (
      (window as Window & { __hubAnalytics?: AnalyticsEvent[] })
        .__hubAnalytics ?? []
    ).filter((event) => event.eventName === "first_real_entry"),
  );
  expect(entries, analyticsConsoleEvents.join("\n")).toHaveLength(1);
  await page.getByRole("button", { name: "Скасувати запис" }).click();
  await expect(page.getByText("Витрату записано")).toHaveCount(0);
  await expect(page.getByText("Почни з одного запису")).toBeVisible();
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "Немає акаунту? Зареєструватися" })
    .click();
  await page.fill("#auth-name", "Smoke Founder");
  await page.fill("#auth-email", email);
  await page.fill("#auth-password", password);
  await page.getByRole("button", { name: "Зареєструватися" }).click();

  // Verification starts a new document. The ring buffer may restore older events.
  const signupEvents = () =>
    page.evaluate(() => {
      const w = window as Window & { __hubAnalytics?: AnalyticsEvent[] };
      return (w.__hubAnalytics ?? [])
        .filter(
          (e) =>
            e.eventName === "signup_completed" ||
            e.eventName === "signup_email_pending",
        )
        .map(({ eventName, payload }) => ({ eventName, payload }));
    });
  if ((await waitForSignUpOutcome(page)) === "check-email") {
    // Opaque registration replies must never count as a confirmed signup.
    expect(await signupEvents()).toEqual([
      { eventName: "signup_email_pending", payload: {} },
    ]);
  }
  await completeSignUp(page, email);
  // The callback must resolve a live profile before this event is emitted.
  await expect
    .poll(
      async () =>
        (await signupEvents()).filter(
          (e) => e.eventName === "signup_completed",
        ),
      { timeout: 15000 },
    )
    .toEqual([{ eventName: "signup_completed", payload: { method: "email" } }]);
  await page.goto("/welcome", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL((url) => {
    return url.pathname === "/" || url.pathname === "";
  });
  await expect(
    page.getByRole("button", { name: "Почати з усіма" }),
  ).toHaveCount(0);
});
