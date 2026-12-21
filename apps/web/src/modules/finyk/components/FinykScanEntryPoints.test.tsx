// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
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

/**
 * Аркуш масового імпорту контрольований ззовні (`FinykApp` тримає його
 * стан), тож тест тримає той стан
 * так само, як `FinykApp` — інакше перевірявся б не той контракт, який
 * компонент насправді має.
 */
function ControlledEntryPoints({
  onAddExpense,
  storage,
  onOpenAuth,
}: {
  onAddExpense: () => void;
  storage: ManualExpenseWriteThroughStorage;
  onOpenAuth: () => void;
}) {
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  return (
    <FinykScanEntryPoints
      onAddExpense={onAddExpense}
      storage={storage}
      onReceiptLinked={vi.fn()}
      bulkImportOpen={bulkImportOpen}
      onBulkImportOpenChange={setBulkImportOpen}
      onOpenAuth={onOpenAuth}
    />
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

/** Кнопка «+ Додати» в куті, далі рядок джерела в аркуші. */
function pickSource(label: string) {
  fireEvent.click(screen.getByRole("button", { name: "Додати" }));
  fireEvent.click(
    screen.getByRole("button", { name: new RegExp(`^${label}`) }),
  );
}

describe("FinykScanEntryPoints", () => {
  it("renders the corner button; the sources sheet lists all three entries", () => {
    renderEntryPoints();
    const action = screen.getByTestId("corner-action");
    expect(action).toHaveClass("fixed");
    expect(action).not.toHaveClass("border-t");
    expect(action).not.toHaveClass("bg-bg");
    expect(
      document.documentElement.style.getPropertyValue("--sgt-add-inset"),
    ).toBe("");
    expect(screen.queryByTestId("add-sources")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    for (const label of ["Вручну", "Чек", "Документи"]) {
      expect(
        screen.getByRole("button", { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument();
    }
    expect(screen.queryByTestId("receipt-scan-sheet")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bulk-import-sheet")).not.toBeInTheDocument();
  });

  it("«Вручну» calls onAddExpense directly (no sheet mount)", () => {
    const { onAddExpense } = renderEntryPoints();
    pickSource("Вручну");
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

  it("«Документи» mounts BulkImportSheet lazily, closing unmounts it", async () => {
    renderEntryPoints();
    pickSource("Документи");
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

  it("анонім бачить підпис «Доступно після входу» один раз для «Чек» і «Документи»", () => {
    useAuthOptionalMock.mockReturnValue({ user: null });
    renderEntryPoints();
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(screen.getAllByText("Доступно після входу")).toHaveLength(1);
  });

  it("анонім, який тапає «Документи», теж отримує onOpenAuth", () => {
    useAuthOptionalMock.mockReturnValue({ user: null });
    const { onOpenAuth } = renderEntryPoints();
    pickSource("Документи");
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
