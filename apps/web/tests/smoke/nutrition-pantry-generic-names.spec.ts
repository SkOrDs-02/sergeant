import { test, expect, type Page } from "@playwright/test";

/**
 * Service Worker вимкнено на рівні спеки. `page.route()` не перехоплює
 * запити, які йдуть через SW: у трейсах CI-падінь `GET …/silpo/receipts/r-2`
 * двічі поспіль летів без `_frameref` (тобто з SW) повз мок на реальний
 * бекенд і ловив 401, після чого аркуш показував «У цьому чеку немає
 * позицій». Один диспетчер маршрутів (#972) прибрав гонку між патернами,
 * але не цей обхід. Той самий прийом уже стоїть у
 * `billing-checkout-smoke.spec.ts`.
 */
test.use({ serviceWorkers: "block" });

/**
 * Комора: родові назви, картка продукту з варіантами, нові категорії.
 * Клік-через зі спеки `docs/work/specs/pantry-generic-names.md`
 * § Верифікація.
 *
 * Демо-режим замість реального входу: сценарій нічого не питає в сервера,
 * крім трьох Сільпо-ендпойнтів, і ті замокані. Той самий фолк auth-bypass,
 * що вже несе `demo-mode-smoke.spec.ts` — тому й `storageState` тут
 * порожній, а не пре-запечений `hub-user`.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const DEMO_LS: Record<string, string> = {
  hub_demo_seeded_social_v1: "1",
  hub_demo_cleanup_v1_done: "1",
  hub_onboarding_done_v1: "1",
  // Банер згоди на аналітику не має перекривати UI під тестом (рішення «ні»).
  "sergeant.analytics_consent_decision.v1": JSON.stringify({ v: "denied" }),
  hub_first_real_entry_v1: "1",
  "sergeant.whatsNew.lastSeenId.v1": "2026-05-06-cold-start",
};

const RECEIPT_ID = "r-1";

/** Рядки реального чека — рівно ті, що в таблиці § Рішення 3 спеки. */
const RECEIPT_ITEMS = [
  {
    id: 1,
    name: "Молоко Яготинське 2.6% 900г",
    qty: 1,
    // Реальний чек Сільпо віддає молоко в ГРАМАХ. Саме тому позиція має
    // зійтись із «Молоко Галичина 1%» у літрах через щільність, а не
    // лишитись окремим рядком.
    unit: "900г",
    priceKop: 4200,
    categorySlug: null,
    barcode: null,
  },
  {
    id: 2,
    name: "Насіння Roni гарбуза",
    qty: 1,
    unit: "100г",
    priceKop: 5500,
    categorySlug: null,
    barcode: null,
  },
  {
    id: 3,
    name: "Напій енергетичний Red Bull",
    qty: 1,
    unit: "0,25л",
    priceKop: 6000,
    categorySlug: null,
    barcode: null,
  },
];

/** Другий чек — інший бренд молока, щоб позиція виросла до двох варіантів. */
const SECOND_RECEIPT_ID = "r-2";
const SECOND_RECEIPT_ITEMS = [
  {
    id: 11,
    name: "Молоко Галичина 1%",
    qty: 1,
    unit: "1л",
    priceKop: 4400,
    categorySlug: null,
    barcode: null,
  },
];

/** Форма рядка списку чеків — рівно `SilpoReceiptSummaryDtoSchema`. */
function summary(receiptId: string, purchasedAt: string, totalKop: number) {
  return {
    receiptId,
    purchasedAt,
    storeId: null,
    channel: "offline" as const,
    paymentHint: null,
    totalKop,
    transactionId: null,
  };
}

/**
 * Один обробник на весь `/silpo/receipts*`-простір, а не чотири окремі
 * `page.route()` з частково пересічними glob/regex-патернами на той самий
 * префікс. Playwright матчить кілька зареєстрованих маршрутів на один
 * запит у порядку LIFO — окремі patterns для списку, `r-1` і `r-2` не мали
 * пересікатись логічно, але саме на цій парі детально й консистентно (за
 * доказом із трейсів трьох CI-падінь: `GET .../silpo/receipts/r-2` завжди
 * летів НЕ мокнутим на реальний бекенд і ловив 401) щось у матчингу
 * розходилось. Один патерн + диспетч по URL усередині прибирає саму
 * можливість такого — тут просто нема кількох маршрутів, між якими можна
 * розійтись.
 */
async function mockSilpo(page: Page) {
  // Підключене Сільпо буває лише із сесією: `useSilpoSyncState` питає стан
  // тільки для `authenticated` (useSessionReady, FULL-20261119-PERF-1), тож
  // мокаємо і `/me`, інакше кнопка «З покупок Сільпо» не зʼявиться.
  await page.route("**/api/v1/me", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: "demo-silpo-user",
          email: "demo@example.com",
          name: "Demo",
          image: null,
          emailVerified: true,
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      }),
    }),
  );
  await page.route("**/silpo/sync-state", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "connected",
        accessTokenExpiresAt: null,
        lastSyncAt: "2026-08-28T10:00:00.000Z",
        lastFailedAt: null,
        lastErrorCode: null,
        receiptsCount: 2,
      }),
    }),
  );
  await page.route(/\/silpo\/receipts(\/|\?|$)/, (route) => {
    const url = route.request().url();
    // fe3984980: підтвердження поповнення спершу бронює позиції на сервері
    // (`POST …/:id/pantry-claim`), і в комору пишеться лише `claimedItemIds`
    // з відповіді. Без цього обробника POST падав у гілку деталі чека нижче,
    // відповідь не проходила `SilpoPantryClaimResponseSchema`, а аркуш
    // показував тост збою замість запису в комору.
    if (/\/pantry-claim(\?|$)/.test(url)) {
      const body = route.request().postDataJSON() as { itemIds: number[] };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ claimedItemIds: body.itemIds }),
      });
    }
    if (/\/pantry-release(\?|$)/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    }
    if (url.includes(`/silpo/receipts/${SECOND_RECEIPT_ID}`)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...summary(SECOND_RECEIPT_ID, "2026-08-21T10:00:00.000Z", 4400),
          items: SECOND_RECEIPT_ITEMS,
        }),
      });
    }
    if (url.includes(`/silpo/receipts/${RECEIPT_ID}`)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...summary(RECEIPT_ID, "2026-08-28T10:00:00.000Z", 15700),
          items: RECEIPT_ITEMS,
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [
          summary(RECEIPT_ID, "2026-08-28T10:00:00.000Z", 15700),
          summary(SECOND_RECEIPT_ID, "2026-08-21T10:00:00.000Z", 4400),
        ],
        nextCursor: null,
      }),
    });
  });
}

async function seedDemo(page: Page) {
  await page.addInitScript((entries: Record<string, string>) => {
    try {
      for (const [k, v] of Object.entries(entries)) {
        window.localStorage.setItem(k, v);
      }
    } catch {
      /* ignore — incognito storage quotas, etc. */
    }
  }, DEMO_LS);
}

test("@critical pantry: назва з чека згортається до родової, варіанти розгортаються", async ({
  page,
}) => {
  await seedDemo(page);
  await mockSilpo(page);

  await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });

  // 1. Аркуш поповнення показує, під яку назву ляже позиція.
  await page
    .getByRole("button", { name: "З покупок Сільпо" })
    .click({ timeout: 60_000 });

  const milkRow = page
    .getByRole("listitem")
    .filter({ hasText: "Молоко Яготинське" });
  await expect(milkRow).toContainText("Ляже як", { timeout: 15_000 });
  await expect(milkRow).toContainText("Молоко");
  await expect(
    milkRow.getByRole("button", { name: "лишити повну" }),
  ).toBeVisible();

  // Напої згортання не проходять — бренд там змінює суть продукту.
  const energyRow = page.getByRole("listitem").filter({ hasText: "Red Bull" });
  await expect(energyRow).not.toContainText("Ляже як");

  // 2. Підтвердження кладе в комору РОДОВУ назву.
  await page.getByRole("button", { name: /Додати в комору/ }).click();
  await expect(
    page.getByRole("button", { name: /^Редагувати Молоко$/ }),
  ).toBeVisible({ timeout: 15_000 });

  // 5. Насіння гарбуза лежить у «Горіхи та насіння», не в «Овочах».
  await expect(page.getByText("Горіхи та насіння")).toBeVisible();

  // 3. Друге поповнення іншим брендом не створює другої позиції.
  // Наповнена комора ховає форму додавання в аркуш за кнопкою шапки списку.
  await page.getByRole("button", { name: "Додати продукти" }).click();
  await page.getByRole("button", { name: "З покупок Сільпо" }).click();
  await page.getByRole("radio", { name: /21 серп\./ }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Молоко Галичина" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /Додати в комору/ }).click();
  await page
    .getByRole("dialog", { name: "Додати продукти" })
    .getByRole("button", { name: "Закрити" })
    .click();

  await expect(
    page.getByRole("button", { name: /^Редагувати Молоко$/ }),
  ).toHaveCount(1, { timeout: 15_000 });

  // 4. Розгортання показує обидві покупки з кількостями.
  //
  // Заразом видно обидва рівні шкали одиниць: сума виїхала в літри
  // (900 г / 1.03 + 1000 мл = 1874 мл → «1,87 л»), а окремі покупки нижче
  // порога 1000 лишились у мілілітрах, щоб їх було видно як доданки.
  await expect(page.getByText(/1,87\s*л/)).toBeVisible();
  await page.getByRole("button", { name: "Показати покупки" }).click();
  await expect(page.getByText("Молоко Яготинське 2.6% 900г")).toBeVisible();
  await expect(page.getByText("Молоко Галичина 1%")).toBeVisible();
  await expect(page.getByText(/874\s*мл/)).toBeVisible();

  // 9. Перейменування позиції не втрачає варіантів — друга страховка
  // проти помилки евристики.
  await page.getByRole("button", { name: /^Редагувати Молоко$/ }).click();
  // `exact: true` обовʼязковий: `getByLabel` за замовчуванням матчить
  // ПІДРЯДКОМ, а на цьому ж екрані живе поле додавання продукту з
  // доступною назвою «Назва продукту» (`PantryCard`). Без `exact` локатор
  // ловить обидва і падає на strict-mode violation — саме це й сталось,
  // щойно тому полю додали `aria-label` замість самого placeholder.
  // Поле назви згорнуте під «Назва й одиниця»: частіше міняють кількість.
  await page.getByRole("button", { name: /Назва й одиниця/ }).click();
  const nameField = page.getByLabel("Назва", { exact: true });
  await nameField.fill("Молочко");
  await page.getByRole("button", { name: "Зберегти" }).click();

  await expect(
    page.getByRole("button", { name: /^Редагувати Молочко$/ }),
  ).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Показати покупки" }).click();
  await expect(page.getByText("Молоко Яготинське 2.6% 900г")).toBeVisible();
  await expect(page.getByText("Молоко Галичина 1%")).toBeVisible();
});

/**
 * Кроки 6-8 § Верифікація: чіп «З комори» сіє РОДОВУ назву в пошук, а
 * збереження прийому їжі з позиції на два варіанти показує вибір, з якого
 * списати.
 *
 * Окремим тестом, а не хвостом попереднього: тут інша поверхня (аркуш
 * прийому їжі), і злиття їх в один сценарій зробило б падіння
 * неінформативним — «щось із коморою» замість «діалог не зʼявився».
 */
test("@critical pantry: списання з позиції на два варіанти питає, з якого", async ({
  page,
}) => {
  await seedDemo(page);
  await mockSilpo(page);

  await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });

  // Комора з ДВОМА покупками молока — стан, у якому діалог має зʼявитись.
  await page
    .getByRole("button", { name: "З покупок Сільпо" })
    .click({ timeout: 60_000 });
  await page.getByRole("button", { name: /Додати в комору/ }).click();
  await expect(
    page.getByRole("button", { name: /^Редагувати Молоко$/ }),
  ).toBeVisible({ timeout: 20_000 });

  // Наповнена комора ховає форму додавання в аркуш за кнопкою шапки списку.
  await page.getByRole("button", { name: "Додати продукти" }).click();
  await page.getByRole("button", { name: "З покупок Сільпо" }).click();
  await page.getByRole("radio", { name: /21 серп\./ }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Молоко Галичина" }),
  ).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Додати в комору/ }).click();
  await page
    .getByRole("dialog", { name: "Додати продукти" })
    .getByRole("button", { name: "Закрити" })
    .click();
  await expect(page.getByText(/1,87\s*л/)).toBeVisible({ timeout: 20_000 });

  // Перехід НАВІГАЦІЄЮ, не `page.goto`: у демо-режимі `vite preview`/dev
  // не шлють COOP/COEP, тож sqlite-wasm працює на memory-only VFS, і hard
  // reload стирає комору, яку ми щойно наповнили (та сама пастка, що
  // описана в `demo-mode-smoke.spec.ts`).
  await page.getByRole("button", { name: "Журнал" }).click();
  // Кнопки «Додати прийом їжі» під журналом більше немає (redesign v3.2,
  // позиція 01): додає «+» нижнього меню. Комора належить пошуку.
  await page
    .getByTestId("nav-action")
    .getByRole("button", { name: "Додати" })
    .click({ timeout: 60_000 });
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Пошук продукту/ })
    .click();

  // Regression 2026-09-07: «пікер комори зник». Комора в add-meal flow
  // має бути видима одразу; додатковий клік по заголовку тут згорнув би її
  // назад і сховав чіпи за `inert`.
  await expect(page.getByRole("button", { name: /З комори/ })).toHaveAttribute(
    "aria-expanded",
    "true",
    { timeout: 30_000 },
  );

  const pantryChip = page
    .getByTestId("from-pantry-chip")
    .filter({ hasText: "Молоко" })
    .first();
  await expect(pantryChip).toBeVisible({ timeout: 30_000 });
  await pantryChip.click();

  // Крок 6: у страву лягла саме РОДОВА назва, не назва варіанта. Тап по
  // чіпу одразу веде на крок заповнення, тож поля пошуку тут уже немає —
  // сам факт засівання пошуку покриває юніт `FromPantryRow.test.tsx`.
  await expect(page.getByLabel("Назва страви")).toHaveValue("Молоко", {
    timeout: 15_000,
  });

  const portion = page.getByLabel("Вага порції, г");
  await expect(portion).toBeVisible({ timeout: 15_000 });
  if ((await portion.getAttribute("role")) === "spinbutton") {
    // На сенсорному екрані PageUp прокручує колесо на пʼять кроків по 5 г.
    await expect(portion).toHaveAttribute("aria-valuenow", "100");
    for (const grams of ["125", "150"]) {
      await portion.press("PageUp");
      await expect(portion).toHaveAttribute("aria-valuenow", grams);
    }
  } else {
    await portion.fill("150");
    await expect(portion).toHaveValue("150");
  }
  await page.getByLabel("Ккал").fill("120");
  await page.getByRole("button", { name: "Додати прийом" }).click();

  // Крок 7: діалог вибору варіанта зʼявився і показує обидві покупки.
  //
  // `getByLabel`, а не `getByText`: заголовок аркуша дублюється у sr-only
  // live-region, і пошук за текстом дає strict-mode violation на двох
  // збігах.
  const choice = page.getByLabel("Списати з покупки");
  await expect(choice).toBeVisible({ timeout: 60_000 });
  await expect(choice.getByText("Молоко Яготинське 2.6% 900г")).toBeVisible();
  await expect(choice.getByText("Молоко Галичина 1%")).toBeVisible();
  // Кількості видно там само: 874 мл проти 1 л — саме те, з чого людина
  // і вибирає.
  await expect(choice.getByText(/874\s*мл/)).toBeVisible();

  await choice.getByText("Молоко Галичина 1%").click();
  await expect(choice).toHaveCount(0);
  await page.getByRole("button", { name: "Комора", exact: true }).click();
  await page.getByRole("button", { name: "Показати покупки" }).click();
  // 150 г молока за густини 1,03 г/мл забирають 146 мл лише з другої покупки.
  const purchases = page.getByRole("listitem");
  await expect(
    purchases.filter({ hasText: "Молоко Яготинське" }),
  ).toContainText(/874\s*мл/);
  await expect(purchases.filter({ hasText: "Молоко Галичина" })).toContainText(
    /854\s*мл/,
  );
});

/**
 * Мобільна ширина: нові контроли картки продукту (стрілка розгортання,
 * «лишити повну») додались у рядки, які й до того були тісними, а назви з
 * чека довгі. Перевіряється рівно одне — сторінка не поїхала вбік.
 *
 * 44px-флор тут НЕ перевіряється навмисно: `touch-target` діє лише під
 * `@media (pointer: coarse)`, тож на десктопному профілі дає `auto`, а сам
 * флор уже стереже окремий блокуючий лейн
 * (`tests/mobile/mobile-ui-audit.spec.ts`). Друга копія цієї перевірки
 * давала б хибну впевненість там, де вона просто не працює.
 */
test("@critical pantry: картка продукту не ламає мобільну ширину", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await seedDemo(page);
  await mockSilpo(page);

  await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });

  await page
    .getByRole("button", { name: "З покупок Сільпо" })
    .click({ timeout: 60_000 });

  // Рядок згортання живе всередині аркуша з довгими назвами з чека —
  // саме тут переповнення найімовірніше.
  // `.first()`: рядок згортання є в кожної позиції, чия назва змінюється,
  // а їх у цьому чеку дві.
  const keepFull = page.getByRole("button", { name: "лишити повну" }).first();
  await expect(keepFull).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: /Додати в комору/ }).click();
  await expect(
    page.getByRole("button", { name: /^Редагувати Молоко$/ }),
  ).toBeVisible({ timeout: 30_000 });

  // Наповнена комора ховає форму додавання в аркуш за кнопкою шапки списку.
  await page.getByRole("button", { name: "Додати продукти" }).click();
  await page.getByRole("button", { name: "З покупок Сільпо" }).click();
  await page.getByRole("radio", { name: /21 серп\./ }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Молоко Галичина" }),
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /Додати в комору/ }).click();
  await page
    .getByRole("dialog", { name: "Додати продукти" })
    .getByRole("button", { name: "Закрити" })
    .click();

  const expand = page.getByRole("button", { name: "Показати покупки" });
  await expect(expand).toBeVisible({ timeout: 30_000 });
  await expand.click();

  // Довга назва варіанта не має розпирати сторінку вбік. Документ ширший
  // за viewport — це і є горизонтальний скрол, який на мобільному читається
  // як зламана верстка.
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
