/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "@shared/components/ui/Toast";
import { ToastProvider } from "@shared/hooks/useToast";
import { readZipText } from "@shared/lib/files/zip";

const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/ui/export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/lib/ui/export")>()),
  saveFile,
}));

// Історія Фініка й копія модулів тягнуть сховища чотирьох доменів; архів
// тут збирається справжній.
const history = vi.hoisted(() => ({
  transactions: [] as { id: string; amount: number; time: number }[],
}));
vi.mock("@finyk/hooks/useFinykHistoryTable", () => ({
  useFinykHistoryTable: () => ({
    transactions: history.transactions,
    toCsv: (txs: { id: string }[]) =>
      ["Опис", ...txs.map((x) => x.id)].join("\n"),
  }),
}));
const buildPayload = vi.hoisted(() => vi.fn());
vi.mock("../hub/hubBackup", () => ({ buildHubBackupPayload: buildPayload }));
vi.mock("../../modules/nutrition/domain/nutritionBackupFoods", () => ({
  withNutritionFoods: (p: object) => ({ ...p, foods: true }),
}));
vi.mock("../../modules/nutrition/domain/nutritionBackupSections", () => ({
  withNutritionRecipes: (p: object) => ({ ...p, recipes: true }),
}));

import { useDataArchive } from "./useDataArchive";

const wrapper = ({ children }: { children: ReactNode }) => (
  <ToastProvider>
    {children}
    <ToastContainer />
  </ToastProvider>
);
const setup = () => {
  const onSaved = vi.fn();
  const { result, rerender } = renderHook(() => useDataArchive(onSaved), {
    wrapper,
  });
  return { result, rerender, onSaved };
};
const savedFile = () => saveFile.mock.calls.at(-1)![0] as File;
const readSaved = async (name: string) =>
  readZipText(
    new Uint8Array(await savedFile().arrayBuffer()),
    (n) => n === name,
  );

describe("useDataArchive", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveFile.mockResolvedValue("downloaded");
    history.transactions = [{ id: "кава", amount: -100, time: 1 }];
    buildPayload.mockReturnValue({
      kind: "hub-backup",
      schemaVersion: 2,
      exportedAt: "2026-12-25T00:00:00.000Z",
      finyk: { budgets: [{ id: "b", type: "goal", name: "Море" }] },
      routine: { data: { habits: [], completions: {} } },
    });
  });
  afterEach(cleanup);

  it("повний архів: один zip без листування, з рецептами й продуктами", async () => {
    const { result, onSaved } = setup();
    await act(() => result.current.saveArchive("all"));

    expect(savedFile().name).toMatch(/^sergeant-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(buildPayload).toHaveBeenCalledWith({ includeChat: false });
    expect(await readSaved("Фінік/Операції.csv")).toContain("кава");
    expect(JSON.parse((await readSaved("Відновлення.json"))!)).toMatchObject({
      routine: {},
      foods: true,
      recipes: true,
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("«Лише Фінік» не несе інших модулів і не вважається повною копією", async () => {
    const { result, onSaved } = setup();
    await act(() => result.current.saveArchive("finyk"));

    const json = await readSaved("Відновлення.json");
    expect(json).toContain("Море");
    expect(json).not.toContain("routine");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("операції за місяць ідуть однією таблицею", async () => {
    const { result, onSaved } = setup();
    await act(() =>
      result.current.saveOperations([{ id: "чай" } as never], "2026-11"),
    );
    expect(savedFile().name).toBe("finyk-2026-11.csv");
    expect(await savedFile().text()).toContain("чай");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("закритий аркуш «Поділитись» не рахується збереженням", async () => {
    saveFile.mockResolvedValue("cancelled");
    const { result, onSaved } = setup();
    await act(() => result.current.saveArchive("all"));
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText("Архів збережено")).not.toBeInTheDocument();
  });

  it("коли iOS не відкрив «Поділитись», архів віддає кнопка в тості", async () => {
    saveFile.mockResolvedValueOnce("blocked");
    const { result, onSaved } = setup();
    await act(() => result.current.saveArchive("all"));
    expect(screen.getByText("Архів готовий")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    });
    expect(saveFile).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("кнопка готового архіву чекає, а не зникає за кілька секунд", async () => {
    saveFile.mockResolvedValueOnce("blocked");
    const { result } = setup();
    vi.useFakeTimers();
    try {
      await act(() => result.current.saveArchive("all"));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(
        screen.getByRole("button", { name: "Зберегти" }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("збій збірки показує помилку з повтором", async () => {
    buildPayload.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { result, rerender, onSaved } = setup();
    await act(() => result.current.saveArchive("all"));
    expect(result.current.busy).toBe(false);
    // Синк приніс операцію між збоєм і повтором: вона має бути в таблиці.
    history.transactions = [
      ...history.transactions,
      { id: "чай", amount: -50, time: 2 },
    ];
    rerender();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(await readSaved("Фінік/Операції.csv")).toContain("чай");
  });

  it("старий тост повтору не запускає збірку під час відновлення", async () => {
    buildPayload.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const onSaved = vi.fn();
    const { result, rerender } = renderHook(
      ({ restoring }) => useDataArchive(onSaved, restoring),
      { wrapper, initialProps: { restoring: false } },
    );
    await act(() => result.current.saveArchive("all"));
    const retry = screen.getByRole("button", { name: "Повторити" });

    rerender({ restoring: true });
    await act(async () => fireEvent.click(retry));
    expect(buildPayload).toHaveBeenCalledTimes(1);
    expect(saveFile).not.toHaveBeenCalled();

    rerender({ restoring: false });
    await act(() => result.current.saveArchive("all"));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("старий тост повтору не розблоковує ще активне збереження архіву", async () => {
    buildPayload.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { result, onSaved } = setup();
    await act(() => result.current.saveArchive("all"));
    const retry = screen.getByRole("button", { name: "Повторити" });

    let finishSaving!: (outcome: "downloaded") => void;
    const pending = new Promise<"downloaded">((resolve) => {
      finishSaving = resolve;
    });
    saveFile.mockReturnValueOnce(pending);
    let activeSave!: Promise<void>;
    await act(async () => {
      activeSave = result.current.saveArchive("all");
    });

    try {
      await act(async () => fireEvent.click(retry));
      expect.soft(result.current.busy).toBe(true);
      expect.soft(buildPayload).toHaveBeenCalledTimes(2);
      expect.soft(saveFile).toHaveBeenCalledTimes(1);
      expect.soft(onSaved).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        finishSaving("downloaded");
        await activeSave;
      });
    }
    expect(result.current.busy).toBe(false);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
