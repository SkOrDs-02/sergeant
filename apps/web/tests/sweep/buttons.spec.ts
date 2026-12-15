// Status: Active. Локальна діагностика кнопок у початковому стані маршрутів.
import { expect, test, type Page } from "@playwright/test";
import { appendFileSync } from "node:fs";
import { ROUTES } from "./routes";
import { seedFTUX } from "../utils/seedFTUX";
import { mockApi } from "../mobile/audit";

const out = process.env["BUTTON_OUT"];
test.use({ serviceWorkers: "block" });
const controls = (page: Page) =>
  page
    .getByRole("button")
    .or(page.getByRole("tab"))
    .or(page.getByRole("switch"))
    .filter({ visible: true });
const snapshot = () =>
  JSON.stringify([
    location.href,
    document.body.innerText,
    document.activeElement?.getAttribute("placeholder"),
    Array.from(
      document.querySelectorAll(
        "[aria-pressed],[aria-expanded],[aria-selected],[aria-checked],dialog[open]",
      ),
      (e) => [e.ariaPressed, e.ariaExpanded, e.ariaSelected, e.ariaChecked],
    ),
  ]);
if (out)
  for (const route of ROUTES)
    test("buttons " + route.id, async ({ page, baseURL }, info) => {
      test.setTimeout(600000);
      if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1")
        throw Error("Local preview required");
      const log = (row: object) =>
        appendFileSync(
          out,
          JSON.stringify({ project: info.project.name, id: route.id, ...row }) +
            "\n",
        );
      await page
        .context()
        .route("**/*", (r) =>
          new URL(r.request().url()).origin === baseURL &&
          !new URL(r.request().url()).pathname.startsWith("/api/")
            ? r.continue()
            : r.abort(),
        );
      await mockApi(page);
      await seedFTUX(page, route.seed ?? "post-ftux");
      page.on("pageerror", (e) =>
        log({ status: "error", message: e.message.slice(0, 140) }),
      );
      page.on("dialog", (d) => d.dismiss());
      const open = async () => {
        await page.goto(route.path, { waitUntil: "domcontentloaded" });
        await page.locator("#root > *").first().waitFor({ state: "attached" });
        await page
          .waitForLoadState("networkidle", { timeout: 5000 })
          .catch(() => undefined);
      };
      await open();
      const labels = () =>
        controls(page).evaluateAll((es) =>
          es.map(
            (e) =>
              e.getAttribute("aria-label") ||
              e.textContent?.trim() ||
              e.getAttribute("title") ||
              "",
          ),
        );
      await controls(page)
        .first()
        .waitFor({ state: "visible", timeout: 8000 })
        .catch(() => undefined);
      const items = await labels();
      log({ status: "inventory", count: items.length });
      for (const [index, label] of items.entries()) {
        const row = { index, label };
        try {
          if (index) await open();
          const current = await labels();
          const occurrence = items
            .slice(0, index)
            .filter((x) => x === label).length;
          const position = current.flatMap((x, i) => (x === label ? [i] : []))[
            occurrence
          ];
          if (position === undefined) {
            log({ ...row, status: "changed" });
            continue;
          }
          const item = controls(page).nth(position);
          if (
            (await item.evaluate(
              (e) =>
                e.getAttribute("aria-label") ||
                e.textContent?.trim() ||
                e.getAttribute("title") ||
                "",
              undefined,
              { timeout: 1500 },
            )) !== label
          ) {
            log({ ...row, status: "changed" });
            continue;
          }
          if (!(await item.isEnabled())) {
            log({ ...row, status: "disabled" });
            continue;
          }
          // Для SVG центр bounding box може лежати між двома контурами.
          // Реальні точки для миші й дотику перевіряє atlas.spec.ts.
          if (
            route.id === "FIZRUK_ATLAS" &&
            (await item.evaluate((e) => e instanceof SVGGElement))
          ) {
            log({ ...row, status: "atlas-contour" });
            continue;
          }
          const selected = await item.evaluate(
            (e) =>
              e.ariaCurrent === "page" ||
              e.ariaSelected === "true" ||
              e.ariaPressed === "true",
          );
          const before = await page.evaluate(snapshot);
          await item.click({ timeout: 2200 });
          const signal = await expect
            .poll(() => page.evaluate(snapshot), { timeout: 900 })
            .not.toBe(before)
            .then(
              () => true,
              () => false,
            );
          log({ ...row, selected, status: signal ? "reaction" : "review" });
        } catch (e) {
          log({ ...row, status: "blocked", message: String(e).split("\n")[0] });
        }
      }
    });
