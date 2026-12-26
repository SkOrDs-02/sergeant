import { expect, test, type Page, type Route } from "@playwright/test";

import { seedFTUX } from "../utils/seedFTUX";

/**
 * Комора: уточнення категорій у фоні (спека
 * `docs/work/specs/pantry-categorization-ai.md` § Фаза Б, гейти 2 і 4 та
 * клік-скрипт).
 *
 * Модель тут НЕ викликається: відповіді `resolve` підставляє `page.route`.
 * Це стабільніше за посів кешу в Postgres: смоук-стенд працює із заглушкою
 * провайдера (`stub`), тож реальний запис у кеш там не з'являється, а посів
 * вимагав би прямого SQL у БД чужого лейну. Серверну половину (кеш, черга,
 * один виклик моделі на назву) покривають серверні тести.
 *
 * Сервісний воркер вимкнено: `page.route()` не перехоплює запити, що йдуть
 * через нього (так само в `nutrition-pantry-generic-names.spec.ts`).
 */
test.use({ serviceWorkers: "block" });

const RESOLVE = /\/api\/(v\d+\/)?nutrition\/category-cache\/resolve/;

type Mode = "limit" | "resolve" | "abort";

interface Call {
  names: string[];
  poll: boolean;
  /** Скільки рядків комори вже було на сторінці в момент запиту. */
  rowsRendered: number;
}

/** Сервер поки не відповідає: 429 без тіла-даних, клієнт мусить змовчати. */
function limited(route: Route) {
  return route.fulfill({
    status: 429,
    contentType: "application/json",
    headers: { "retry-after": "600" },
    body: JSON.stringify({ error: "rate_limited" }),
  });
}

interface State {
  mode: Mode;
  calls: Call[];
  /** Усі запити до resolve, зокрема перервані (`abort`). */
  requests: number;
  /** Назви з перерваних запитів: доводять, що планувальник відпрацював. */
  abortedNames: string[];
}

async function mockResolve(page: Page, state: State) {
  await page.route(RESOLVE, async (route) => {
    const body = route.request().postDataJSON() as {
      names: string[];
      poll?: boolean;
    };
    state.requests += 1;
    if (state.mode === "abort") {
      state.abortedNames.push(...body.names);
      return route.abort("internetdisconnected");
    }
    state.calls.push({
      names: body.names,
      poll: body.poll === true,
      rowsRendered: await page
        .getByRole("button", { name: /^Редагувати / })
        .count(),
    });
    if (state.mode === "limit") return limited(route);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        catalogVersion: 1,
        entries: body.names.map((name) => ({
          status: "resolved",
          name,
          nameNorm: name.toLowerCase(),
          categoryId: name.startsWith("Нут")
            ? "legumes"
            : name.startsWith("Молоко")
              ? "dairy_eggs"
              : "ready_meals",
          source: "ai",
        })),
      }),
    });
  });
}

async function addPantryItem(page: Page, name: string) {
  // Порожня комора показує форму інлайн, наповнена ховає її в аркуш за кнопкою
  // шапки списку.
  const inline = page.getByPlaceholder("Продукт", { exact: true });
  const sheet = page.getByRole("dialog", { name: "Додати продукти" });
  const empty = await inline
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!empty) {
    await page.getByRole("button", { name: "Додати продукти" }).click();
    await expect(sheet).toBeVisible();
  }
  const scope = empty ? page : sheet;
  await scope.getByPlaceholder("Продукт", { exact: true }).fill(name);
  // «+» нижнього меню має ту саму назву, але без тексту: беремо кнопку форми.
  await scope
    .getByRole("button", { name: "Додати", exact: true })
    .filter({ hasText: "Додати" })
    .click();
  if (!empty) {
    await sheet.getByRole("button", { name: "Закрити" }).click();
    await expect(sheet).toBeHidden();
  }
  await expect(
    page.getByRole("button", { name: `Редагувати ${name}` }),
  ).toBeVisible({ timeout: 15_000 });
}

/** Рядок позиції всередині секції категорії з таким заголовком. */
function inSection(page: Page, label: string, itemName: string) {
  return page
    .locator("section")
    .filter({ has: page.getByText(label, { exact: true }) })
    .getByRole("button", { name: `Редагувати ${itemName}` });
}

test("@critical комора: рендер не чекає мережі, спірна позиція переїжджає, офлайн лишає розклад", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedFTUX(page, "post-ftux");
  const state: State = {
    mode: "limit",
    calls: [],
    requests: 0,
    abortedNames: [],
  };
  await mockResolve(page, state);

  // Посів: сервер відповідає 429, тож нічого не зберігається ні як рішення,
  // ні як «вже питав» (збій не є зустріччю).
  await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
  await addPantryItem(page, "Нут");
  await addPantryItem(page, "Слойка з індичкою");
  await addPantryItem(page, "Молоко");
  await expect(inSection(page, "Інше", "Нут")).toBeVisible();
  await expect(inSection(page, "Молочні та яйця", "Молоко")).toBeVisible();
  // 429: рівно один запит (повтору в циклі немає) і жодного тосту.
  await expect.poll(() => state.requests, { timeout: 15_000 }).toBe(1);
  // Планувальник уже відпрацював (запит вище), тож пауза міряє саме повтор:
  // backoff без Retry-After це секунди, а Retry-After тут 600 с.
  await page.waitForTimeout(3_000);
  expect(state.requests, "429 не крутиться в циклі").toBe(1);
  await expect(
    page.getByRole("status").filter({ hasText: /категор|ліміт|запит/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("alert").filter({ hasText: /категор|ліміт|запит/i }),
  ).toHaveCount(0);

  // Гейт 2: свіжий старт, кеш рішень порожній. Запит іде ЛИШЕ після рендера.
  state.mode = "resolve";
  state.calls = [];
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "Редагувати Нут" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => state.calls.length, { timeout: 30_000 }).toBe(1);
  const call = state.calls[0]!;
  expect(
    call.rowsRendered,
    "рядки комори вже стояли до запиту",
  ).toBeGreaterThan(0);
  // Модель питаємо й про корпус (рішення власника 2026-12-13), межі власника
  // ні; перше питання без poll. Користувач смоуку спільний
  // для всіх спеків, і в коморі можуть лишитись чужі позиції (наприклад
  // «DCRUD йогурт» з deep-module-crud), тож звіряємо лише свої назви.
  const own = ["Нут", "Слойка з індичкою", "Молоко"];
  expect(call.names.filter((n) => own.includes(n)).sort()).toEqual([
    "Молоко",
    "Нут",
    "Слойка з індичкою",
  ]);
  expect(call.poll).toBe(false);

  // Клік-скрипт: спірні позиції мовчки переїхали у відповідні групи.
  await expect(inSection(page, "Бобові", "Нут")).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    inSection(page, "Готова кулінарія", "Слойка з індичкою"),
  ).toBeVisible();
  await expect(inSection(page, "Інше", "Нут")).toHaveCount(0);
  // Мовчки: жодного тосту чи мітки про уточнення.
  await expect(
    page.getByRole("status").filter({ hasText: /категор/i }),
  ).toHaveCount(0);

  // Гейт 4: без мережі до resolve розклад бере локальний стор, запитів немає,
  // і перший кадр уже із правильними групами.
  state.mode = "abort";
  state.calls = [];
  state.requests = 0;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "Редагувати Нут" }),
  ).toBeVisible({ timeout: 30_000 });
  // Перша поява рядка вже у правильній групі (рішення з локального стору).
  await expect(inSection(page, "Інше", "Нут")).toHaveCount(0);
  await expect(inSection(page, "Бобові", "Нут")).toBeVisible();
  await expect(
    inSection(page, "Готова кулінарія", "Слойка з індичкою"),
  ).toBeVisible();
  // Сигнал того, що фоновий планувальник після перезавантаження справді
  // відпрацював: нова спірна позиція йде в запит, а вирішені назви ні. Без
  // нього «0 запитів» могло б означати, що планувальник ще не встиг стартувати.
  await addPantryItem(page, "Слойка з сиром");
  await expect
    .poll(() => state.abortedNames, { timeout: 30_000 })
    .toContain("Слойка з сиром");
  expect(
    state.abortedNames.filter((n) => n !== "Слойка з сиром"),
    "рішення локальні, вирішені назви мережа не питає",
  ).toEqual([]);
});
