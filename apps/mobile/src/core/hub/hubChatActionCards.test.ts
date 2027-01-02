// Status: Active. Action-card status, formatting and navigation contracts.
import { buildActionCard, deepLinkForCard } from "./hubChatActionCards";

it.each([
  [
    "create_transaction",
    { type: "income", amount: 350, category: "Подарунки" },
    "Дохід · 350 грн · Подарунки",
    "finyk",
    "credit-card",
    "/(tabs)/finyk",
  ],
  [
    "log_meal",
    { food: "Йогурт" },
    "Йогурт",
    "nutrition",
    "utensils",
    "/(tabs)/nutrition",
  ],
  [
    "log_water",
    { amount: 300 },
    "300 мл",
    "nutrition",
    "utensils",
    "/(tabs)/nutrition",
  ],
  [
    "log_set",
    { exercise: "Присідання", reps: 8 },
    "Присідання · 8 повт.",
    "fizruk",
    "dumbbell",
    "/(tabs)/fizruk",
  ],
  [
    "mark_habit_done",
    { habit: "Читати" },
    "Читати",
    "routine",
    "check",
    "/(tabs)/routine",
  ],
  [
    "set_habit_schedule",
    {},
    "Щопонеділка",
    "routine",
    "calendar",
    "/(tabs)/routine",
  ],
  [
    "pause_habit",
    { name: "Плавання" },
    "Плавання",
    "routine",
    "pause-circle",
    "/(tabs)/routine",
  ],
  ["morning_briefing", {}, "Щопонеділка", "hub", "sun", "/(tabs)"],
  ["compare_weeks", {}, "Щопонеділка", "hub", "bar-chart", "/(tabs)"],
] as const)(
  "formats %s and routes its card to the owning module",
  (name, input, summary, module, icon, route) => {
    const card = buildActionCard({ name, input, result: "Щопонеділка" });

    expect(card).toMatchObject({
      toolName: name,
      status: "completed",
      summary,
      module,
      icon,
    });
    if (!card) throw new Error("Missing action card");
    expect(deepLinkForCard(card)).toBe(route);
  },
);

it("retains the amount and the reason when a risky action fails", () => {
  expect(
    buildActionCard({
      name: "create_transaction",
      input: { amount: "49" },
      result: "Помилка запису",
    }),
  ).toMatchObject({
    risky: true,
    status: "failed",
    title: "Дію не виконано",
    summary: "Витрата · 49 грн · Помилка запису",
  });
});

it("does not infer a card for an unknown tool", () => {
  expect(
    buildActionCard({ name: "new_server_tool", input: {}, result: "Готово" }),
  ).toBeNull();
});
