import { expect, test } from "@playwright/test";

import { seedFTUX } from "../utils/seedFTUX";
import {
  collectPageErrors,
  settleToasts,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

test("@critical finyk: planning route opens the limit/goal form", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux", {
    extra: { finyk_manual_only_v1: "1" },
  });
  const errors = await collectPageErrors(page);

  await page.goto("/finyk/budgets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");

  const nav = page.getByRole("navigation", { name: "Розділи Фініка" });
  await expect(nav.getByRole("button", { name: "План" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Планування додає кутова кнопка: аркуш «Підписка / Ліміт / Ціль»
  // (redesign v3.2, позиція 03), без «+ Запланувати» внизу сторінки.
  // Доступне імʼя рядка містить і підпис, і опис, тому якір.
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Ліміт/ })
    .click();
  await expect(
    page.getByRole("form", { name: "Новий ліміт бюджету" }),
  ).toBeVisible();
  await expect(page.getByLabel("Період", { exact: true })).toBeVisible();
  // `exact: true` — інакше підрядкове зіставлення accessible name може
  // зачепити інший елемент форми з тим самим словом.
  await expect(page.getByLabel("Ліміт", { exact: true })).toBeVisible();

  expect(errors, "Uncaught page errors on Finyk planning add flow").toEqual([]);
});

test("@storage комбінований ліміт зберігається після видалення категорії та скасування", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(90_000);
  const name = `Хобі ${crypto.randomUUID().slice(0, 8)}`;
  const budgetName = `Місячний ліміт ${name}`;
  const settings = "/?tab=settings&group=modules#settings-finyk";
  const plan = "/finyk/budgets";
  const manager = page.getByRole("button", { name: /^Власні категорії/ });
  const sheet = page.getByRole("dialog", { name: "Власні категорії" });
  const remove = sheet.getByRole("button", {
    name: `Видалити категорію: ${name}`,
  });
  const budget = page.getByRole("article", { name: budgetName, exact: true });
  const breakdown = budget.getByRole("list", { name: "Витрати по категоріях" });
  const confirm = page.getByRole("alertdialog", {
    name: "Видалити категорію?",
  });
  const removeCategory = async () => {
    await page.goto(settings);
    await waitForInitialSqliteRefresh(page, "finyk");
    await manager.click();
    await remove.click();
    await confirm
      .getByRole("button", { name: "Видалити", exact: true })
      .click();
    await expect(remove).toHaveCount(0);
  };

  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto(settings);
  await waitForInitialSqliteRefresh(page, "finyk");
  await manager.click();
  await sheet
    .getByRole("textbox", { name: "Назва нової категорії" })
    .fill(name);
  await sheet.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(remove).toBeVisible();
  await settleToasts(page);

  await page.goto(plan);
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Ліміт/ })
    .click();
  const form = page.getByRole("form", { name: "Новий ліміт бюджету" });
  await form
    .getByRole("combobox", { name: "Обери категорію" })
    .selectOption({ label: name });
  await form
    .getByRole("combobox", { name: "Додай ще категорію" })
    .selectOption({ label: "Продукти" });
  await form.getByPlaceholder("Назва", { exact: true }).fill(budgetName);
  await form.getByLabel("Ліміт", { exact: true }).fill("1500");
  await form.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(breakdown).toContainText(name);
  await expect(breakdown).toContainText("Продукти");
  await settleToasts(page);

  await removeCategory();
  await page
    .getByTestId("toast-tray")
    .getByRole("button", { name: "Скасувати", exact: true })
    .click();
  await expect(remove).toBeVisible();
  await settleToasts(page);

  await page.reload();
  await waitForInitialSqliteRefresh(page, "finyk");
  await manager.click();
  await expect(remove).toBeVisible();
  await page.goto(plan);
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect(breakdown).toContainText(name);
  await expect(breakdown).toContainText("Продукти");

  await removeCategory();
  await settleToasts(page);
  await page.goto(plan);
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect(budget).toBeVisible();
  await expect(breakdown).toHaveCount(0);
  await budget.getByRole("button", { name: new RegExp(budgetName) }).click();
  const edit = page.getByRole("dialog", { name: budgetName });
  await expect(
    edit.getByRole("button", { name: "Прибрати категорію Продукти" }),
  ).toBeVisible();
  await expect(
    edit.getByRole("button", { name: `Прибрати категорію ${name}` }),
  ).toHaveCount(0);
});

test("@storage ручна витрата зберігає категорію після скасування її видалення", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(90_000);
  const suffix = crypto.randomUUID().slice(0, 8);
  const category = `Майстерня ${suffix}`;
  const expense = `Фарби ${suffix}`;
  const settings = "/?tab=settings&group=modules#settings-finyk";
  const transactions = "/finyk/transactions";
  const manager = page.getByRole("button", { name: /^Власні категорії/ });
  const categories = page.getByRole("dialog", { name: "Власні категорії" });
  const remove = categories.getByRole("button", {
    name: `Видалити категорію: ${category}`,
  });
  const row = page.getByRole("button", { name: new RegExp(`^${expense}`) });
  const loadTransactions = async () => {
    await page.goto(transactions);
    await waitForInitialSqliteRefresh(page, "finyk");
    const today = page.getByRole("button", { name: /^Сьогодні/ });
    await expect(today).toBeVisible();
    if ((await today.getAttribute("aria-expanded")) === "false") {
      await today.click();
    }
  };
  const removeCategory = async () => {
    await page.goto(settings);
    await waitForInitialSqliteRefresh(page, "finyk");
    await manager.click();
    await remove.click();
    await page
      .getByRole("alertdialog", { name: "Видалити категорію?" })
      .getByRole("button", { name: "Видалити", exact: true })
      .click();
    await expect(remove).toHaveCount(0);
  };

  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto(settings);
  await waitForInitialSqliteRefresh(page, "finyk");
  await manager.click();
  await categories
    .getByRole("textbox", { name: "Назва нової категорії" })
    .fill(category);
  await categories.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(remove).toBeVisible();
  await settleToasts(page);

  await page.goto(transactions);
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Вручну/ })
    .click();
  const form = page.getByRole("dialog", { name: "Додати витрату" });
  await form.getByLabel("Сума ₴").fill("125");
  await form.getByLabel("Назва").fill(expense);
  await form.getByLabel("Категорія", { exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Категорія", exact: true });
  await picker
    .getByRole("textbox", { name: "Знайди категорію" })
    .fill(category);
  await picker.getByRole("button", { name: category, exact: true }).click();
  await form
    .getByRole("button", { name: "Додати витрату", exact: true })
    .click();
  await expect(form).toBeHidden();
  await settleToasts(page);
  await loadTransactions();
  await expect(row).toContainText(category);

  await removeCategory();
  await page
    .getByTestId("toast-tray")
    .getByRole("button", { name: "Скасувати", exact: true })
    .click();
  await expect(remove).toBeVisible();
  await settleToasts(page);
  await loadTransactions();
  await expect(row).toContainText(category);

  await removeCategory();
  await settleToasts(page);
  await loadTransactions();
  await expect(row).toContainText("Інше");
});

test("finyk: CSV-виписка з CR показує всі операції в попередньому перегляді", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/transactions");
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Документи/ })
    .click();
  const upload = page.getByRole("dialog", { name: "Додати документи" });
  const csv = [
    "Дата i час операції,Деталі операції,МСС,Сума в валюті картки (UAH),Сума в валюті операції,Валюта операції,Курс обміну,Сума комісій (UAH),Сума кешбеку (UAH),Залишок після операції",
    "15.01.2026 14:32:10,Крамниця,5411,-125.50,-125.50,UAH,1,0.00,0.00,5000.00",
    "16.01.2026 09:00:00,Книгарня,5942,-230.00,-230.00,UAH,1,0.00,0.00,4770.00",
  ].join("\r");
  await upload.getByLabel("Завантажити виписку файлом").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });
  const review = page.getByRole("dialog", { name: "Перевір рядки" });
  const descriptions = review.getByPlaceholder("Опис", { exact: true });
  await expect(descriptions).toHaveCount(2);
  await expect(descriptions.nth(0)).toHaveValue("Крамниця");
  await expect(descriptions.nth(1)).toHaveValue("Книгарня");
});

test("@storage журнал активу зберігає відновлену подію після перезавантаження", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  const name = `Резерв ${crypto.randomUUID().slice(0, 8)}`;
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/assets");
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Актив/ })
    .click();
  const form = page.getByRole("dialog", { name: "Новий актив" });
  await form.getByRole("radio", { name: /^Фонд/ }).click();
  await form.getByRole("textbox", { name: "Назва активу" }).fill(name);
  await form.getByRole("textbox", { name: "Скільки вклав" }).fill("1000");
  await form.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(form).toBeHidden();

  const row = page.getByRole("button", { name: new RegExp(`^${name}`) });
  const journal = page.getByRole("button", {
    name: `Історія активу «${name}»`,
  });
  const deleteIncome = page.getByRole("button", {
    name: /^Видалити подію «Дохід»/,
  });
  await row.click();
  await journal.click();
  await page.getByRole("radio", { name: "Дохід", exact: true }).click();
  await page.getByRole("textbox", { name: "Сума", exact: true }).fill("125,50");
  await page.getByRole("button", { name: "Записати", exact: true }).click();
  await expect(deleteIncome).toBeVisible();
  await deleteIncome.click();
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  await expect(deleteIncome).toBeVisible();
  await settleToasts(page);

  await page.reload();
  await waitForInitialSqliteRefresh(page, "finyk");
  await row.click();
  await journal.click();
  await expect(deleteIncome).toBeVisible();
  await expect(page.getByText(/Дохід · 125,50/)).toBeVisible();
});

test("@storage депозит лишається закритим після скасування повторного відкриття", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(75_000);
  const name = `Депозит ${crypto.randomUUID().slice(0, 8)}`;
  const row = page.getByRole("button", { name: new RegExp(`^${name}`) });
  const closedGroup = page.getByRole("button", { name: /^Закриті \(\d+\)$/ });
  const reopen = page.getByRole("button", { name: `Відкрити знову «${name}»` });

  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/assets");
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Актив/ })
    .click();
  const form = page.getByRole("dialog", { name: "Новий актив" });
  await form.getByRole("radio", { name: /^Депозит/ }).click();
  await form.getByRole("textbox", { name: "Назва активу" }).fill(name);
  await form.getByRole("textbox", { name: "Скільки вклав" }).fill("1000");
  await form.getByLabel("Відсотки з", { exact: true }).fill("2024-01-01");
  await form.getByLabel("Ставка, % річних", { exact: true }).fill("10");
  await form.getByLabel("Кінець строку", { exact: true }).fill("2024-02-01");
  await form.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(form).toBeHidden();

  await row.click();
  await page.getByRole("button", { name: `Закрити актив «${name}»` }).click();
  await expect(row).toHaveCount(0);
  await settleToasts(page);
  await closedGroup.click();
  await row.click();
  await reopen.click();
  await expect(row).toContainText("Строк минув");

  await page
    .getByTestId("toast-tray")
    .getByRole("button", { name: "Повернути", exact: true })
    .click();
  await expect(closedGroup).toBeVisible();
  await settleToasts(page);
  await page.reload();
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect(row).toHaveCount(0);
  await closedGroup.click();
  await row.click();
  await expect(reopen).toBeVisible();
});

test("@critical finyk: assets route opens subscription form", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux", {
    extra: { finyk_manual_only_v1: "1" },
  });
  const errors = await collectPageErrors(page);

  await page.goto("/finyk/budgets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");

  const nav = page.getByRole("navigation", { name: "Розділи Фініка" });
  await expect(nav.getByRole("button", { name: "План" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Підписки живуть у Плануванні (2026-09-03). Вхід - рядок «Підписка»
  // аркуша кутової кнопки (redesign v3.2, позиція 03); він сигналить у
  // `PlanningSubscriptions`, той розгортає секцію і відкриває форму.
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Підписка/ })
    .click();
  await expect(page.getByLabel("Назва підписки")).toBeVisible();
  await expect(page.getByLabel("Пошук операції за описом")).toBeVisible();
  await expect(page.getByLabel("День списання (1-31)")).toBeVisible();

  expect(errors, "Uncaught page errors on Finyk assets add flow").toEqual([]);
});

test.describe("Розклад збережених підписок", () => {
  test.use({
    storageState: { cookies: [], origins: [] },
    timezoneId: "Pacific/Kiritimati",
  });

  test("finyk: subscription dates follow Kyiv while the device is a day ahead", async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date("2026-01-05T10:00:00Z"));
    const name = "Річна підписка на січень";
    const monthlyName = "Щомісячна підписка на шосте";
    await seedFTUX(page, "post-ftux", {
      extra: { finyk_manual_only_v1: "1" },
    });
    const errors = await collectPageErrors(page);
    const backup = {
      kind: "hub-backup",
      schemaVersion: 1,
      exportedAt: "2026-01-05T10:00:00Z",
      finyk: {
        version: 3,
        subscriptions: [
          {
            id: "yearly-legacy",
            name,
            billingDay: 1,
            period: "yearly",
            linkedTxId: "manual_annual-charge",
            currency: "UAH",
          },
          {
            id: "monthly-unpaid",
            name: monthlyName,
            billingDay: 6,
            currency: "UAH",
            expectedAmount: 2500,
          },
        ],
        manualExpenses: [
          {
            id: "annual-charge",
            description: name,
            amount: 420,
            category: "subscriptions",
            date: "2025-12-30",
            kind: "expense",
          },
        ],
      },
    };
    await page.goto("/?tab=settings#settings-privacy", {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.getByRole("button", { name: "Відновити з файлу" }),
    ).toBeEnabled({ timeout: 15_000 });
    await page
      .locator('input[type="file"][accept*="application/json"]')
      .setInputFiles({
        name: "subscription-backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(backup)),
      });
    await Promise.all([
      page.waitForEvent("framenavigated", {
        predicate: (frame) => frame === page.mainFrame(),
      }),
      page.getByRole("button", { name: "Додати відсутнє" }).click(),
    ]);
    await page.goto("/finyk/budgets?section=subscriptions", {
      waitUntil: "domcontentloaded",
    });
    await waitForInitialSqliteRefresh(page, "finyk");

    const subscription = page.getByRole("article", { name, exact: true });
    await expect(subscription.getByText(/^Останнє:/)).toBeVisible();
    await expect(subscription.getByText(/1 січня 2027/)).toBeVisible();
    const monthly = page.getByRole("article", {
      name: monthlyName,
      exact: true,
    });
    await expect(monthly.getByText(/Завтра · 6-го/)).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: new RegExp(`${monthlyName}.*завтра`, "i"),
      }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("Пакетний вибір у Фініку", () => {
  // Кожна спроба починає з порожнього списку без даних спільного smoke-акаунта.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("@critical finyk: панель дій залишає доступними всі рядки короткого списку", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 393, height: 727 });
    await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
    await page.goto("/finyk/transactions");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    for (const title of ["Кава", "Чай", "Вода"]) {
      await page
        .getByTestId("corner-action")
        .getByRole("button", { name: "Додати" })
        .click();
      await page
        .getByTestId("add-sources")
        .getByRole("button", { name: /^Вручну/ })
        .click();
      const sheet = page.getByRole("dialog", { name: "Додати витрату" });
      await sheet.getByLabel("Сума ₴").fill("25");
      await sheet.getByLabel("Назва").fill(title);
      await sheet
        .getByRole("button", { name: "Додати витрату", exact: true })
        .click();
      await expect(sheet).toBeHidden();
      await settleToasts(page);
    }
    await button("Вибрати кілька").click();
    const day = page.getByRole("button", { name: /^Сьогодні/ });
    if ((await day.getAttribute("aria-expanded")) === "false")
      await day.click();
    for (const title of ["Чай", "Вода", "Кава"]) {
      const row = page.getByRole("button", {
        name: new RegExp("^Вибрати: " + title + ","),
      });
      await row.click();
      await expect(row).toHaveAttribute("aria-pressed", "true");
    }
    await expect(
      page.getByRole("region", { name: "Дії з вибраними операціями" }),
    ).toBeVisible();
    await expect(page.getByText("Обрано 3", { exact: true })).toBeVisible();
    await button("Ще").click();
    await page.getByRole("button", { name: /^Видалити 3/ }).click();
    await button("Лишити").click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
  });
});
