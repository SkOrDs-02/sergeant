import { expect, test, type Page } from "@playwright/test";

import { seedFTUX } from "../utils/seedFTUX";
import { waitForServiceWorkerActivated } from "../utils/serviceWorker";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import {
  collectPageErrors,
  settleToasts,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";
import { completeSignUp } from "./smokeEmailVerification";

/**
 * E2E-приймання спеки `docs/work/specs/anonymous-migration-fast-path.md`
 * (PR3, § Верифікація, п. 2): швидкий шлях гейта міграції анонімних даних.
 * Живий бекенд, тож лейн той самий, що в `anonymous-migration-on-login.spec.ts`.
 * Запускати їх у `Critical-flow` не обов'язково: ці сценарії не `@critical`,
 * доки не підтверджено стабільність на стенді.
 *
 * Прапорець гейта читаємо з сирого `localStorage` (ключ
 * `sergeant.anonPartition.state.v1`): `clean:<ms>:<nonce>` або `dirty:<nonce>`.
 * Позначки User Timing `anon-gate:probe-skipped` і `anon-gate:fast-path` ставить
 * лише швидкий шлях, тож їхня наявність і є доказом, що розвідки не було.
 *
 * `auth-webkit.spec.ts` тут навмисно НЕ чіпаємо: збільшений таймаут (PR #1417)
 * повертається лише після заміру на webkit (спека, § Верифікація п. 2.5).
 */
test.use({ storageState: { cookies: [], origins: [] } });

const FLAG_KEY = "sergeant.anonPartition.state.v1";
const SUCCESS_TOAST_TEXT = "Дані перенесено в профіль.";

function readFlag(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), FLAG_KEY);
}

/** Опортуністичний peek ставить CLEAN через ~3 с після анонімного буту. */
async function waitForClean(page: Page): Promise<void> {
  await expect
    .poll(async () => (await readFlag(page)) ?? "", {
      timeout: 45_000,
      message: "peek не поставив CLEAN на анонімному буті",
    })
    .toMatch(/^clean:\d+:/);
}

async function gateMarks(page: Page, name: string): Promise<number> {
  return page.evaluate((n) => performance.getEntriesByName(n).length, name);
}

/**
 * Спостерігач панелі переносу (`main > section > p[role=status]`; дитячі `role=status` у застосунку є й
 * в інших місцях, наприклад картка поради): ставимо до
 * навігації, прапорець `__migrationPanelSeen` живе в поточному документі.
 * Скелетон хабу (`div[aria-busy]`) цим селектором НЕ ловиться.
 */
async function watchMigrationPanel(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __migrationPanelSeen?: boolean };
    const check = () => {
      if (document.querySelector("main > section > p[role='status']")) {
        w.__migrationPanelSeen = true;
      }
    };
    new MutationObserver(check).observe(document, {
      childList: true,
      subtree: true,
    });
  });
}

function migrationPanelSeen(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      (window as unknown as { __migrationPanelSeen?: boolean })
        .__migrationPanelSeen === true,
  );
}

async function openSignUpForm(page: Page, email: string, password: string) {
  await waitForServiceWorkerActivated(page);
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "Немає акаунту? Зареєструватися" })
    .click();
  await page.fill("#auth-name", "Fast Path Smoke");
  await page.fill("#auth-email", email);
  await page.fill("#auth-password", password);
}

function credentials(prefix: string) {
  const nonce = crypto.randomUUID();
  return {
    email: `${prefix}_${nonce}@example.com`,
    password: `pw_${nonce}_long_enough`,
  };
}

async function addAnonymousExpense(page: Page, title: string) {
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Вручну/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Додати витрату" });
  await expect(dialog).toBeVisible();
  await page.getByLabel("Сума ₴").fill("77");
  await page.getByLabel("Назва").fill(title);
  await settleToasts(page);
  await waitForSqliteRefreshAfter(page, "finyk", async () => {
    await dialog
      .getByRole("button", { name: "Додати витрату", exact: true })
      .click();
  });
  await expect(dialog).toBeHidden();
}

async function expandTodayAndExpect(page: Page, text: string) {
  await expect(async () => {
    const toggle = page.getByRole("button", { name: /^Сьогодні( |$)/ });
    if ((await toggle.getAttribute("aria-expanded")) === "false") {
      await toggle.dispatchEvent("click");
    }
    await expect(page.getByText(text)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 60_000 });
}

test("анонімний бут без даних: peek ставить CLEAN, реєстрація йде швидким шляхом без розвідки", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors = await collectPageErrors(page);
  await watchMigrationPanel(page);
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await waitForClean(page);

  const { email, password } = credentials("fastpath");
  await openSignUpForm(page, email, password);
  await page
    .getByRole("button", { name: "Зареєструватися", exact: true })
    .click();
  await completeSignUp(page, email);

  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect(page.locator("main")).toBeVisible();
  // Позначки живуть у поточному документі: після підтвердження пошти гейт
  // змонтовано в ньому, і прапорець на той момент ще CLEAN.
  await expect
    .poll(() => gateMarks(page, "anon-gate:probe-skipped"), { timeout: 30_000 })
    .toBeGreaterThan(0);
  expect(await gateMarks(page, "anon-gate:fast-path")).toBeGreaterThan(0);
  expect(
    await migrationPanelSeen(page),
    "панель «Завантаження…» не мусить зʼявлятись на швидкому шляху",
  ).toBe(false);
  await expect(
    page.getByTestId("toast-tray").getByText(SUCCESS_TOAST_TEXT),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("анонімна витрата: прапорець DIRTY, швидкий шлях не спрацьовує, перенос відбувається", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors = await collectPageErrors(page);
  const title = `FASTPATH-DIRTY ${crypto.randomUUID().slice(0, 8)}`;
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await waitForClean(page);

  const tokenBefore = await readFlag(page);
  await addAnonymousExpense(page, title);
  const tokenAfter = await readFlag(page);
  expect(tokenAfter).toMatch(/^dirty:/);
  expect(tokenAfter, "токен мусить змінитись після анонімного запису").not.toBe(
    tokenBefore,
  );

  const { email, password } = credentials("fastpath_dirty");
  await openSignUpForm(page, email, password);
  const migrated = page
    .getByTestId("toast-tray")
    .getByText(SUCCESS_TOAST_TEXT, { exact: true })
    .waitFor({ state: "visible", timeout: 60_000 });
  await page
    .getByRole("button", { name: "Зареєструватися", exact: true })
    .click();
  await completeSignUp(page, email);
  await migrated;
  expect(await gateMarks(page, "anon-gate:probe-skipped")).toBe(0);

  await waitForServiceWorkerActivated(page);
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expandTodayAndExpect(page, title);
  // Після переносу CLEAN повернено, тож перезавантаження йде швидким шляхом.
  expect(await gateMarks(page, "anon-gate:probe-skipped")).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("вихід, анонімна витрата, інший акаунт: витрата їде до нового акаунта", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = await collectPageErrors(page);
  const title = `FASTPATH-SECOND ${crypto.randomUUID().slice(0, 8)}`;
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });

  const first = credentials("fastpath_a");
  await openSignUpForm(page, first.email, first.password);
  await page
    .getByRole("button", { name: "Зареєструватися", exact: true })
    .click();
  await completeSignUp(page, first.email);
  await expect(page).not.toHaveURL(/\/sign-in/);

  await page.goto("/profile", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Вийти", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Вийти", exact: true })
    .click();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 30_000 });

  await addAnonymousExpense(page, title);
  expect(await readFlag(page)).toMatch(/^dirty:/);

  const second = credentials("fastpath_b");
  await openSignUpForm(page, second.email, second.password);
  const migrated = page
    .getByTestId("toast-tray")
    .getByText(SUCCESS_TOAST_TEXT, { exact: true })
    .waitFor({ state: "visible", timeout: 60_000 });
  await page
    .getByRole("button", { name: "Зареєструватися", exact: true })
    .click();
  await completeSignUp(page, second.email);
  await migrated;

  await waitForServiceWorkerActivated(page);
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expandTodayAndExpect(page, title);
  expect(await gateMarks(page, "anon-gate:probe-skipped")).toBeGreaterThan(0);

  // Перший акаунт витрати НЕ бачить: анонімний запис після його виходу не
  // мусить прилипнути до нього.
  await page.goto("/profile", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Вийти", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Вийти", exact: true })
    .click();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 30_000 });
  await page.fill("#auth-email", first.email);
  await page.fill("#auth-password", first.password);
  await page.getByRole("button", { name: "Увійти", exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect(page.getByText(title)).toHaveCount(0);
  expect(errors).toEqual([]);
});
