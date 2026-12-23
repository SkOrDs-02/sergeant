// Status: Active. Перевірки початково вимкнених кнопок на локальному стенді.
import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";
test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page, baseURL }) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1")
    throw Error("Local preview required");
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
  await mockApi(page);
  await seedFTUX(page, "post-ftux");
});
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
test("Попередній період відкриває повернення до поточного", async ({
  page,
}) => {
  for (const path of [
    "/?tab=reports",
    "/insights",
    "/finyk/transactions",
    "/finyk/analytics",
  ]) {
    await page.goto(path);
    const suffix = path.startsWith("/finyk") ? " місяць" : "";
    const next = button(page, "Наступний" + suffix);
    await expect(next).toBeDisabled();
    await button(page, "Попередній" + suffix).click();
    await expect(next).toBeEnabled();
    await next.click();
    await expect(next).toBeDisabled();
  }
});
test("Фізрук зберігає вагу, замір і дозволяє зняти позначку болю", async ({
  page,
}) => {
  await page.goto("/fizruk/body");
  const save = button(page, "Записати");
  await save.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Заповни хоч одне поле." }),
  ).toBeVisible();
  await page.getByLabel("Вага (кг)").fill("71.3");
  await save.click();
  await page.getByRole("button", { name: /^Журнал/ }).click();
  await expect(page.getByText(/71,3\s*кг/).first()).toBeVisible();
  await page.getByRole("button", { name: /^Щось болить/ }).click();
  const pain = button(page, "Позначити біль");
  await expect(pain).toBeDisabled();
  await button(page, "Коліно").click();
  await pain.click();
  await expect(button(page, "Зняти")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /^Щось болить/ }).click();
  await button(page, "Зняти").click();
  await expect(button(page, "Коліно")).toBeEnabled();
  await expect(button(page, "Зняти")).toHaveCount(0);
  await page.goto("/fizruk/measurements");
  const create = button(page, "Додати замір");
  await create.or(button(page, "Зберегти замір")).first().waitFor();
  if (await create.isVisible()) await create.click();
  const measure = button(page, "Зберегти замір");
  await expect(measure).toBeDisabled();
  await page.getByPlaceholder("—").first().fill("82");
  await measure.click();
  await expect(page.getByText(/82\s*кг/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(/82\s*кг/).first()).toBeVisible();
});
test("Комора відкриває додавання після вводу назви", async ({ page }) => {
  await page.goto("/nutrition/pantry");
  const add = button(page, "Додати");
  await expect(add).toBeDisabled();
  await page.getByLabel("Назва продукту").fill("Тестова груша");
  await add.click();
  await button(page, "Редагувати Тестова груша").click();
  await page.keyboard.press("Escape");
  await button(page, "Додати продукти").click();
  await expect(add).toBeDisabled();
});
test("Фізрук повертає до заповненої форми після закриття вкладеного списку", async ({
  page,
}) => {
  await page.goto("/fizruk/workouts");
  await button(page, "Записати проведене").click();
  const dialogs = page.getByRole("dialog");
  const open = button(page, "Заняття");
  await open.click();
  await expect(dialogs).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(dialogs).toHaveCount(1);
  await open.click();
  await page
    .getByText(/Своє заняття/)
    .last()
    .click();
  await expect(dialogs).toHaveCount(1);
  const save = button(page, "Зберегти заняття");
  await expect(save).toBeDisabled();
  await page.getByLabel("Назва заняття").fill("QA прогулянка");
  await page.getByRole("radio", { name: "Помірне" }).click();
  await save.click();
  await expect(dialogs.first()).toContainText("QA прогулянка");
  await expect(button(page, "Записати")).toBeEnabled();
});
test("Фізрук дозволяє повернутись із підбору, створити й зберегти шаблон", async ({
  page,
}) => {
  await page.goto("/fizruk/workouts");
  await button(page, "Почати тренування").click();
  await page.getByText("Підібрати вправи", { exact: true }).click();
  await button(page, "Повернутись до вибору способу").click();
  await page.getByText("За шаблоном", { exact: true }).click();
  await button(page, "Новий шаблон").click();
  await page.getByLabel("Назва шаблону").fill("QA тренування");
  const save = button(page, "Зберегти");
  await expect(save).toBeDisabled();
  await page.getByText("Жим штанги лежачи", { exact: true }).first().click();
  await save.click();
  await expect(page.getByText("QA тренування", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("QA тренування", { exact: true })).toBeVisible();
});
test("Фізрук зберігає власну вправу в каталозі після повторного відкриття", async ({
  page,
}) => {
  await page.goto("/fizruk/workouts");
  await page.getByText("Вправи", { exact: true }).click();
  await button(page, "Своя: додати вправу в каталог").click();
  await page.getByLabel("Назва вправи українською").fill("Контрольний жим");
  await button(page, "Гантелі").click();
  await button(page, "Великий грудний").first().click();
  await button(page, "Зберегти").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.getByRole("textbox", { name: "Пошук вправи" }).fill("Контрольний");
  await page.getByRole("button", { name: /^Груди\s*1$/ }).click();
  await expect(
    page.getByText("Контрольний жим", { exact: true }),
  ).toBeVisible();
});
test("Фізрук закриває вкладений список через Назад і зберігає час початку", async ({
  page,
}) => {
  await page.goto("/fizruk/workouts");
  await button(page, "Записати проведене").click();
  const start = page.getByLabel("Початок", { exact: true });
  await start.fill("08:25");
  await button(page, "Заняття").click();
  const dialogs = page.getByRole("dialog");
  await expect(dialogs).toHaveCount(2);
  await page.goBack();
  await expect(dialogs).toHaveCount(1);
  await expect(start).toHaveValue("08:25");
  await button(page, "Заняття").click();
  await page
    .getByRole("option", { name: "Силове тренування", exact: true })
    .click();
  await expect(dialogs).toHaveCount(1);
  await expect(start).toHaveValue("08:25");
  await page.getByRole("radio", { name: "Вправи по підходах" }).click();
  await expect(page.getByLabel("Завершення", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Заняття й час" }).click();
  await expect(start).toHaveValue("08:25");
});
