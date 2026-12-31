/** @status Active */
import { expect, it, vi } from "vitest";

vi.mock("./routes", async (importOriginal) => {
  const routes = await importOriginal<typeof import("./routes")>();
  return {
    ...routes,
    ROUTE_PAGES: { ...routes.ROUTE_PAGES, "/about": "MissingGuidePage" },
  };
});

it("клієнт повідомляє назву відсутнього модуля для зареєстрованої адреси", async () => {
  const { loadPage } = await import("./loadPage");
  await expect(loadPage("/about")).rejects.toThrow(
    "loadPage: немає модуля ../pages/MissingGuidePage.tsx",
  );
});

// На холодному старті eager-glob спочатку трансформує всі сторінки.
it("пререндер зупиняється, якщо зареєстрований модуль сторінки відсутній", async () => {
  await expect(import("./serverRoutes")).rejects.toThrow(
    "serverRoutes: немає модуля MissingGuidePage",
  );
}, 15_000);
