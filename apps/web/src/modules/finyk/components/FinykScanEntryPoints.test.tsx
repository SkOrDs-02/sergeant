// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FinykQuickActions, FinykDocuments } from "./FinykQuickActions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@shared/hooks/useToast";

// `auth === null` (за замовчуванням) — той самий стан, у якому опиняється
// цей ізольований тест без `AuthProvider`: компонент читає його як
// "не в проді, вважай авторизованим" (див. коментар у `requireAccount`).
// Один тест нижче підміняє це на справжню анонімну сесію
// (`{ user: null }`), щоб перевірити гейт `onOpenAuth`.
const { useAuthOptionalMock } = vi.hoisted(() => ({
  useAuthOptionalMock: vi.fn((): { user: unknown } | null => null),
}));
vi.mock("../../../core/auth/AuthContext", () => ({
  useAuthOptional: useAuthOptionalMock,
}));

vi.mock("./lazyReceiptSheets", () => ({
  ReceiptScanSheet: ({
    open,
    onClose,
  }: {
    open: boolean;
    onClose: () => void;
  }) =>
    open ? (
      <div data-testid="receipt-scan-sheet">
        <button type="button" onClick={onClose}>
          close-scan
        </button>
      </div>
    ) : null,
  BulkImportSheet: ({
    open,
    onClose,
  }: {
    open: boolean;
    onClose: () => void;
  }) =>
    open ? (
      <div data-testid="bulk-import-sheet">
        <button type="button" onClick={onClose}>
          close-bulk
        </button>
      </div>
    ) : null,
}));

import { FinykScanEntryPoints } from "./FinykScanEntryPoints";
import type { ManualExpenseWriteThroughStorage } from "../hooks/manualExpenseWriteThrough";

function ControlledEntryPoints({
  onAddExpense,
  storage,
  onOpenAuth,
}: {
  onAddExpense: () => void;
  storage: ManualExpenseWriteThroughStorage;
  onOpenAuth: () => void;
}) {
  return (
    <FinykScanEntryPoints
      onAddExpense={onAddExpense}
      storage={storage}
      onReceiptLinked={vi.fn()}
      onOpenAuth={onOpenAuth}
    >
      <FinykQuickActions />
      <FinykDocuments />
    </FinykScanEntryPoints>
  );
}

function renderEntryPoints(onAddExpense = vi.fn(), onOpenAuth = vi.fn()) {
  const storage: ManualExpenseWriteThroughStorage = {
    manualExpenses: [],
    addManualExpense: vi.fn(),
    removeManualExpense: vi.fn(),
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ControlledEntryPoints
          onAddExpense={onAddExpense}
          storage={storage}
          onOpenAuth={onOpenAuth}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { onAddExpense, onOpenAuth };
}

afterEach(() => {
  sessionStorage.removeItem("finyk:pendingSource");
  useAuthOptionalMock.mockReturnValue(null);
});

function pickSource(label: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
}

describe("FinykScanEntryPoints", () => {
  it("показує прямі дії без проміжного аркуша", () => {
    renderEntryPoints();
    expect(
      document.documentElement.style.getPropertyValue(
        "--sgt-quick-actions-inset",
      ),
    ).toMatch(/^\d+px$/);
    expect(screen.queryByTestId("add-sources")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Додати" })).toBeNull();
    for (const label of ["Запис", "Чек", "Імпорт документів"]) {
      expect(
        screen.getByRole("button", { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument();
    }
    expect(screen.queryByTestId("receipt-scan-sheet")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bulk-import-sheet")).not.toBeInTheDocument();
  });

  it("«Запис» calls onAddExpense directly (no sheet mount)", () => {
    const { onAddExpense } = renderEntryPoints();
    pickSource("Запис");
    expect(onAddExpense).toHaveBeenCalled();
    expect(screen.queryByTestId("receipt-scan-sheet")).not.toBeInTheDocument();
  });

  it("«Чек» mounts ReceiptScanSheet lazily, closing unmounts it", async () => {
    renderEntryPoints();
    pickSource("Чек");
    await waitFor(() =>
      expect(screen.getByTestId("receipt-scan-sheet")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText("close-scan"));
    await waitFor(() =>
      expect(
        screen.queryByTestId("receipt-scan-sheet"),
      ).not.toBeInTheDocument(),
    );
  });

  it("«Імпорт документів» mounts BulkImportSheet lazily, closing unmounts it", async () => {
    renderEntryPoints();
    pickSource("Імпорт документів");
    await waitFor(() =>
      expect(screen.getByTestId("bulk-import-sheet")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText("close-bulk"));
    await waitFor(() =>
      expect(screen.queryByTestId("bulk-import-sheet")).not.toBeInTheDocument(),
    );
  });

  // Регресія A1 (аудит 2026-09-11, хвиля 2): `onOpenAuth` був опційним, і
  // `onOpenAuth?.()` тихо не робив нічого, коли shell забував його
  // передати — анонім тапав дію, яка виглядала робочою. `onOpenAuth`
  // тепер обовʼязковий пропс (TS не дає зібрати виклик без обробника);
  // цей тест підтверджує, що анонімний гейт справді його викликає.
  it.each(["Чек", "Імпорт документів"])(
    "повертає фокус до «%s», навіть якщо дотик не сфокусував кнопку",
    (name) => {
      useAuthOptionalMock.mockReturnValue({ user: null });
      renderEntryPoints();
      const trigger = screen.getByRole("button", { name });
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
      expect(trigger).toHaveFocus();
    },
  );

  it("анонім, який тапає «Чек», отримує onOpenAuth — без мовчазного no-op", () => {
    useAuthOptionalMock.mockReturnValue({ user: null });
    const { onOpenAuth } = renderEntryPoints();
    pickSource("Чек");
    // Спершу підтвердження, а не мовчазний перехід на вхід.
    expect(onOpenAuth).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("receipt-scan-sheet")).not.toBeInTheDocument();
  });

  it("«Не зараз» у підтвердженні не веде на вхід", () => {
    useAuthOptionalMock.mockReturnValue({ user: null });
    const { onOpenAuth } = renderEntryPoints();
    pickSource("Чек");
    fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
    expect(onOpenAuth).not.toHaveBeenCalled();
  });

  it("пояснює вхід для документів і повертає фокус на джерело", () => {
    useAuthOptionalMock.mockReturnValue({ user: null });
    renderEntryPoints();
    const trigger = screen.getByRole("button", { name: "Імпорт документів" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(
      screen.getByText("Щоб імпортувати документи, увійди в акаунт"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
    expect(trigger).toHaveFocus();
    expect(sessionStorage.getItem("finyk:pendingSource")).toBeNull();
  });

  it("анонім, який тапає «Імпорт документів», теж отримує onOpenAuth", () => {
    useAuthOptionalMock.mockReturnValue({ user: null });
    const { onOpenAuth } = renderEntryPoints();
    pickSource("Імпорт документів");
    expect(onOpenAuth).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("bulk-import-sheet")).not.toBeInTheDocument();
  });
});

it.each(["receipt", "import"])(
  "відновлює %s після входу лише один раз",
  async (source) => {
    sessionStorage.setItem("finyk:pendingSource", source + ":" + Date.now());
    useAuthOptionalMock.mockReturnValue({ user: {} });
    renderEntryPoints();
    expect(
      await screen.findByTestId(
        source === "receipt" ? "receipt-scan-sheet" : "bulk-import-sheet",
      ),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem("finyk:pendingSource")).toBeNull();
  },
);

it("не відкриває давній намір після входу", async () => {
  sessionStorage.setItem(
    "finyk:pendingSource",
    "receipt:" + (Date.now() - 610000),
  );
  useAuthOptionalMock.mockReturnValue({ user: {} });
  renderEntryPoints();
  await Promise.resolve();
  expect(screen.queryByTestId("receipt-scan-sheet")).toBeNull();
  expect(sessionStorage.getItem("finyk:pendingSource")).toBeNull();
});
