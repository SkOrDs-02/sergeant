import { expect, type Locator, type Page } from "@playwright/test";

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

export const newHabitButton = (page: Page): Locator =>
  page.getByRole("button", { name: "Нова звичка", exact: true });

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
 * Перейти на /routine у «дні» `time` і дочекатись, поки модуль гідрує дані.
 * `anchor` — назва звички, рядок якої точно є цього дня: за ним відрізняємо
 * «дані завантажились» від порожнього стану, що показується до гідрації.
 */
export async function openDay(
  page: Page,
  time: string,
  anchor?: string,
): Promise<void> {
  await page.clock.setSystemTime(new Date(time));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await expect(newHabitButton(page)).toBeVisible();
  if (anchor) await expect(habitRow(page, anchor)).toBeVisible();
}

/** Те саме, що `openDay`, але без зміни годинника (звичайний reload). */
export async function reloadRoutine(
  page: Page,
  anchor?: string,
): Promise<void> {
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(newHabitButton(page)).toBeVisible();
  if (anchor) await expect(habitRow(page, anchor)).toBeVisible();
}

export interface AddHabitOptions {
  /** Назва радіо-кнопки періодичності: «Щодня», «Разів/тиждень», … */
  recurrence?: string;
  /** Дії у відкритій формі до натиску «Додати звичку». */
  before?: (dialog: Locator) => Promise<void>;
}

export async function addHabit(
  page: Page,
  name: string,
  options: AddHabitOptions = {},
): Promise<void> {
  await newHabitButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Нова звичка" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Назва звички" }).fill(name);
  if (options.recurrence) {
    await dialog
      .getByRole("radio", { name: options.recurrence, exact: true })
      .click();
  }
  if (options.before) await options.before(dialog);
  await dialog
    .getByRole("button", { name: "Додати звичку", exact: true })
    .click();
  await expect(dialog).toBeHidden();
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
