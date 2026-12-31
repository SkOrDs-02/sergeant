// Повна браузерна верифікація сайту: обидва вьюпорти, навігація, консоль.
// Запуск: node scripts/verify-browser.mjs (потрібен `pnpm build`; сервер
// піднімає сам на :3198).
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, "shots", "verify");
fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://127.0.0.1:3198";

const ROUTES = [
  "/",
  "/beta",
  "/about",
  "/hroshi",
  "/yizha",
  "/zvychky",
  "/trenuvannia",
  "/ruchna-robota",
  "/vyhid",
  "/guides",
  "/zvyazky",
  "/stan",
  "/obitsyanky",
  "/pytannya",
  "/guides/monobank",
  "/guides/kbzhv",
  "/guides/cheky",
  "/guides/foto-kalorii",
  "/guides/bank-bezpeka",
  "/guides/kilka-bankiv",
  "/guides/pauza-i-propusk",
  "/guides/ohlyad-dnya",
  "/guides/tyzhnevyi-pidsumok",
  "/data",
  "/privacy",
  "/terms",
  "/404",
  "/nope-404",
];

const server = spawn(
  process.platform === "win32" ? "pnpm.cmd" : "pnpm",
  ["exec", "vite", "preview", "--port", "3198", "--strictPort"],
  { cwd: ROOT, stdio: "ignore", shell: process.platform === "win32" },
);
await new Promise((r) => setTimeout(r, 2500));

const results = [];
const ok = (name, pass, extra = "") =>
  results.push(
    `${pass ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`,
  );

// `PW_CHROMIUM_PATH` – та сама ручка, що в playwright.config.ts: контейнерні
// середовища постачають власний Chromium іншої ревізії.
const browser = await chromium.launch(
  process.env.PW_CHROMIUM_PATH
    ? { executablePath: process.env.PW_CHROMIUM_PATH }
    : {},
);

async function newPage(viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("console: " + m.text());
  });
  return { ctx, page, errors };
}

async function noHScroll(page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
}

// ---------- Прохід маршрутами в обох вьюпортах ----------
for (const [vw, tag] of [
  [{ width: 1280, height: 900 }, "desktop"],
  [{ width: 390, height: 844 }, "mobile"],
]) {
  const { ctx, page, errors } = await newPage(vw);
  for (const route of ROUTES) {
    errors.length = 0;
    await page.goto(BASE + route, { waitUntil: "networkidle" });
    const name = route === "/" ? "home" : route.replaceAll("/", "_");
    await page.screenshot({
      path: path.join(OUT, `${tag}${name}.png`),
      fullPage: true,
    });
    // Невідомий шлях віддає справжній 404, як Vercel (vite.config.ts,
    // `vercelLikePreview`), і браузер логує це як помилку ресурсу.
    const real = errors.filter(
      (e) => !(route.includes("404") && e.includes("status of 404")),
    );
    ok(
      `${tag} ${route} без console/page errors`,
      real.length === 0,
      real.join("; ").slice(0, 160),
    );
    ok(`${tag} ${route} без горизонтального скролу`, await noHScroll(page));
    const title = await page.title();
    ok(`${tag} ${route} має title`, title.length > 5, title);
  }
  await ctx.close();
}

// ---------- Десктоп: наскрізна навігація кліками ----------
{
  const { ctx, page } = await newPage({ width: 1280, height: 900 });
  await page.goto(BASE + "/", { waitUntil: "networkidle" });

  await page
    .getByLabel("Головна навігація")
    .getByRole("link", { name: "Гроші", exact: true })
    .click();
  await page.waitForURL("**/hroshi");
  ok("desktop нав Гроші → /hroshi", page.url().endsWith("/hroshi"));

  // Картка модуля на головній – теж точка входу, не декорація
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Харчування" }).first().click();
  await page.waitForURL("**/yizha");
  ok("картка модуля Харчування → /yizha", page.url().endsWith("/yizha"));

  await page.getByRole("link", { name: "Гайди" }).first().click();
  await page.waitForURL("**/guides");
  ok("desktop нав Гайди → /guides", page.url().endsWith("/guides"));

  await page
    .getByRole("link", { name: /Як підʼєднати Monobank/ })
    .first()
    .click();
  await page.waitForURL("**/guides/monobank");
  ok("desktop список гайдів → стаття", page.url().endsWith("/guides/monobank"));

  await page
    .getByLabel("Головна навігація")
    .getByRole("link", { name: "Звʼязки", exact: true })
    .click();
  await page.waitForURL("**/zvyazky");
  ok("desktop нав Звʼязки → /zvyazky", page.url().endsWith("/zvyazky"));

  await page
    .getByLabel("Посилання сайту")
    .getByRole("link", { name: "Про проєкт" })
    .click();
  await page.waitForURL("**/about");
  ok("футер Про проєкт → /about", page.url().endsWith("/about"));

  await page.getByRole("link", { name: "Стати в чергу" }).first().click();
  await page.waitForURL("**/beta");
  ok("desktop хедер-CTA → /beta", page.url().endsWith("/beta"));

  const statusLink = page
    .getByRole("link", { name: /Доповідь про стан/ })
    .first();
  await statusLink.click();
  // Лінк веде на якір «Відомі проблеми» (/stan#vidomi-problemy), тож
  // порівнюємо pathname, а не кінець URL.
  await page.waitForURL((url) => url.pathname === "/stan");
  ok(
    "beta лінк «Що зараз зламано» → /stan#vidomi-problemy",
    new URL(page.url()).pathname === "/stan" &&
      new URL(page.url()).hash === "#vidomi-problemy",
    page.url(),
  );

  // TelegramCta: у розмітці лише місце кнопки, токен народжується на кліку
  // (аудит сайту 2026-10-08, F1: токен у пререндері був спільним для всіх і
  // ламав гідрацію). Перехід у Telegram гаситься після обробника React.
  await page.goto(BASE + "/beta", { waitUntil: "networkidle" });
  const cta = page.locator('a[href^="https://t.me/"]').first();
  const staticHref = await cta.getAttribute("href");
  ok(
    "beta TelegramCta у розмітці несе лише placement",
    /^https:\/\/t\.me\/.+\?start=beta$/.test(staticHref ?? ""),
    staticHref ?? "null",
  );
  await page.evaluate(() =>
    window.addEventListener("click", (e) => e.preventDefault()),
  );
  await cta.click();
  const href = await cta.getAttribute("href");
  ok(
    "beta TelegramCta після кліку несе beta_<ref>",
    /^https:\/\/t\.me\/.+\?start=beta_[a-z0-9]{16}$/.test(href ?? ""),
    href ?? "null",
  );

  await page.reload({ waitUntil: "networkidle" });
  await page.evaluate(() =>
    window.addEventListener("auxclick", (e) => e.preventDefault()),
  );
  await cta.click({ button: "middle" });
  const middleHref = await cta.getAttribute("href");
  ok(
    "beta TelegramCta після кліку середньою кнопкою несе beta_<ref>",
    /^https:\/\/t\.me\/.+\?start=beta_[a-z0-9]{16}$/.test(middleHref ?? ""),
  );

  // Мета: noindex лише на /beta; JSON-LD на ключових сторінках
  const robots = await page
    .locator('meta[name="robots"]')
    .getAttribute("content");
  ok("beta має robots=noindex", robots === "noindex", String(robots));
  for (const [route, type] of [
    ["/", "SoftwareApplication"],
    ["/pytannya", "FAQPage"],
    ["/obitsyanky", "ItemList"],
    ["/zvyazky", "Article"],
    ["/hroshi", "Article"],
    ["/yizha", "Article"],
    ["/zvychky", "Article"],
    ["/trenuvannia", "Article"],
    ["/ruchna-robota", "Article"],
    ["/vyhid", "Article"],
    ["/guides/kilka-bankiv", "Article"],
    ["/guides/pauza-i-propusk", "Article"],
    ["/guides/ohlyad-dnya", "Article"],
    ["/guides/tyzhnevyi-pidsumok", "Article"],
    ["/stan", "Article"],
    ["/about", "AboutPage"],
    ["/guides/monobank", "HowTo"],
    ["/guides", "ItemList"],
  ]) {
    await page.goto(BASE + route, { waitUntil: "networkidle" });
    const kinds = await page
      .locator('script[type="application/ld+json"]')
      .allTextContents();
    ok(
      `${route} має JSON-LD ${type}`,
      kinds.some((k) => k.includes(type)),
    );
    // Пререндер кладе рівно один блок; другий означав би, що клієнт
    // дописав дубль поверх нього (аудит сайту 2026-10-08, S4).
    ok(`${route} має рівно один блок JSON-LD`, kinds.length === 1);
    const rb = await page.locator('meta[name="robots"]').count();
    if (route !== "/beta")
      ok(
        `${route} НЕ noindex`,
        rb === 0 ||
          (await page
            .locator('meta[name="robots"]')
            .getAttribute("content")) !== "noindex",
      );
  }
  await ctx.close();
}

// ---------- FAQ: нативне відкриття й закриття питання з клавіатури ----------
for (const [viewport, tag, javaScriptEnabled] of [
  [{ width: 1280, height: 900 }, "desktop", true],
  [{ width: 390, height: 844 }, "mobile без JS", false],
]) {
  const ctx = await browser.newContext({ viewport, javaScriptEnabled });
  const page = await ctx.newPage();
  await page.goto(BASE + "/pytannya", { waitUntil: "networkidle" });
  const questions = page.locator("main details");
  const first = questions.nth(0);
  const second = questions.nth(1);
  await first.locator("summary").press("Enter");
  ok(
    `FAQ ${tag} відкриває відповідь через Enter`,
    await first.locator("p").isVisible(),
  );
  await second.locator("summary").press("Enter");
  ok(
    `FAQ ${tag} закриває попереднє питання при відкритті наступного`,
    !(await first.locator("p").isVisible()) &&
      (await second.locator("p").isVisible()),
  );
  await ctx.close();
}

// ---------- Мобільний: бургер-меню і таргети ----------
{
  const { ctx, page } = await newPage({ width: 390, height: 844 });
  await page.goto(BASE + "/", { waitUntil: "networkidle" });

  // Бургер – `<summary>` нативного `<details>` (F13): скрінрідер оголошує
  // його кнопкою, але Playwright роль `button` йому не дає.
  const burgerSel = 'summary[aria-label*="меню"]';
  const burger = page.locator(burgerSel);
  ok("mobile бургер видимий", await burger.isVisible());
  const bb = await burger.boundingBox();
  ok(
    "mobile бургер ≥44×44",
    !!bb && bb.width >= 44 && bb.height >= 44,
    bb ? `${Math.round(bb.width)}×${Math.round(bb.height)}` : "нема",
  );

  await burger.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, "mobile-menu-open.png") });
  const menuGuides = page.getByRole("link", { name: "Гайди" }).last();
  ok("mobile меню відкрилось і має Гайди", await menuGuides.isVisible());
  const gb = await menuGuides.boundingBox();
  ok(
    "mobile пункт меню ≥44px заввишки",
    !!gb && gb.height >= 44,
    gb ? `${Math.round(gb.height)}px` : "нема",
  );

  await menuGuides.click();
  await page.waitForURL("**/guides");
  ok("mobile меню Гайди → /guides", page.url().endsWith("/guides"));

  // Меню-пастка: розкривний список, з якого не вийти нічим, крім повторного
  // тапу по бургеру. Обидві дірки знайдені живим кліком 2026-08-31.
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  const trapBurger = page.locator(burgerSel);
  const mobileNav = page.getByLabel("Мобільна навігація");

  await trapBurger.click();
  await page.waitForTimeout(250);
  ok(
    "mobile меню має заголовки груп",
    (await mobileNav.locator("p").allInnerTexts()).length >= 2,
  );

  await mobileNav.getByRole("link", { name: "Гайди" }).focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  ok("mobile меню закривається Escape", !(await mobileNav.isVisible()));
  ok(
    "mobile Escape повертає фокус на кнопку меню",
    await trapBurger.evaluate((element) => document.activeElement === element),
  );

  await trapBurger.click();
  await page.waitForTimeout(250);
  await page.mouse.click(200, 800);
  await page.waitForTimeout(250);
  ok(
    "mobile меню закривається тапом повз нього",
    !(await mobileNav.isVisible()),
  );

  // Бургер працює і на внутрішній сторінці
  await page.locator(burgerSel).click();
  await page.waitForTimeout(300);
  await page
    .getByLabel("Мобільна навігація")
    .getByRole("link", { name: "Про проєкт" })
    .click();
  await page.waitForURL("**/about");
  ok(
    "mobile меню Про проєкт → /about (з /guides)",
    page.url().endsWith("/about"),
  );

  // Меню без JS (F13): нативний `<details>` відкривається й тоді, коли
  // скрипт не виконався або чанк сторінки ще їде.
  {
    const noJs = await browser.newContext({
      viewport: { width: 390, height: 844 },
      javaScriptEnabled: false,
    });
    const p2 = await noJs.newPage();
    await p2.goto(BASE + "/hroshi", { waitUntil: "load" });
    await p2.locator(burgerSel).click();
    ok(
      "mobile меню відкривається без JS",
      await p2
        .getByLabel("Мобільна навігація")
        .getByRole("link", { name: "Гайди" })
        .isVisible(),
    );
    await noJs.close();
  }

  await ctx.close();
}

await browser.close();
server.kill();

const fails = results.filter((r) => r.startsWith("FAIL"));
console.log(results.join("\n"));
console.log(
  `\n=== ПІДСУМОК: ${results.length - fails.length}/${results.length} PASS, ${fails.length} FAIL ===`,
);
process.exit(fails.length ? 1 : 0);
