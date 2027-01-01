import { expect, test, type Locator, type Page } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import nutritionDay from "../fixtures/worlds/nutrition-day.json" with { type: "json" };
import { applyScenario } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

async function largeText(page: Page) {
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedFTUX(page, "post-ftux");
});

test("назва Історії лишається цілою на 320 px при 200%", async ({ page }) => {
  await page.goto("/fizruk/history");
  const title = page.getByTestId("module-header-title");
  await expect(title).toHaveText("Історія");
  await largeText(page);

  // Звичайна перевірка переповнення пропустить колонку по одній літері.
  const lines = await title.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
  await expect(
    page.getByRole("button", { name: "На хаб", exact: true }),
  ).toBeInViewport();
});

test("у Журналі повністю видно назви страв на 320 px при 200%", async ({
  page,
}) => {
  const word = "пастеризованого";
  const longName = "Сирники з пастеризованого кисломолочного сиру зі сметаною";
  await applyScenario(page, "nutrition-day", "/nutrition/log", {
    ...getWorld("nutrition-day"),
    local: {
      ...nutritionDay.local,
      nutritionMeals: [
        ...nutritionDay.local.nutritionMeals,
        {
          daysAgo: 0,
          time: "08:30",
          mealType: "breakfast",
          name: longName,
          amount_g: 560,
          kcal: 1480,
          protein_g: 60,
          fat_g: 80,
          carbs_g: 130,
        },
      ],
    },
  });
  await largeText(page);
  for (const name of [
    "Вівсянка з бананом",
    "Гречка з куркою",
    "Салат овочевий",
    longName,
  ]) {
    const dish = page
      .getByText(name, { exact: true })
      .filter({ visible: true })
      .first();
    await expect(dish).toBeVisible();
    const clipped = await dish.evaluate(
      (el) =>
        el.scrollWidth > el.clientWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1,
    );
    expect(clipped, name).toBe(false);
  }
  const wordLines = await page
    .getByText(longName, { exact: true })
    .filter({ visible: true })
    .first()
    .evaluate((el, value) => {
      const text = el.firstChild;
      if (!text?.textContent?.includes(value)) throw new Error(value);
      const start = text.textContent.indexOf(value);
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + value.length);
      return range.getClientRects().length;
    }, word);
  expect(wordLines, word).toBe(1);
  await expect(
    page.getByRole("button", { name: /Додати: Вечеря/ }),
  ).toBeVisible();
});

for (const width of [320, 360]) {
  test(`фільтри Програм показують вибране і не рухаються на ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/fizruk/programs");
    const filters = ["Днів", "Місце", "Рівень"].map((name) =>
      page.getByRole("combobox", { name, exact: true }),
    );
    const [days, place, level] = filters as [Locator, Locator, Locator];
    await expect(days).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Відносно першого поля: сторінка ще може рухатись через анімацію входу.
    const boxes = () =>
      days.evaluate((first) => {
        const origin = first.getBoundingClientRect();
        return [...document.querySelectorAll("main select")].map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x - origin.x, r.y - origin.y, r.width, r.height].map(
            Math.round,
          );
        });
      });
    const before = await boxes();
    expect(before).toHaveLength(3);
    // На дотикових екранах текст полів 16px: місце й рівень поруч від 360 px.
    if (width === 360) expect(before[1]?.[1]).toBe(before[2]?.[1]);

    const check = async () => {
      expect(await boxes()).toEqual(before);
      for (const filter of filters) {
        const spare = await filter.evaluate((el) => {
          const select = el as HTMLSelectElement;
          const css = getComputedStyle(select);
          const ctx = document.createElement("canvas").getContext("2d");
          if (!ctx) throw new Error("canvas 2d");
          ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
          return (
            select.clientWidth -
            parseFloat(css.paddingLeft) -
            parseFloat(css.paddingRight) -
            ctx.measureText(select.selectedOptions[0]?.text ?? "").width
          );
        });
        expect(spare).toBeGreaterThanOrEqual(0);
      }
    };
    await check();
    // Зворотний порядок вибору, потім скидання по одному.
    await level.selectOption({ label: "середній" });
    await check();
    await place.selectOption({ label: "Власна вага" });
    await check();
    await days.selectOption({ label: "3 дні на тиждень" });
    await check();
    for (const filter of filters) {
      await filter.selectOption("");
      await check();
    }
  });
}

test("стрілки порядку звичок тримаються разом на 320 px при 200%", async ({
  page,
}) => {
  await applyScenario(page, "routine-streaks", "/routine/habits");
  await page.getByRole("button", { name: "Змінити порядок" }).click();
  await largeText(page);
  const row = page.getByRole("listitem").filter({ hasText: "Прогулянка" });
  const up = row.getByRole("button", { name: "Вище: Прогулянка" });
  const down = row.getByRole("button", { name: "Нижче: Прогулянка" });
  const lines = await row
    .getByText("Прогулянка", { exact: true })
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    });
  expect(lines).toBe(1);
  expect((await up.boundingBox())?.y).toBe((await down.boundingBox())?.y);

  await up.click();
  await expect(up).toBeFocused();
});
