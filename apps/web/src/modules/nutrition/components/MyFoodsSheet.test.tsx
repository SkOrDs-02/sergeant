// @vitest-environment jsdom
/**
 * Last validated: 2026-10-08
 * Status: Active
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  listUserFoods: vi.fn(),
  upsertFood: vi.fn(),
  deleteFood: vi.fn(),
}));
vi.mock("../lib/foodDb/foodDb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/foodDb/foodDb")>()),
  ...db,
}));

const share = vi.hoisted(() => ({
  shareFood: vi.fn(),
  withdrawSharedFood: vi.fn(),
}));
vi.mock("../lib/sharedProducts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/sharedProducts")>()),
  ...share,
}));

const toastError = vi.fn();
vi.mock("@shared/hooks/useToast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/hooks/useToast")>()),
  useToastOptional: () => ({ error: toastError }),
}));

import { MyFoodsSheet } from "./MyFoodsSheet";

const bread = {
  id: "food_1",
  name: "Тестовий хліб",
  brand: "",
  norm: "тестовий хліб",
  defaultGrams: 100,
  per100: { kcal: 250, protein_g: 8, fat_g: 3, carbs_g: 50 },
  portions: [{ id: "p1", name: "скибка", grams: 30 }],
  origin: "user" as const,
  updatedAt: 1,
};

function renderSheet() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MyFoodsSheet open onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  db.listUserFoods.mockResolvedValue([bread]);
  db.upsertFood.mockResolvedValue({ ok: true, product: bread });
  db.deleteFood.mockResolvedValue(true);
});
afterEach(() => vi.clearAllMocks());

describe("MyFoodsSheet", () => {
  it("показує лише власні продукти", async () => {
    renderSheet();
    expect(await screen.findByText("Тестовий хліб")).toBeInTheDocument();
  });

  it("порожній стан пояснює, де продукти створюються", async () => {
    db.listUserFoods.mockResolvedValue([]);
    renderSheet();
    expect(
      await screen.findByText(/Створи при записі прийому/),
    ).toBeInTheDocument();
  });

  it("редагування зберігає нові КБЖВ і порції зі старим id", async () => {
    renderSheet();
    fireEvent.click(
      await screen.findByRole("button", { name: "Редагувати Тестовий хліб" }),
    );
    expect(screen.getByText("Наявні записи не зміняться.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Ккал / 100 г"), {
      target: { value: "300" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Додати порцію" }));
    fireEvent.change(screen.getByLabelText("Назва порції 2"), {
      target: { value: "пачка" },
    });
    fireEvent.change(screen.getByLabelText("Грами порції 2"), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));

    await waitFor(() => expect(db.upsertFood).toHaveBeenCalledTimes(1));
    expect(db.upsertFood.mock.calls[0]?.[0]).toMatchObject({
      id: "food_1",
      origin: "user",
      per100: { kcal: 300, protein_g: 8, fat_g: 3, carbs_g: 50 },
      portions: [
        { id: "p1", name: "скибка", grams: 30 },
        { name: "пачка", grams: 500 },
      ],
    });
  });

  it("видалення просить підтвердження і лишає записи щоденника", async () => {
    renderSheet();
    fireEvent.click(
      await screen.findByRole("button", { name: "Видалити Тестовий хліб" }),
    );
    expect(db.deleteFood).not.toHaveBeenCalled();
    expect(screen.getByText(/Записи в щоденнику лишаться/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Видалити" }));
    await waitFor(() => expect(db.deleteFood).toHaveBeenCalledWith("food_1"));
  });

  describe("продукт у спільній базі", () => {
    const sharedBread = { ...bread, sharedBarcode: "4820000000001" };

    beforeEach(() => {
      db.listUserFoods.mockResolvedValue([sharedBread]);
      db.upsertFood.mockResolvedValue({ ok: true, product: sharedBread });
    });

    async function openEdit() {
      renderSheet();
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Редагувати Тестовий хліб",
        }),
      );
    }
    const save = () =>
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));

    it("порожнє поле не стає нулем у спільній базі", async () => {
      await openEdit();
      fireEvent.change(screen.getByLabelText("Жири / 100 г"), {
        target: { value: "" },
      });
      save();
      expect(
        await screen.findByText(/заповни всі чотири поля з етикетки/),
      ).toBeInTheDocument();
      expect(db.upsertFood).not.toHaveBeenCalled();
      expect(share.shareFood).not.toHaveBeenCalled();
    });

    it("відхилені дані лишають аркуш відкритим із причиною", async () => {
      share.shareFood.mockResolvedValue({
        ok: false,
        rejected: true,
        message: "Калорії не сходяться",
      });
      await openEdit();
      save();
      expect(
        await screen.findByText("Калорії не сходяться"),
      ).toBeInTheDocument();
      expect(toastError).not.toHaveBeenCalled();
    });

    it("збій мережі закриває аркуш і пропонує повтор у тості", async () => {
      share.shareFood.mockResolvedValue({
        ok: false,
        rejected: false,
        message: "Не вдалося поділитися продуктом.",
      });
      await openEdit();
      save();
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(toastError.mock.calls[0]?.[2]).toMatchObject({
        label: "Повторити",
      });
      expect(screen.queryByRole("button", { name: "Зберегти" })).toBeNull();
    });
  });
});
