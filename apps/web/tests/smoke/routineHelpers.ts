import { expect, type Locator, type Page } from "@playwright/test";

import { waitForServiceWorkerActivated } from "../utils/serviceWorker";
import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors } from "./smokeHelpers";

/**
 * Спільні хелпери E2E головного шляху Рутини (`routine-critical-path.spec.ts`).
 *
 * Усі сценарії йдуть від імені ГОСТЯ: модуль local-first, дані живуть у
 * браузері, сервер для відмітки звичок не потрібен. Тому спек скидає
 * `storageState` лейна (залогінений користувач із `auth.setup.ts` будив би
 * sync і діалог міграції анонімних даних, а перевіряємо ми не їх).
 *
 * Час. Годинник ставиться `page.clock.install` один раз на старті, а між
 * «днями» рухається `page.clock.setSystemTime`. НЕ `setFixedTime`: із
 * заморожених годинником двох записів в одну й ту саму мілісекунду LWW
 * відкидає другий, і це артефакт стенда, а не поведінка продукту.
 */

/** Часовий пояс і дата за замовчуванням: Київ, UTC+2 у листопаді. */
export const KYIV = "Europe/Kyiv";

/** Київський «ранок» дня листопада 2026 (понеділок = 2-ге число). */
export function kyivMorning(day: number): string {
  return `2026-11-${String(day).padStart(2, "0")}T09:00:00+02:00`;
}

export interface RoutineWorld {
  page: Page;
  errors: string[];
}

/**
 * Готує сторінку: FTUX-сід, збір `pageerror`, годинник на `time`.
 * Викликається ДО першого `goto`.
 */
export async function prepareRoutinePage(
  page: Page,
  time: string,
): Promise<RoutineWorld> {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  await page.clock.install({ time: new Date(time) });
  return { page, errors };
}

const habitsTab = (page: Page): Locator =>
  page.getByRole("tab", { name: "Звички", exact: true });

/** Кнопка-герой «Прогрес дня: N з M…» (одночасно вхід у денний звіт). */
export const heroButton = (page: Page): Locator =>
  page.getByRole("button", { name: /^Прогрес дня: / });

export const habitRow = (page: Page, name: string): Locator =>
  page.getByRole("button", { name: `Деталі: ${name}`, exact: true });

export const habitToggle = (page: Page, name: string): Locator =>
  page.getByRole("button", { name: `Виконано: ${name}`, exact: true });

export async function expectHero(
  page: Page,
  done: number,
  total: number,
): Promise<void> {
  await expect(heroButton(page)).toHaveAccessibleName(
    new RegExp(`^Прогрес дня: ${done} з ${total}\\.`),
  );
}

export const streakLine = (page: Page, text: string): Locator =>
  page.getByText(text, { exact: true });

/**
 * `goto` з одним повтором саме на `net::ERR_ABORTED`: перехід сервіс-воркера
 * `installing → activated` посеред навігації абортить її (`apps/web/AGENTS.md`
 * § E2E smoke, п. 7). Повтор заново просить навігацію, а не чекає. Той самий
 * зразок, що `restartAt` у `deep-module-crud.spec.ts`.
 */
export async function gotoWithAbortRetry(
  page: Page,
  route: string,
): Promise<void> {
  try {
    await page.goto(route, { waitUntil: "domcontentloaded" });
  } catch (err) {
    if (!String(err).includes("ERR_ABORTED")) throw err;
    await page.goto(route, { waitUntil: "domcontentloaded" });
  }
}

/**
 * Перейти на /routine у «дні» `time` і дочекатись, поки модуль гідрує дані.
 * `anchor` — назва звички, рядок якої точно є цього дня: за ним відрізняємо
 * «дані завантажились» від порожнього стану, що показується до гідрації.
 *
 * Навігація між «днями» - це рестарт сторінки, а не крок сценарію, тож іде
 * через барʼєр сервіс-воркера й `goto` з повтором на `ERR_ABORTED` (довгі
 * сценарії роблять до десятка таких переходів). Тест, який САМ перевіряє
 * миттєвий reload, цим не користується: див. `reloadRoutine`.
 */
export async function openDay(
  page: Page,
  time: string,
  anchor?: string,
): Promise<void> {
  await page.clock.setSystemTime(new Date(time));
  await waitForServiceWorkerActivated(page);
  await gotoWithAbortRetry(page, "/routine");
  await expect(habitsTab(page)).toBeVisible();
  if (anchor) await expect(habitRow(page, anchor)).toBeVisible();
}

/**
 * Те саме, що `openDay`, але без зміни годинника (звичайний reload).
 *
 * `barrier: true` ставить перед reload барʼєр сервіс-воркера. За замовчуванням
 * його НЕМАЄ свідомо: reload одразу після дії і є сценарієм регресії
 * (`@critical` «відмітка → reload»: звичка, створена й відмічена до завершення
 * читання бази, мусить пережити миттєвий reload, прогін 2026-11-29). Штучне
 * очікування перед ним сховало б дефект.
 */
export async function reloadRoutine(
  page: Page,
  anchor?: string,
  options: { barrier?: boolean } = {},
): Promise<void> {
  if (options.barrier) {
    await waitForServiceWorkerActivated(page);
    await gotoWithAbortRetry(page, page.url());
  } else {
    // Без очікування: reload стріляє одразу, поки воркер ще `installing`. Така
    // навігація інколи абортиться (`ERR_ABORTED`) або зависає, бо воркер
    // стає `activated` посеред неї (п. 7 § E2E smoke, 2 з 6 локальних запусків).
    // Повтор заново просить навігацію, а не чекає перед першою спробою.
    try {
      await page.reload({ waitUntil: "domcontentloaded", timeout: 10_000 });
    } catch (err) {
      const text = String(err);
      if (!text.includes("ERR_ABORTED") && !text.includes("Timeout")) throw err;
      await page.reload({ waitUntil: "domcontentloaded" });
    }
  }
  await expect(habitsTab(page)).toBeVisible();
  if (anchor) await expect(habitRow(page, anchor)).toBeVisible();
}

export interface AddHabitOptions {
  /** Першу звичку можна створити з порожнього Огляду, не змінюючи вкладки перед резервуванням. */
  fromEmptyDay?: boolean;
  /** Назва радіо-кнопки періодичності: «Щодня», «Разів на тиждень», … */
  recurrence?: string;
  /** Дії у відкритій формі до натиску «Додати звичку». */
  before?: (dialog: Locator) => Promise<void>;
}

export async function addHabit(
  page: Page,
  name: string,
  options: AddHabitOptions = {},
): Promise<void> {
  if (!options.fromEmptyDay) await habitsTab(page).click();
  await page.getByRole("button", { name: "Нова звичка", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Нова звичка" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Назва звички" }).fill(name);
  if (options.recurrence) {
    const option = dialog.getByRole("radio", {
      name: options.recurrence,
      exact: true,
    });
    // Рідкісні розклади сховані за «Інший розклад».
    if ((await option.count()) === 0)
      await dialog.getByRole("button", { name: "Інший розклад" }).click();
    await option.click();
  }
  if (options.before) await options.before(dialog);
  await dialog
    .getByRole("button", { name: "Додати звичку", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  if (!options.fromEmptyDay)
    await page.getByRole("tab", { name: "Огляд", exact: true }).click();
  await expect(habitRow(page, name)).toBeVisible();
}

export async function markDone(page: Page, name: string): Promise<void> {
  const toggle = habitToggle(page, name);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
}

/** Відкрити «Деталі: <назва>» і повернути діалог. */
export async function openDetails(page: Page, name: string): Promise<Locator> {
  await habitRow(page, name).click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog.getByRole("button", { name: "Закрити" })).toBeVisible();
  return dialog;
}

/**
 * Дочекатись, поки журнал dual-write спорожніє: усі записи застосовано на диск.
 * Передумова тестів, які перевіряють саме ЧИТАННЯ наявних даних після reload
 * (а не реплей журналу): інакше reload потрапляє в реплей, де порожній стан
 * до перечитування кеша законний (див. `reloadRoutine`).
 */
export async function waitForRoutineJournalDrained(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () => localStorage.getItem("sergeant.dual_write_journal_v1") === null,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}
