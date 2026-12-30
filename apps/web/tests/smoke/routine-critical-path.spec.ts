import { test, expect } from "@playwright/test";

import {
  KYIV,
  addHabit,
  gotoWithAbortRetry,
  expectHero,
  habitRow,
  habitToggle,
  heroButton,
  kyivMorning,
  markDone,
  openDay,
  openDetails,
  prepareRoutinePage,
  reloadRoutine,
  streakLine,
  waitForRoutineJournalDrained,
} from "./routineHelpers";

/**
 * Головний шлях модуля Рутина: відмітка, серія, «не зміг», лічильник, пауза,
 * перехід через північ, масова відмітка, undo видалення, гідрація.
 *
 * Мобільний viewport 393×852, uk-UA, гість (local-first, сервер не потрібен).
 * Час детермінований: `page.clock.install` + `setSystemTime` між «днями»
 * (див. `routineHelpers.ts`). Тег `@critical` лише на перших двох сценаріях,
 * решта `@routine`, щоб не роздувати обовʼязковий CI-чек.
 */

test.use({
  viewport: { width: 393, height: 852 },
  isMobile: true,
  hasTouch: true,
  locale: "uk-UA",
  timezoneId: KYIV,
  // Гість: без сесії з `auth.setup.ts`, щоб не будити sync і міграцію анонімних даних.
  storageState: { cookies: [], origins: [] },
});

test("@critical routine: відмітка → reload → стан і серія на місці", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  // Створення з порожнього Огляду зберігає сценарій миттєвого reload
  // без запису останньої вкладки «Звички» між діями.
  await addHabit(page, "Читати", { recurrence: "Щодня", fromEmptyDay: true });

  await expectHero(page, 0, 1);
  const toggle = habitToggle(page, "Читати");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expectHero(page, 1, 1);
  await expect(streakLine(page, "Найдовша активна серія 1 день")).toBeVisible();

  // Свідомо БЕЗ барʼєра сервіс-воркера і без очікування перед reload: сценарій
  // «створив одразу -> відмітив -> перезавантажив одразу» і є регресією дефекту
  // 2026-11-29 (реплей журналу на старті писав звичку й відмітку на диск, але
  // кеш не перечитувався: «Звичок ще немає» до наступного reload, 5 з 5 запусків
  // на продакшн-збірці). Барʼєр додав би ~2 с і сховав би його.
  await reloadRoutine(page, "Читати");
  await expect(habitToggle(page, "Читати")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectHero(page, 1, 1);
  await expect(streakLine(page, "Найдовша активна серія 1 день")).toBeVisible();

  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@critical routine: серія і заморозка через кілька днів", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Читати", { recurrence: "Щодня", fromEmptyDay: true });

  // 2..9 листопада: 8 днів поспіль.
  for (let day = 2; day <= 9; day++) {
    if (day > 2) await openDay(page, kyivMorning(day), "Читати");
    await markDone(page, "Читати");
    await expect(
      streakLine(page, `Найдовша активна серія ${dayWord(day - 1)}`),
    ).toBeVisible();
  }
  // 10-го пропуск; 11..13 знову відмічено: заморозка рятує серію → 11 днів.
  for (let day = 11; day <= 13; day++) {
    await openDay(page, kyivMorning(day), "Читати");
    await markDone(page, "Читати");
  }
  await expect(
    streakLine(page, "Найдовша активна серія 11 днів"),
  ).toBeVisible();

  // 14-го і 15-го пропуск: два дні поспіль заморозка не прощає.
  await openDay(page, kyivMorning(16), "Читати");
  await expect(page.getByText(/^Найдовша активна серія /)).toHaveCount(0);
  await markDone(page, "Читати");
  await expect(streakLine(page, "Найдовша активна серія 1 день")).toBeVisible();

  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@routine routine: «Не зміг» виводить день зі знаменника й не рве серію", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Читати", { recurrence: "Щодня" });
  await addHabit(page, "Біг", { recurrence: "Щодня" });
  await markDone(page, "Читати");
  await markDone(page, "Біг");

  // 3-го: Біг заявлено як «не зміг» через хворобу.
  await openDay(page, kyivMorning(3), "Біг");
  await markDone(page, "Читати");
  await expectHero(page, 1, 2);
  await heroButton(page).click();
  const report = page.getByRole("dialog").last();
  await expect(report.getByText("Денний звіт")).toBeVisible();
  await report.getByRole("button", { name: "Не зміг", exact: true }).click();
  await report.getByRole("button", { name: "Хворів", exact: true }).click();
  await report.getByRole("button", { name: "Закрити" }).click();
  await expect(heroButton(page)).toHaveAccessibleName(
    /^Прогрес дня: 1 з 1, 1 пропуск\./,
  );

  // 4-го: серія Бігу не обірвана і заморозка не витрачена.
  await openDay(page, kyivMorning(4), "Біг");
  await markDone(page, "Читати");
  await markDone(page, "Біг");
  await expectHero(page, 2, 2);
  const details = await openDetails(page, "Біг");
  await expect(details.getByText("2 дні поспіль")).toBeVisible();
  await expect(
    details.getByText(/^1 заморозка з 4 · наступна через 5 виконань$/),
  ).toBeVisible();

  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@routine routine: лічильник «Ціль на день» 3", async ({ page }) => {
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Вода", {
    recurrence: "Щодня",
    before: async (dialog) => {
      await dialog.getByRole("button", { name: /Більше опцій/ }).click();
      await dialog.getByLabel("Ціль на день").fill("3");
      await dialog.getByLabel("Одиниця").fill("склянки");
    },
  });

  const add = page.getByRole("button", { name: "Додати: Вода", exact: true });
  const subtract = page.getByRole("button", {
    name: "Відняти: Вода",
    exact: true,
  });
  await add.click();
  await add.click();
  await expect(page.getByText(/2 з 3/).first()).toBeVisible();
  await expectHero(page, 0, 1);

  await add.click();
  await expect(page.getByText(/3 з 3/).first()).toBeVisible();
  await expectHero(page, 1, 1);

  await subtract.click();
  await expect(page.getByText(/2 з 3/).first()).toBeVisible();
  await expectHero(page, 0, 1);

  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@routine routine: «Разів на тиждень» ховається після квоти і вертається в понеділок", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  // «Опора» щодня: за нею відрізняємо «дані завантажились» від порожнього стану.
  await addHabit(page, "Опора", { recurrence: "Щодня" });
  await addHabit(page, "Тренування", {
    recurrence: "Разів на тиждень",
    before: async (dialog) => {
      await dialog
        .getByRole("radio", { name: "3 рази на тиждень", exact: true })
        .click();
    },
  });

  // Пн, Вт, Ср: три відмітки на тижні.
  await markDone(page, "Тренування");
  for (const day of [3, 4]) {
    await openDay(page, kyivMorning(day), "Опора");
    await markDone(page, "Тренування");
  }
  // Ср: після третьої відмітки рядок ще на місці (сьогодні зроблено).
  await expect(habitRow(page, "Тренування")).toBeVisible();

  for (const day of [5, 8]) {
    await openDay(page, kyivMorning(day), "Опора");
    await expect(habitRow(page, "Тренування")).toHaveCount(0);
  }
  await openDay(page, kyivMorning(9), "Опора");
  await expect(habitRow(page, "Тренування")).toBeVisible();

  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@routine routine: пауза з датою «По» ховає звичку в дні паузи", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(3));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Опора", { recurrence: "Щодня" });
  await addHabit(page, "Читати", { recurrence: "Щодня" });

  // Сьогодні не відмічено: «З» за замовчуванням сьогодні.
  let details = await openDetails(page, "Опора");
  await expect(details.getByLabel("З", { exact: true })).toHaveValue(
    "2026-11-03",
  );
  await details.getByRole("button", { name: "Закрити" }).click();

  // Сьогодні вже відмічено: «З» за замовчуванням завтра.
  await markDone(page, "Читати");
  details = await openDetails(page, "Читати");
  await details.getByRole("button", { name: /^Пауза/ }).click();
  const from = details.getByLabel("З", { exact: true });
  await expect(from).toHaveValue("2026-11-04");
  await details.getByLabel("По (необовʼязково)").fill("2026-11-05");
  await details.getByRole("button", { name: "Поставити паузу" }).click();
  await details.getByRole("button", { name: "Закрити" }).click();

  for (const day of [4, 5]) {
    await openDay(page, kyivMorning(day), "Опора");
    await expect(habitRow(page, "Читати")).toHaveCount(0);
  }
  await openDay(page, kyivMorning(6), "Опора");
  await expect(habitRow(page, "Читати")).toBeVisible();

  expect(errors, "Uncaught page errors").toEqual([]);
});

test.describe("перехід через північ", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("@routine routine: відкрита вкладка після 00:00 показує новий день", async ({
    page,
  }) => {
    // 23:30 за Лос-Анджелесом (PST, UTC-8) 3 листопада.
    const { errors } = await prepareRoutinePage(
      page,
      "2026-11-03T23:30:00-08:00",
    );
    await page.goto("/routine", { waitUntil: "domcontentloaded" });
    await addHabit(page, "Зарядка", { recurrence: "Щодня" });
    await addHabit(page, "Медитація", { recurrence: "Щодня" });
    await markDone(page, "Зарядка");
    await expectHero(page, 1, 2);
    await expect(
      page.getByRole("button", {
        name: "Вівторок, 3 листопада (сьогодні)",
        pressed: true,
      }),
    ).toBeVisible();

    // 00:05 4 листопада без reload; вкладка повертається в фокус.
    await page.clock.setSystemTime(new Date("2026-11-04T00:05:00-08:00"));
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    await expect(
      page.getByRole("button", {
        name: "Середа, 4 листопада (сьогодні)",
        pressed: true,
      }),
    ).toBeVisible();
    await expectHero(page, 0, 2);
    await expect(habitToggle(page, "Зарядка")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    expect(errors, "Uncaught page errors").toEqual([]);
  });
});

test("@routine routine: «Відмітити всі» → «Скасувати» повертає стан", async ({
  page,
}) => {
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Читати", { recurrence: "Щодня" });
  await addHabit(page, "Біг", { recurrence: "Щодня" });
  await expectHero(page, 0, 2);

  await page.getByRole("button", { name: "Відмітити всі" }).click();
  await expectHero(page, 2, 2);
  const tray = page.getByTestId("toast-tray");
  await expect(tray.getByText("Відмічено звичок: 2")).toBeVisible();

  await tray.getByRole("button", { name: "Скасувати", exact: true }).click();
  await expectHero(page, 0, 2);
  await expect(habitToggle(page, "Читати")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(habitToggle(page, "Біг")).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  expect(errors, "Uncaught page errors").toEqual([]);
});

test("@routine routine: видалення звички з відмітками → «Повернути» → reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Опора", { recurrence: "Щодня" });
  await addHabit(page, "Зарядка", { recurrence: "Щодня" });
  await markDone(page, "Зарядка");

  const details = await openDetails(page, "Зарядка");
  await details.getByRole("button", { name: "Видалити", exact: true }).click();
  await page
    .getByRole("button", { name: "Видалити", exact: true })
    .last()
    .click();
  await expect(habitRow(page, "Зарядка")).toHaveCount(0);

  await page
    .getByTestId("toast-tray")
    .getByRole("button", { name: "Повернути", exact: true })
    .click();
  await expect(habitRow(page, "Зарядка")).toBeVisible();

  await reloadRoutine(page, "Зарядка", { barrier: true });
  await expect(habitToggle(page, "Зарядка")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectHero(page, 1, 2);

  expect(errors, "Uncaught page errors").toEqual([]);
});

// Гість із наявними звичками після reload не бачить «Звичок ще немає» ні в
// одному кадрі: гейт порожнього стану відпускається лише рендером, у якому вже
// є прочитані дані (`useSqliteReadBoot`: `flushSync` перед `settle`). Перевіряємо
// три екрани, бо кожен має власну підписку на стан.
test("@routine routine: гість після reload не бачить «Звичок ще немає»", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  await addHabit(page, "Читати", { recurrence: "Щодня" });
  await addHabit(page, "Біг", { recurrence: "Щодня" });
  await markDone(page, "Читати");
  // Тест про читання наявних даних, не про реплей журналу (його покриває
  // `@critical` «відмітка → reload»): спершу всі записи мусять лягти на диск.
  await waitForRoutineJournalDrained(page);

  // Спостерігач ставиться до наступного завантаження: від DOMContentLoaded і до
  // появи назви звички в DOM фіксує, чи бодай раз був порожній стан.
  // Опитування з боку Node пропустило б вікно в кілька кадрів.
  await page.addInitScript(() => {
    const w = window as unknown as { __routineEmptyFlash?: boolean };
    w.__routineEmptyFlash = false;
    let settled = false;
    const check = () => {
      if (settled) return;
      const text = document.body?.textContent ?? "";
      if (text.includes("Читати")) {
        settled = true;
        observer.disconnect();
        return;
      }
      if (text.includes("Звичок ще немає")) {
        w.__routineEmptyFlash = true;
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });

  for (const path of ["/routine", "/routine/habits", "/routine/stats"]) {
    await gotoWithAbortRetry(page, path);
    // innerText ігнорує прихований вміст (sr-only дубль назви на /habits).
    await page.waitForFunction(
      () => document.body.innerText.includes("Читати"),
      null,
      { timeout: 30_000 },
    );
    const flashed = await page.evaluate(
      () =>
        (window as unknown as { __routineEmptyFlash?: boolean })
          .__routineEmptyFlash,
    );
    expect(
      flashed,
      `${path}: порожній стан «Звичок ще немає» мигнув до появи списку`,
    ).toBe(false);
  }

  expect(errors, "Uncaught page errors").toEqual([]);
});

/** «1 день», «2 дні», «5 днів» для рядка «Найдовша активна серія …». */
function dayWord(n: number): string {
  if (n === 0) return "0 днів";
  if (n === 1) return "1 день";
  if (n >= 2 && n <= 4) return `${n} дні`;
  return `${n} днів`;
}
