// Status: Active. Один синтетичний акаунт на сценарій і рушій. Лише на одноразовій локальній БД.
import { randomUUID } from "node:crypto";
import { expect, type Page, type BrowserContext } from "@playwright/test";

async function prepare(ctx: BrowserContext, origin: string) {
  await ctx.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
}

export async function signUpLocal(page: Page, baseURL: string | undefined) {
  const origin = new URL(baseURL!).origin;
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const credentials = {
    email: "qa-" + randomUUID() + "@example.com",
    password: randomUUID(),
  };
  async function signUp(p: Page) {
    const send = () =>
      p.request.post(origin + "/api/auth/sign-up/email", {
        data: { ...credentials, name: "QA" },
        headers: { Origin: origin },
        maxRedirects: 0,
      });
    let result = await send();
    if (result.status() === 429) {
      const seconds = Number(result.headers()["retry-after"] ?? 60);
      if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 60) {
        await new Promise((resolve) =>
          setTimeout(resolve, (seconds + 1) * 1000),
        );
        result = await send();
      }
    }
    expect(result.status()).toBe(200);
  }
  await prepare(page.context(), origin);
  await signUp(page);
}
