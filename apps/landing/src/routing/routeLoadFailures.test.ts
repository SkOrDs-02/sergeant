// Status: Active.
import { expect, it, vi } from "vitest";

// Імітуємо помилку в реєстрі на рівні складання, коли шлях є,
// а файл сторінки перейменували або забули додати.
vi.mock("./routes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./routes")>()),
  ROUTE_PAGES: { "/incomplete": "AbsentFixturePage" },
  resolveRoute: () => "/incomplete",
}));

it("повідомляє, якого файла немає у клієнтському чанку", async () => {
  const { loadPage } = await import("./loadPage");
  await expect(loadPage("/incomplete")).rejects.toThrow(
    "немає модуля ../pages/AbsentFixturePage.tsx",
  );
});

it(
  "зупиняє пререндер із точним іменем відсутнього файла",
  // Серверний реєстр завантажує всі сторінки одразу. Під покриттям
  // перша трансформація їхніх модулів може тривати довше за типові 5 с.
  { timeout: 20_000 },
  async () => {
    await expect(import("./serverRoutes")).rejects.toThrow(
      "немає модуля AbsentFixturePage",
    );
  },
);
