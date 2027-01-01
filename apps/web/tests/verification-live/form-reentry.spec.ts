// Status: Active. Синтетичні акаунти лише на одноразовій локальній БД.
import { test, expect } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { signUpLocal } from "./signUpLocal";
test.use({
  serviceWorkers: "block",
  trace: "off",
  storageState: { cookies: [], origins: [] },
  timezoneId: "Europe/Kyiv",
});

for (const width of [390, 1280]) {
  test("Очищення й повторне введення " + width, async ({ page, baseURL }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: 844 });
    const origin = new URL(baseURL!).origin;
    await signUpLocal(page, baseURL);
    await seedFTUX(page, "post-ftux");

    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    function applied(table: string) {
      return page.waitForResponse(
        async (r) => {
          if (!r.ok() || new URL(r.url()).pathname !== "/api/v2/sync/push")
            return false;
          const { ops } = r.request().postDataJSON() as {
            ops: { table: string }[];
          };
          const { results } = (await r.json()) as {
            results: { status: string }[];
          };
          return ops.some(
            (op, i) => op.table === table && results[i]?.status === "applied",
          );
        },
        { timeout: 45000 },
      );
    }
    async function toggle(
      label: string,
      table: string | null,
      change: (on: boolean) => Promise<void>,
    ) {
      const save = button(label);
      await expect(save).toBeDisabled({ timeout: 20000 });
      for (const on of [true, false, true]) {
        await change(on);
        if (on) await expect(save).toBeEnabled();
        else await expect(save).toBeDisabled();
      }
      await Promise.all([
        table ? applied(table) : Promise.resolve(),
        save.click(),
      ]);
    }
    await page.goto("/fizruk/body", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Щось болить/ }).click();
    await toggle("Позначити біль", "fizruk_injuries", () =>
      button("Коліно").click(),
    );
    await expect(
      page.getByRole("button", { name: /Щось болить.*Коліно/ }),
    ).toBeVisible();
    const weight = page.getByLabel("Вага (кг)");
    await weight.fill("81.2");
    await weight.fill("");
    await button("Записати").click();
    await expect(
      page.getByText("Заповни хоч одне поле.", { exact: true }),
    ).toBeVisible();
    await weight.fill("81.2");
    const sync = applied("fizruk_daily_log");
    await button("Записати").click();
    await sync;

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: /Щось болить.*Коліно/ }),
    ).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: /^Журнал/ }).click();
    await expect(page.getByRole("button", { name: /81,2 кг/ })).toHaveCount(1);
    await page.goto("/fizruk/measurements", { waitUntil: "domcontentloaded" });
    await toggle("Зберегти замір", "fizruk_measurements", (on) =>
      page.getByLabel(/Талія, см/).fill(on ? "83" : ""),
    );
    const history = page.getByRole("region", { name: "Історія" });
    await expect(history).toContainText("83");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(history).toContainText("83", { timeout: 20000 });
    await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
    await toggle("Додати", null, (on) =>
      page
        .getByLabel("Назва продукту", { exact: true })
        .fill(on ? "Гречка" : "   "),
    );
    await expect(button("Редагувати Гречка")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(button("Редагувати Гречка")).toHaveCount(1, {
      timeout: 20000,
    });
    await expect
      .poll(
        async () => {
          const res = await page.request.get(
            origin + "/api/v2/sync/pull?since=0&limit=500",
          );
          expect(res.ok()).toBeTruthy();
          type Row = {
            id: string;
            name?: string;
            site?: string;
            waist_cm?: number;
            weight_kg?: number;
          };
          const { ops, next_cursor } = (await res.json()) as {
            ops: { table: string; op: string; row: Row }[];
            next_cursor: number | null;
          };
          // Одноразовий акаунт з чотирма діями має вміститись в одну сторінку.
          expect(next_cursor).toBeNull();
          const live = (table: string) => {
            const rows = new Map<string, Row>();
            for (const op of ops) {
              if (op.table !== table) continue;
              if (op.op === "delete") rows.delete(op.row.id);
              else rows.set(op.row.id, op.row);
            }
            return [...rows.values()];
          };
          return {
            injuries: live("fizruk_injuries").map((row) => row.site),
            weights: live("fizruk_daily_log").map((row) => row.weight_kg),
            waists: live("fizruk_measurements").map((row) => row.waist_cm),
            products: live("nutrition_pantry_items").map((row) => row.name),
          };
        },
        { timeout: 55000, intervals: [1000, 3000, 6000] },
      )
      .toEqual({
        injuries: ["knee"],
        weights: [81.2],
        waists: [83],
        products: ["Гречка"],
      });
  });
}
