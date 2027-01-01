// Status: Active
import { buildActionCard, deepLinkForCard } from "./hubChatActionCards";

describe("mobile HubChat action cards", () => {
  it.each<[string, string, string, string]>([
    ["create_transaction", "Операцію записано", "credit-card", "/(tabs)/finyk"],
    ["find_transaction", "Операції знайдено", "credit-card", "/(tabs)/finyk"],
    ["batch_categorize", "Категорії оновлено", "credit-card", "/(tabs)/finyk"],
    ["log_meal", "Прийом їжі залоговано", "utensils", "/(tabs)/nutrition"],
    ["log_water", "Воду залоговано", "utensils", "/(tabs)/nutrition"],
    ["start_workout", "Тренування стартувало", "dumbbell", "/(tabs)/fizruk"],
    ["log_set", "Підхід записано", "dumbbell", "/(tabs)/fizruk"],
    ["mark_habit_done", "Звичка виконана", "check", "/(tabs)/routine"],
    ["create_habit", "Звичку створено", "check", "/(tabs)/routine"],
    [
      "set_habit_schedule",
      "Розклад звички оновлено",
      "calendar",
      "/(tabs)/routine",
    ],
    [
      "pause_habit",
      "Стан паузи звички оновлено",
      "pause-circle",
      "/(tabs)/routine",
    ],
    ["morning_briefing", "Ранковий брифінг", "sun", "/(tabs)"],
    ["weekly_summary", "Тижневий підсумок", "bar-chart", "/(tabs)"],
    ["compare_weeks", "Порівняння тижнів", "bar-chart", "/(tabs)"],
  ])(
    "показує картку %s з переходом до її модуля",
    (name, title, icon, href) => {
      const card = buildActionCard({ name, input: {}, result: "Завершено" });
      expect(card).toMatchObject({
        toolName: name,
        title,
        icon,
        status: "completed",
      });
      expect(card && deepLinkForCard(card)).toBe(href);
    },
  );

  it.each<[string, Record<string, unknown>, string]>([
    [
      "create_transaction",
      { type: "income", amount: 125.5, category: "Оплата" },
      "Дохід · 125.5 грн · Оплата",
    ],
    ["create_transaction", { type: "expense", amount: "0" }, "Витрата · 0 грн"],
    ["log_meal", { name: "Сніданок", food: "Вівсянка" }, "Сніданок"],
    ["log_meal", { food: "Вівсянка" }, "Вівсянка"],
    ["log_meal", {}, "Прийом їжі"],
    ["log_water", { amount: 250 }, "250 мл"],
    ["log_set", { exercise: "Жим", reps: 8 }, "Жим · 8 повт."],
    ["mark_habit_done", { habit: "Зарядка" }, "Зарядка"],
    ["create_habit", { name: "Читання" }, "Читання"],
    ["pause_habit", { name: false }, "Результат сервера"],
    ["weekly_summary", {}, "Результат сервера"],
  ])("формує підсумок для %s з %j", (name, input, summary) => {
    expect(
      buildActionCard({ name, input, result: "Результат сервера" }),
    ).toMatchObject({ summary });
  });

  it.each([
    { result: "Оновлено", failed: true },
    { result: "Помилка: сервер недоступний" },
    { result: "Невідома дія: недоступна операція", failed: false },
  ])("показує ознаку невдачі для $result", (failure) => {
    const card = buildActionCard({
      name: "find_transaction",
      input: {},
      ...failure,
    });
    expect(card).toMatchObject({
      status: "failed",
      title: "Операції знайдено, не вийшло",
      summary: failure.result,
    });
  });

  it("попереджає про ризикову операцію і пропускає незнайомі дії", () => {
    const input = {};
    const result = "Готово";
    expect(
      buildActionCard({ name: "create_transaction", input, result }),
    ).toMatchObject({ risky: true });
    expect(
      buildActionCard({ name: "weekly_summary", input, result }),
    ).not.toHaveProperty("risky");
    expect(
      buildActionCard({ name: "unsupported_tool", input, result }),
    ).toBeNull();
  });
});
