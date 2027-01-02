/**
 * Ad-hoc mass browser sweep (не CI-гейт).
 *
 * Збирає, а не асертить: по кожній поверхні знімає console-помилки,
 * незловлені винятки, невдалі запити, axe-порушення всіх impact-ів,
 * горизонтальний overflow (обидва заміри), 44px-флор і обрізані підписи.
 * Результат — JSONL, який читає агент.
 *
 * Status: Scaffolded (тимчасовий інструмент прогону, не гейт).
 */
import { expect, test } from "@playwright/test";
import { ROUTES } from "./routes";
import AxeBuilder from "@axe-core/playwright";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { seedFTUX } from "../utils/seedFTUX";
import { seedRichBackup } from "../utils/richBackup";
import { FLOOR_SELECTOR, mockApi } from "../mobile/audit";

const OUT = process.env["SWEEP_OUT"] ?? "/tmp/sergeant-sweep/report.jsonl";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

test.describe.configure({ mode: "serial" });

for (const routeCase of ROUTES) {
  test(`sweep ${routeCase.id} ${routeCase.path}`, async ({
    page,
  }, testInfo) => {
    // Сід наповненого акаунта сам по собі 25-60 с, а на холодному
    // dev-сервері перший маршрут ще й трансформує всі модулі.
    if (process.env["SWEEP_RICH"] === "1") test.setTimeout(180_000);
    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const badResponses: string[] = [];

    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error") consoleErrors.push(text);
      else if (msg.type() === "warning") consoleWarnings.push(text);
    });
    page.on("pageerror", (err) => pageErrors.push(String(err?.message ?? err)));
    page.on("requestfailed", (req) => {
      failedRequests.push(
        `${req.method()} ${req.url()} — ${req.failure()?.errorText ?? "?"}`,
      );
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await mockApi(page);
    await seedFTUX(page, routeCase.seed ?? "post-ftux", {
      theme: process.env["SWEEP_THEME"] === "dark" ? "dark" : "light",
    });
    // Кнопка React Query Devtools живе лише в DEV, але на Pixel 5 лягає на
    // першу вкладку таб-бару й потрапляє в кожен кадр як «частина продукту».
    await page.addInitScript(() => {
      const hide = () => {
        const style = document.createElement("style");
        style.textContent = ".tsqd-open-btn-container{display:none!important}";
        document.head.append(style);
      };
      if (document.head) hide();
      else document.addEventListener("DOMContentLoaded", hide, { once: true });
    });
    // SWEEP_RICH=1: наповнений акаунт (хвиля 2 критики). Cold і pre-ftux
    // кадри лишаються порожніми: там сідити нічого.
    const richSeed =
      process.env["SWEEP_RICH"] === "1" && !routeCase.seed
        ? await seedRichBackup(page)
        : null;

    let navError: string | null = null;
    try {
      await page.goto(routeCase.path, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await page
        .waitForLoadState("networkidle", { timeout: 12_000 })
        .catch(() => undefined);
      await page
        .locator("main, [role='main'], [data-a11y-root], #root > *")
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
    } catch (err) {
      navError = String((err as Error)?.message ?? err).slice(0, 300);
    }

    // Дочекатись скінченних анімацій — той самий мотив, що в
    // tests/a11y/axe.spec.ts і tests/mobile/audit.ts: міряємо кадр,
    // який уже приземлився, інакше opacity предка підробляє контраст.
    // Наповнений акаунт на dev-сервері тримає скелетон модуля ~10 с
    // (трансформація чанків плюс читання SQLite), порожній укладається в 2.
    if (!navError) {
      try {
        await page
          .locator('[aria-busy="true"]:visible')
          .first()
          .waitFor({
            state: "hidden",
            timeout: process.env["SWEEP_RICH"] === "1" ? 20_000 : 8_000,
          });
        // Скелетон Фізрука має role=status без aria-busy.
        if (routeCase.id === "FIZRUK_WORKOUTS") {
          await page
            .getByRole("status", { name: "Завантажую тренування" })
            .waitFor({ state: "hidden", timeout: 20_000 });
        }
        if (routeCase.id === "FIZRUK_DASHBOARD") {
          await page
            .getByRole("status", { name: "Завантаження дашборду" })
            .waitFor({ state: "hidden", timeout: 20_000 });
        }
      } catch (err) {
        navError = String(err).slice(0, 300);
      }
    }
    await page
      .evaluate(async () => {
        const deadline = performance.now() + 3_000;
        for (let pass = 0; pass < 5; pass++) {
          const pending = document
            .getAnimations()
            .filter(
              (a) =>
                a.playState !== "finished" &&
                a.effect?.getComputedTiming().iterations !== Infinity,
            );
          const budget = deadline - performance.now();
          if (pending.length === 0 || budget <= 0) return;
          await Promise.race([
            Promise.all(pending.map((a) => a.finished.catch(() => undefined))),
            new Promise((resolve) => setTimeout(resolve, budget)),
          ]);
        }
      })
      .catch(() => undefined);

    const metrics = await page
      .evaluate((selector) => {
        const FLOOR = 44;
        const EXCLUDED_ROLES = new Set(["switch", "checkbox", "radio"]);
        const undersized: Array<{ label: string; w: number; h: number }> = [];
        for (const el of Array.from(document.querySelectorAll(selector))) {
          if (el.getAttribute("aria-hidden") === "true") continue;
          const role = el.getAttribute("role");
          if (role && EXCLUDED_ROLES.has(role)) continue;
          const maybe = el as HTMLElement & {
            checkVisibility?: (opts?: {
              checkOpacity?: boolean;
              checkVisibilityCSS?: boolean;
            }) => boolean;
          };
          if (
            typeof maybe.checkVisibility === "function" &&
            !maybe.checkVisibility({
              checkOpacity: true,
              checkVisibilityCSS: true,
            })
          ) {
            continue;
          }
          const rect = el.getBoundingClientRect();
          if (rect.width <= 1 || rect.height <= 1) continue;
          if (
            rect.bottom <= 0 ||
            rect.right <= 0 ||
            rect.top >= window.innerHeight ||
            rect.left >= window.innerWidth
          ) {
            continue;
          }
          if (rect.height < FLOOR - 0.5 || rect.width < FLOOR - 0.5) {
            undersized.push({
              label: (
                el.textContent ||
                el.getAttribute("aria-label") ||
                el.tagName
              )
                .trim()
                .slice(0, 40),
              w: Math.round(rect.width),
              h: Math.round(rect.height),
            });
          }
        }

        const clippedLabels: Array<{ label: string; lostPx: number }> = [];
        const clippedContent: Array<{ cls: string; lostPx: number }> = [];
        for (const el of Array.from(document.querySelectorAll("*"))) {
          const cs = getComputedStyle(el);
          if (
            cs.textOverflow === "ellipsis" &&
            cs.textTransform === "uppercase" &&
            el.scrollWidth > el.clientWidth + 2 &&
            el.clientWidth > 12
          ) {
            const txt = (el.textContent || "").trim();
            if (txt) {
              clippedLabels.push({
                label: txt.slice(0, 40),
                lostPx: el.scrollWidth - el.clientWidth,
              });
            }
          }
          if (cs.overflowX === "hidden" && cs.textOverflow !== "ellipsis") {
            const lostPx = el.scrollWidth - el.clientWidth;
            if (lostPx > 1 && el.clientWidth > 12) {
              clippedContent.push({
                cls: (el.getAttribute("class") || "").slice(0, 80),
                lostPx,
              });
            }
          }
        }

        const root = document.getElementById("root");
        return {
          overflowPx: document.documentElement.scrollWidth - window.innerWidth,
          undersized,
          clippedLabels,
          clippedContent,
          rootEmpty: !root || root.childElementCount === 0,
          title: document.title,
          h1: Array.from(document.querySelectorAll("h1"))
            .map((h) => (h.textContent || "").trim())
            .slice(0, 3),
          bodyTextLen: (document.body.innerText || "").trim().length,
        };
      }, FLOOR_SELECTOR)
      .catch((err) => ({ evalError: String(err).slice(0, 200) }));

    let axeViolations: unknown[] = [];
    try {
      const results = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      axeViolations = results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        count: v.nodes.length,
        sample: v.nodes.slice(0, 2).map((n) => ({
          target: n.target.join(" "),
          html: n.html.replace(/\s+/g, " ").slice(0, 180),
          why: (n.failureSummary || "").replace(/\s+/g, " ").slice(0, 220),
        })),
      }));
    } catch (err) {
      axeViolations = [{ axeError: String(err).slice(0, 200) }];
    }

    const shotDir = `${dirname(OUT)}/shots`;
    mkdirSync(shotDir, { recursive: true });
    const shot = `${shotDir}/${testInfo.project.name}-${routeCase.id}.png`;
    await page
      .screenshot({ path: shot, fullPage: false })
      .catch(() => undefined);

    mkdirSync(dirname(OUT), { recursive: true });
    appendFileSync(
      OUT,
      `${JSON.stringify({
        project: testInfo.project.name,
        id: routeCase.id,
        path: routeCase.path,
        navError,
        consoleErrors,
        consoleWarnings,
        pageErrors,
        failedRequests,
        badResponses,
        metrics,
        axeViolations,
        shot,
        richSeed,
      })}\n`,
      "utf8",
    );
    // Спершу зберігаємо докази, тоді відхиляємо непридатний замір.
    expect(navError).toBeNull();
    expect(metrics).toMatchObject({ rootEmpty: false });
    expect(axeViolations).not.toContainEqual(
      expect.objectContaining({ axeError: expect.any(String) }),
    );
  });
}
