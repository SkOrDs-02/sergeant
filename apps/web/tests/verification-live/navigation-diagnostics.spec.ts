// Status: Active. Локальні HTML-фікстури без API та service worker.
import { expect, test } from "@playwright/test";
import { goto } from "../utils/liveJourneyHelpers";

const url = "http://127.0.0.1:4173/qa-transition";
const ready =
  '<div id="root"><a href="#main">Перейти до основного вмісту</a></div>';

test("заміна документа під час монтування не є білим екраном", async ({
  page,
}) => {
  let visits = 0;
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        ++visits === 1
          ? '<div id="root"></div><script>setTimeout(() => location.reload(), 80)</script>'
          : ready,
    }),
  );
  // Перше читання сторінки триває до реального знищення контексту Chromium.
  const evaluate = page.evaluate.bind(page);
  let firstRead = true;
  const transitioning = new Proxy(page, {
    get(target, key) {
      if (key === "evaluate" && firstRead) {
        firstRead = false;
        return () => evaluate(() => new Promise(() => {}));
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await goto(transitioning, url);
  expect(visits).toBe(2);
});

test("справді порожній root після таймауту провалює перевірку навіть після відновлення", async ({
  page,
}) => {
  let visits = 0;
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: ++visits === 1 ? '<div id="root"></div>' : ready,
    }),
  );
  await expect(goto(page, url)).rejects.toThrow(
    /Біла сторінка.*Reload врятував/,
  );
  expect(visits).toBe(2);
});
