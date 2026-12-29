// Status: Active

import { expect, test } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForServiceWorkerActivated } from "../utils/serviceWorker";

test.use({ storageState: { cookies: [], origins: [] } });

test("@extended скидання файлів показує помилку воркера і дозволяє повторити", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/?tab=settings#settings-pwa", {
    waitUntil: "domcontentloaded",
  });
  expect(await waitForServiceWorkerActivated(page)).toBe("controlling");
  const reset = page.getByRole("button", {
    name: "Скинути файли застосунку",
    exact: true,
  });
  await expect(reset).toBeEnabled({ timeout: 20_000 });

  const responseCount = await page.evaluateHandle(() => {
    let requests = 0;
    const controller = navigator.serviceWorker.controller;
    if (!controller) throw new Error("Service worker is not controlling");
    const post = controller.postMessage.bind(controller);
    controller.postMessage = new Proxy(post, {
      apply(target, receiver, args) {
        const [message] = args as [
          { type?: string; data?: { requestId?: string; scope?: string } },
        ];
        if (
          message.type !== "CLEAR_SW_CACHES" ||
          message.data?.scope !== "all"
        ) {
          return Reflect.apply(target, receiver, args);
        }
        requests += 1;
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "CLEAR_SW_CACHES_RESULT",
              requestId: message.data.requestId,
              result: { ok: false, error: "CacheStorage unavailable" },
            },
          }),
        );
      },
    });
    return () => requests;
  });

  await reset.click();
  await page
    .getByRole("button", { name: "Скинути та перезавантажити", exact: true })
    .click();
  await expect(
    page.getByText("Не вдалося скинути файли застосунку"),
  ).toBeVisible();
  await expect(reset).toBeEnabled();
  await page.getByRole("button", { name: "Повторити", exact: true }).click();
  await expect.poll(() => responseCount.evaluate((count) => count())).toBe(2);
  expect(await waitForServiceWorkerActivated(page)).toBe("controlling");
});

test("@extended очищення кешу користувача зберігає прекеш застосунку", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  expect(await waitForServiceWorkerActivated(page)).toBe("controlling");

  const cleanup = await page.evaluate(async () => {
    const worker = navigator.serviceWorker.controller;
    if (!worker) throw new Error("Service worker is not controlling");

    const id = crypto.randomUUID();
    const userCache = "api-cache-v-e2e-" + id;
    const foreignCache = "unrelated-e2e-" + id;
    const cacheKey = "/e2e-cache-entry-" + id;
    const precacheNames = (await caches.keys()).filter((name) =>
      name.startsWith("workbox-precache"),
    );
    await (await caches.open(userCache)).put(cacheKey, new Response("example"));
    await (
      await caches.open(foreignCache)
    ).put(cacheKey, new Response("unrelated"));

    const result = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        navigator.serviceWorker.removeEventListener("message", onMessage);
        reject(new Error("Service worker did not acknowledge cleanup"));
      }, 8000);
      function onMessage(event: MessageEvent) {
        if (
          event.data?.type !== "CLEAR_SW_CACHES_RESULT" ||
          event.data.requestId !== id
        ) {
          return;
        }
        clearTimeout(timer);
        navigator.serviceWorker.removeEventListener("message", onMessage);
        resolve(event.data.result);
      }
      navigator.serviceWorker.addEventListener("message", onMessage);
      worker.postMessage({
        type: "CLEAR_SW_CACHES",
        data: { requestId: id, scope: "user" },
      });
    });
    const remaining = await caches.keys();
    const unrelated = await (await caches.open(foreignCache)).match(cacheKey);
    return {
      result,
      userCache,
      remaining,
      precacheNames,
      unrelated: await unrelated?.text(),
    };
  });

  expect(cleanup.result).toMatchObject({
    ok: true,
    deleted: expect.arrayContaining([cleanup.userCache]),
  });
  expect(cleanup.remaining).not.toContain(cleanup.userCache);
  expect(cleanup.precacheNames.length).toBeGreaterThan(0);
  expect(cleanup.remaining).toEqual(
    expect.arrayContaining(cleanup.precacheNames),
  );
  expect(cleanup.unrelated).toBe("unrelated");
});
