// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 * Extended tests for NutritionApp covering callback handlers not exercised
 * by the base smoke tests:
 *   • handleOpenMealPhoto  (onOpenMealPhoto passed to useNutritionPwaAction —
 *     opens AddMealSheet at its photo step via addMealInitialStep). Раніше
 *     той самий хендлер приходив ще й з CTA-картки «Огляду»; картку прибрано
 *     2026-08-17, тож єдиний зовнішній вхід — PWA-шорткат / hub quick-action.
 *   • handleQuickAddMealFromChip  (onQuickAddMeal from NutritionStartPage)
 *   • handleRequestAddMeal + pending "open-add-meal" effect
 *   • handlePullRefresh + handlePullRefreshError  (PTR callbacks)
 *   • wrappedSaveMeal – add path and edit path  (via NutritionOverlays)
 *   • statusText / err banners  (via captured setters from hook args)
 *   • shoppingToPantry.addCheckedToPantry  (via NutritionPantryPage)
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import type { Meal } from "@sergeant/nutrition-domain";
import { todayISODate } from "@sergeant/nutrition-domain";

// ─── Storage chain ─────────────────────────────────────────────────────────
vi.mock("./lib/nutritionStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/nutritionStorage")>()),
  canTransferShoppingToPantry: () => true,
}));

vi.mock("@shared/lib/storage/storage", () => ({
  safeReadLS: vi.fn(() => null),
  safeWriteLS: vi.fn(() => true),
  safeReadStringLS: vi.fn(() => null),
  safeReadLSDurable: vi.fn(() => null),
  safeReadStringLSDurable: vi.fn(() => null),
  safeReadLSValidated: vi.fn(() => null),
  safeRemoveLS: vi.fn(() => true),
  safeListLSKeys: vi.fn(() => []),
  webKVStore: {
    get: vi.fn(() => null),
    set: vi.fn(),
    remove: vi.fn(),
    onChange: vi.fn(() => () => undefined),
  },
}));

// ─── Captured callback refs ─────────────────────────────────────────────────
// We capture the setErr / setStatusText callbacks passed from NutritionApp to
// the mocked hooks, so tests can call them imperatively.
let capturedSetErr!: (val: string) => void;
let capturedSetStatusText!: (val: string) => void;

// ─── Hook mocks ─────────────────────────────────────────────────────────────

vi.mock("./hooks/useNutritionDualWriteBoot", () => ({
  useNutritionDualWriteBoot: vi.fn(),
}));

vi.mock("./hooks/useNutritionSqliteReadBoot", () => ({
  useNutritionSqliteReadBoot: vi.fn(),
  isNutritionReadCacheSettled: () => true,
}));

vi.mock("./lib/sqliteReadGate", () => ({
  useNutritionSqliteReadTick: vi.fn(() => 0),
}));

vi.mock("./hooks/useNutritionRoute", () => ({
  useNutritionRoute: vi.fn(() => ({
    activePage: "start" as const,
    setActivePage: vi.fn(),
    setActivePageAndHash: vi.fn(),
    pantrySubTab: "items" as const,
    menuSubTab: "plan" as const,
    setPantrySubTab: vi.fn(),
    setMenuSubTab: vi.fn(),
  })),
}));

vi.mock("./hooks/useNutritionFirstRun", () => ({
  useNutritionFirstRun: vi.fn(() => ({
    firstRunNutritionActive: false,
    markNutritionSeen: vi.fn(),
    setFirstRunNutritionSurface: vi.fn(),
  })),
}));

vi.mock("./hooks/useNutritionPantries", () => ({
  useNutritionPantries: vi.fn(() => ({
    pantries: [],
    activePantryId: "default",
    effectiveItems: [],
    pantryStorageErr: "",
    pantryItems: [],
    upsertItem: vi.fn(),
    upsertItemForAutoImport: vi.fn(() => []),
    revertReplenish: vi.fn(),
    removeItem: vi.fn(),
    consumeItem: vi.fn(),
    addPantry: vi.fn(),
    removePantry: vi.fn(),
    setActivePantryId: vi.fn(),
    editPantry: vi.fn(),
    clearPantry: vi.fn(),
    replaceFromJsonText: vi.fn(),
    importText: vi.fn(),
  })),
}));

const mockLog = {
  nutritionLog: {} as Record<string, { meals: Meal[] }>,
  setNutritionLog: vi.fn(),
  selectedDate: "2026-01-01",
  setSelectedDate: vi.fn(),
  addMealSheetOpen: false,
  setAddMealSheetOpen: vi.fn(),
  getActiveDate: () => "2026-01-01",
  handleAddMeal: vi.fn(() => "2026-01-01"),
  handleEditMeal: vi.fn(),
  handleRemoveMeal: vi.fn(),
  handleRestoreMeal: vi.fn(),
  storageErr: "",
  duplicateYesterday: vi.fn(),
  replaceLogFromJsonText: vi.fn(),
  mergeLogFromJsonText: vi.fn(),
  trimLogToLastDays: vi.fn(),
};

vi.mock("./hooks/useNutritionLog", () => ({
  useNutritionLog: vi.fn(() => ({ ...mockLog })),
}));

vi.mock("./hooks/useNutritionUiState", () => ({
  useNutritionUiState: vi.fn(() => ({
    editingMeal: null,
    setEditingMeal: vi.fn(),
    recipes: [],
    setRecipes: vi.fn(),
    recipesTried: false,
    setRecipesTried: vi.fn(),
    recipesRaw: "",
    setRecipesRaw: vi.fn(),
    weekPlan: null,
    setWeekPlan: vi.fn(),
    weekPlanRaw: "",
    setWeekPlanRaw: vi.fn(),
    weekPlanBusy: false,
    setWeekPlanBusy: vi.fn(),
    dayPlan: null,
    setDayPlan: vi.fn(),
    dayPlanBusy: false,
    setDayPlanBusy: vi.fn(),
    shoppingBusy: false,
    setShoppingBusy: vi.fn(),
    pantryScannerOpen: false,
    setPantryScannerOpen: vi.fn(),
    pantryScanStatus: "",
    setPantryScanStatus: vi.fn(),
  })),
}));

const mockShopping = {
  shoppingList: { categories: [] },
  checkedItems: [
    { id: "s1", name: "Молоко" },
    { id: "s2", name: "Яйця" },
  ],
  // Справжній `useShoppingToPantry` прибирає зі списку те, що лягло в комору.
  removeItems: vi.fn(),
  restoreItems: vi.fn(),
  addItems: vi.fn(),
  toggleItem: vi.fn(),
  clearChecked: vi.fn(),
  removeItem: vi.fn(),
  replaceFromJsonText: vi.fn(),
};
vi.mock("./hooks/useShoppingList", () => ({
  useShoppingList: vi.fn(() => ({ ...mockShopping })),
}));

vi.mock("./hooks/useNutritionReminders", () => ({
  useNutritionReminders: vi.fn(),
}));

vi.mock("./hooks/useNutritionPwaAction", () => ({
  useNutritionPwaAction: vi.fn(),
}));

vi.mock("./hooks/useNutritionRecipeCache", () => ({
  useNutritionRecipeCache: vi.fn(() => ({ equipmentChanged: false })),
}));

vi.mock("./hooks/useNutritionPrefsState", () => ({
  useNutritionPrefsState: vi.fn(() => ({
    prefs: { goal: "balanced", servings: 2, timeMinutes: 30, exclude: [] },
    setPrefs: vi.fn(),
    prefsStorageErr: "",
  })),
}));

vi.mock("./hooks/usePantryBarcodeScan", () => ({
  usePantryBarcodeScan: vi.fn(() => ({
    scan: vi.fn(),
    notice: null,
    retry: vi.fn(),
    dismissNotice: vi.fn(),
  })),
}));

vi.mock("./hooks/useNutritionRemoteActions", () => ({
  useNutritionRemoteActions: vi.fn(
    (args: {
      setErr: (v: string) => void;
      setStatusText: (v: string) => void;
    }) => {
      capturedSetErr = args.setErr;
      capturedSetStatusText = args.setStatusText;
      return {
        recommendRecipes: vi.fn(),
        fetchWeekPlan: vi.fn(),
        fetchDayPlan: vi.fn(),
        addMealFromPlan: vi.fn(),
        generateShoppingList: vi.fn(),
      };
    },
  ),
}));

vi.mock("./lib/recipeCache", () => ({
  buildRecipeCacheKey: vi.fn(() => "cache-key-test"),
  buildRecipeEquipmentKey: vi.fn(() => ""),
  readRecipeCache: vi.fn(() => null),
}));

vi.mock("./lib/mealPhotoStorage", () => ({
  fileToThumbnailBlob: vi.fn(() => Promise.resolve(null)),
  saveMealThumbnail: vi.fn(() => Promise.resolve()),
}));

vi.mock("./lib/mealId", () => ({
  newMealId: vi.fn(() => "meal-extra-id"),
}));

vi.mock("./lib/nutritionFormat", () => ({
  todayISODate: vi.fn(() => "2026-01-01"),
}));

vi.mock("@shared/lib/modules/cloudPullRequest", () => ({
  requestCloudPull: vi.fn(() => Promise.resolve()),
}));

vi.mock("@shared/hooks/useCloudPullPending", () => ({
  useCloudPullPending: vi.fn(() => false),
}));

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  show: vi.fn(),
};
vi.mock("@shared/hooks/useToast", () => ({
  useToast: vi.fn(() => mockToast),
}));

const mockInvalidateQueries = vi.fn(() => Promise.resolve());
vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query",
  );
  return {
    ...actual,
    useQueryClient: vi.fn(() => ({ invalidateQueries: mockInvalidateQueries })),
  };
});

// ─── Child component mocks — exposing callback props ─────────────────────────

vi.mock("./components/NutritionHeader", () => ({
  NutritionHeader: () => <div data-testid="nutrition-header" />,
}));

vi.mock("./components/NutritionBottomNav", () => ({
  NutritionBottomNav: () => <nav data-testid="nutrition-bottom-nav" />,
}));

vi.mock("./components/NutritionPantrySelector", () => ({
  NutritionPantrySelector: () => (
    <div data-testid="nutrition-pantry-selector" />
  ),
}));

// NutritionOverlays exposes save and quick-repeat callbacks plus the
// addMealInitialStep marker (крок, з якого відкриється AddMealSheet).
vi.mock("./components/NutritionOverlays", () => ({
  NutritionOverlays: ({
    wrappedSaveMeal,
    addMealInitialStep,
    addMealInitialSourceTab,
    onQuickAddMeal,
    editingMeal,
    openMealTypeSheet,
    onCloseMealTypeSheet,
  }: {
    wrappedSaveMeal: (meal: Meal) => Promise<void>;
    addMealInitialStep?: "source" | "photo";
    addMealInitialSourceTab?: string;
    onQuickAddMeal: (chip: {
      label: string;
      macros: {
        kcal: number;
        protein_g: number;
        fat_g: number;
        carbs_g: number;
      };
      grams: number;
    }) => void;
    editingMeal: Meal | null;
    openMealTypeSheet: string | null;
    onCloseMealTypeSheet: () => void;
  }) => (
    <div
      data-testid="nutrition-overlays"
      data-initial-step={addMealInitialStep ?? "source"}
      data-initial-source-tab={addMealInitialSourceTab ?? "search"}
      data-meal-type={openMealTypeSheet ?? "closed"}
    >
      <button
        type="button"
        data-testid="close-meal-type"
        onClick={onCloseMealTypeSheet}
      >
        Close meal type
      </button>
      <button
        type="button"
        data-testid="save-meal-add"
        onClick={() =>
          void wrappedSaveMeal({
            id: "m1",
            name: "Тест",
            time: "08:00",
            mealType: "breakfast",
            label: "Сніданок",
            macros: { kcal: 400, protein_g: 30, fat_g: 10, carbs_g: 50 },
            source: "manual",
            macroSource: "manual",
            amount_g: 200,
            foodId: null,
          } as Meal)
        }
      >
        Save Add
      </button>
      {editingMeal && (
        <button
          type="button"
          data-testid="save-meal-edit"
          onClick={() =>
            void wrappedSaveMeal({
              id: "m1",
              name: "Тест Ред",
              time: "09:00",
              mealType: "lunch",
              label: "Обід",
              macros: { kcal: 600, protein_g: 40, fat_g: 20, carbs_g: 60 },
              source: "manual",
              macroSource: "manual",
              amount_g: 300,
              foodId: null,
            } as Meal)
          }
        >
          Save Edit
        </button>
      )}
      <button
        type="button"
        data-testid="quick-add"
        onClick={() =>
          onQuickAddMeal({
            label: "Куряча грудка",
            macros: { kcal: 300, protein_g: 55, fat_g: 3, carbs_g: 0 },
            grams: 200,
          })
        }
      >
        Quick Add
      </button>
    </div>
  ),
}));

// NutritionStartPage owns navigation from the dashboard.
vi.mock("./pages/NutritionStartPage", () => ({
  NutritionStartPage: ({
    onPickMeal,
  }: {
    onPickMeal: (type: string) => void;
  }) => (
    <div data-testid="nutrition-start-page">
      <button type="button" onClick={() => onPickMeal("breakfast")}>
        pick-breakfast
      </button>
    </div>
  ),
}));

vi.mock("./pages/NutritionPantryPage", () => ({
  NutritionPantryPage: (props: {
    setPantrySubTab: (id: string) => void;
    setPantryScanStatus: (status: string) => void;
    setPantryScannerOpen: (open: boolean) => void;
    onRetryPantryBarcode: () => void;
    onDismissPantryBarcodeNotice: () => void;
    generateShoppingList: () => void;
    shoppingToPantry: { addCheckedToPantry: () => void };
  }) => (
    <div data-testid="nutrition-pantry-page">
      <button onClick={() => props.setPantrySubTab("shopping")}>subtab</button>
      <button onClick={() => props.setPantryScanStatus("ready")}>
        scan-status
      </button>
      <button onClick={() => props.setPantryScannerOpen(true)}>
        open-scanner
      </button>
      <button onClick={() => props.onRetryPantryBarcode()}>
        retry-barcode
      </button>
      <button onClick={() => props.onDismissPantryBarcodeNotice()}>
        dismiss-barcode
      </button>
      <button onClick={() => props.generateShoppingList()}>
        generate-list
      </button>
      <button onClick={() => props.shoppingToPantry.addCheckedToPantry()}>
        add-checked
      </button>
    </div>
  ),
}));

vi.mock("./pages/NutritionLogPage", () => ({
  NutritionLogPage: () => <div data-testid="nutrition-log-page" />,
}));

vi.mock("./pages/NutritionMenuPage", () => ({
  NutritionMenuPage: () => <div data-testid="nutrition-menu-page" />,
}));

vi.mock("@shared/components/layout", () => ({
  MeshBackground: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="mesh-background">{children}</div>
  ),
  ModuleAccentProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="module-accent-provider">{children}</div>
  ),
  SwipePages: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="swipe-pages">{children}</div>
  ),
}));

// PullToRefresh exposes onRefresh and onError; like the real hook, a
// rejected onRefresh is routed into onError.
vi.mock("@shared/components/ui/PullToRefresh", () => ({
  PullToRefresh: ({
    children,
    onRefresh,
    onError,
    enabled,
  }: {
    children: React.ReactNode;
    onRefresh: () => Promise<void>;
    onError: () => void;
    enabled: boolean;
  }) => (
    <div data-testid="pull-to-refresh" data-enabled={String(enabled)}>
      <button
        type="button"
        data-testid="ptr-refresh"
        onClick={() => {
          onRefresh().catch(onError);
        }}
      >
        Refresh
      </button>
      <button type="button" data-testid="ptr-error" onClick={onError}>
        Error
      </button>
      {children}
    </div>
  ),
}));

// ─── Imports (after mocks) ─────────────────────────────────────────────────
import NutritionApp from "./NutritionApp";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

// Автоімпорт Сільпо в NutritionApp читає sync-state через справжній
// `useQuery`, тож дереву потрібен клієнт, хоч `useQueryClient` і замоканий.
function QueryWrapper({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
import { useNutritionLog } from "./hooks/useNutritionLog";
import { useNutritionUiState } from "./hooks/useNutritionUiState";
import { useNutritionRoute } from "./hooks/useNutritionRoute";
import { useNutritionPwaAction } from "./hooks/useNutritionPwaAction";
import type { UseNutritionRouteResult } from "./hooks/useNutritionRoute";
import type { NutritionPage } from "./lib/nutritionRouter";
import { requestCloudPull } from "@shared/lib/modules/cloudPullRequest";

function mockRoute(activePage: NutritionPage): UseNutritionRouteResult {
  return {
    activePage,
    linkedDate: null,
    setActivePage: vi.fn(),
    setActivePageAndHash: vi.fn(),
    pantrySubTab: "items",
    menuSubTab: "plan",
    setPantrySubTab: vi.fn(),
    setMenuSubTab: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockLog.nutritionLog = {};
  vi.mocked(useNutritionRoute).mockReturnValue(mockRoute("start"));
});

// ─── Tests ─────────────────────────────────────────────────────────────────

describe("NutritionApp — день нового запису", () => {
  it.each([
    ["log", "selected"],
    ["start", "today"],
    ["menu", "today"],
    ["pantry", "today"],
  ] as const)("на вкладці %s використовує режим %s", (page, scope) => {
    vi.mocked(useNutritionRoute).mockReturnValue(mockRoute(page));
    render(<NutritionApp />, { wrapper: QueryWrapper });
    expect(useNutritionLog).toHaveBeenCalledWith(scope);
  });
});

describe("NutritionApp — handleOpenMealPhoto", () => {
  /**
   * Хендлер більше не має UI-входу всередині модуля (CTA-картку «Огляду»
   * прибрано 2026-08-17) — його єдиний зовнішній споживач це
   * `useNutritionPwaAction` (PWA-шорткат `add_meal_photo` + hub
   * quick-action). Беремо його прямо з аргументів мокнутого хука.
   */
  function openMealPhoto() {
    const args = vi.mocked(useNutritionPwaAction).mock.calls.at(-1)?.[0];
    expect(
      args,
      "useNutritionPwaAction має отримати onOpenMealPhoto",
    ).toBeTruthy();
    act(() => {
      args!.onOpenMealPhoto();
    });
  }

  it("opens the add-meal sheet at the photo step", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    openMealPhoto();
    expect(
      vi.mocked(useNutritionLog)().setAddMealSheetOpen,
    ).toHaveBeenCalledWith(true);
    expect(screen.getByTestId("nutrition-overlays")).toHaveAttribute(
      "data-initial-step",
      "photo",
    );
  });

  it("a later plain add-meal open resets the sheet back to the source step", () => {
    // Регресія залишкового кроку: після входу через фото-шорткат звичайний
    // вибір сніданку не має відкривати sheet на кроці фото.
    render(<NutritionApp />, { wrapper: QueryWrapper });
    openMealPhoto();
    expect(screen.getByTestId("nutrition-overlays")).toHaveAttribute(
      "data-initial-step",
      "photo",
    );
    fireEvent.click(screen.getByRole("button", { name: "pick-breakfast" }));
    expect(screen.getByTestId("nutrition-overlays")).toHaveAttribute(
      "data-initial-step",
      "source",
    );
  });

  it("шорткат «Штрихкод» відкриває крок джерела на вкладці скану", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    act(() =>
      vi
        .mocked(useNutritionPwaAction)
        .mock.calls.at(-1)?.[0]
        .onOpenAddMeal("scan"),
    );
    const overlays = screen.getByTestId("nutrition-overlays");
    expect(overlays).toHaveAttribute("data-initial-step", "source");
    expect(overlays).toHaveAttribute("data-initial-source-tab", "scan");
  });
});

describe("NutritionApp — handleQuickAddMealFromChip", () => {
  it("calls log.handleAddMeal and toast.success with the chip data", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    fireEvent.click(screen.getByTestId("quick-add"));
    expect(vi.mocked(useNutritionLog)().handleAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Куряча грудка",
        source: "manual",
        macroSource: "manual",
        macros: expect.objectContaining({ kcal: 300 }),
      }),
    );
    expect(mockToast.success).toHaveBeenCalledWith(
      expect.stringContaining("300 ккал"),
      undefined,
      expect.objectContaining({ label: "Скасувати" }),
    );
  });

  it("quick-add undo calls log.handleRemoveMeal", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    fireEvent.click(screen.getByTestId("quick-add"));
    const successCall = mockToast.success.mock.calls[0]!;
    const undoAction = successCall[2] as { label: string; onClick: () => void };
    undoAction.onClick();
    expect(vi.mocked(useNutritionLog)().handleRemoveMeal).toHaveBeenCalled();
  });
});

describe("NutritionApp — handlePullRefresh / handlePullRefreshError", () => {
  it("handlePullRefresh calls invalidateQueries and requestCloudPull", async () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    await act(async () => {
      fireEvent.click(screen.getByTestId("ptr-refresh"));
    });
    expect(mockInvalidateQueries).toHaveBeenCalled();
    expect(requestCloudPull).toHaveBeenCalledWith(2500);
  });

  // PR-H3 tail: a failed cloud pull (offline) must surface as an error,
  // not as a silent successful refresh.
  it("routes a rejected cloud pull into onError (failure toast)", async () => {
    vi.mocked(requestCloudPull).mockRejectedValueOnce(new Error("offline"));
    render(<NutritionApp />, { wrapper: QueryWrapper });
    await act(async () => {
      fireEvent.click(screen.getByTestId("ptr-refresh"));
    });
    expect(mockInvalidateQueries).toHaveBeenCalled();
    expect(mockToast.error).toHaveBeenCalledWith(
      expect.stringContaining("Не вдалося оновити"),
      undefined,
      expect.objectContaining({ label: "Повторити" }),
    );
  });

  it("handlePullRefreshError calls toast.error with a retry action", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    fireEvent.click(screen.getByTestId("ptr-error"));
    expect(mockToast.error).toHaveBeenCalledWith(
      expect.stringContaining("Не вдалося оновити"),
      undefined,
      expect.objectContaining({ label: "Повторити" }),
    );
  });

  it("the retry action in the error toast calls invalidateQueries again", async () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    fireEvent.click(screen.getByTestId("ptr-error"));
    const errorCall = mockToast.error.mock.calls[0]!;
    const retryAction = errorCall[2] as { label: string; onClick: () => void };
    await act(async () => {
      retryAction.onClick();
    });
    expect(mockInvalidateQueries).toHaveBeenCalled();
  });
});

describe("NutritionApp — wrappedSaveMeal (add path)", () => {
  it("add path calls log.handleAddMeal and shows success toast", async () => {
    // editingMeal is null by default → add path
    render(<NutritionApp />, { wrapper: QueryWrapper });
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-meal-add"));
    });
    expect(vi.mocked(useNutritionLog)().handleAddMeal).toHaveBeenCalled();
    // Додавання миттєве — тост зобовʼязаний нести «Скасувати»
    // (бета-фідбек 2026-08-07), як quick-chip і деструктивні дії Routine.
    expect(mockToast.success).toHaveBeenCalledWith(
      "Страву додано.",
      undefined,
      expect.objectContaining({ label: "Скасувати" }),
    );
    // Undo реально видаляє щойно доданий запис із дати журналу.
    const action = mockToast.success.mock.calls.at(-1)?.[2] as
      { onClick?: () => void } | undefined;
    action?.onClick?.();
    expect(vi.mocked(useNutritionLog)().handleRemoveMeal).toHaveBeenCalledWith(
      "2026-01-01",
      expect.any(String),
    );
  });
});

describe("NutritionApp — wrappedSaveMeal (edit path)", () => {
  it("edit path calls log.handleEditMeal and shows edit success toast", async () => {
    vi.mocked(useNutritionUiState).mockReturnValueOnce({
      ...(vi.mocked(useNutritionUiState)() as ReturnType<
        typeof useNutritionUiState
      >),
      editingMeal: {
        id: "m1",
        name: "Старий запис",
        date: "2026-01-01",
      } as import("./hooks/useNutritionUiState").EditingMealState,
      setEditingMeal: vi.fn(),
    } as ReturnType<typeof useNutritionUiState>);

    vi.mocked(useNutritionLog).mockReturnValueOnce({
      ...mockLog,
      nutritionLog: { "2026-01-01": { meals: [{ id: "m1" } as Meal] } },
    } as unknown as ReturnType<typeof useNutritionLog>);
    render(<NutritionApp />, { wrapper: QueryWrapper });
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-meal-edit"));
    });
    expect(vi.mocked(useNutritionLog)().handleEditMeal).toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith("Страву оновлено.");
  });

  it("страву вже прибрав інший пристрій: без «оновлено», з поясненням", async () => {
    mockLog.handleEditMeal.mockClear();
    mockToast.success.mockClear();
    vi.mocked(useNutritionUiState).mockReturnValueOnce({
      ...(vi.mocked(useNutritionUiState)() as ReturnType<
        typeof useNutritionUiState
      >),
      editingMeal: {
        id: "m1",
        name: "Старий запис",
        date: "2026-01-01",
      } as import("./hooks/useNutritionUiState").EditingMealState,
    } as ReturnType<typeof useNutritionUiState>);
    render(<NutritionApp />, { wrapper: QueryWrapper });
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-meal-edit"));
    });
    expect(mockLog.handleEditMeal).not.toHaveBeenCalled();
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.warning).toHaveBeenCalledWith(
      expect.stringContaining("Зміни не збережено"),
    );
  });
});

describe("NutritionApp — page shells", () => {
  it.each([
    ["log", "nutrition-log-page"],
    ["pantry", "nutrition-pantry-page"],
    ["menu", "nutrition-menu-page"],
  ] as const)("renders the %s page", (page, testId) => {
    vi.mocked(useNutritionRoute).mockReturnValue(mockRoute(page));
    render(<NutritionApp />, { wrapper: QueryWrapper });
    expect(screen.getByTestId(testId)).toBeInTheDocument();
  });

  it("exposes pantry actions and forwards their callbacks", () => {
    vi.mocked(useNutritionRoute).mockReturnValue(mockRoute("pantry"));
    render(<NutritionApp />, { wrapper: QueryWrapper });
    for (const label of [
      "subtab",
      "scan-status",
      "open-scanner",
      "retry-barcode",
      "dismiss-barcode",
      "generate-list",
      "add-checked",
    ]) {
      fireEvent.click(screen.getByRole("button", { name: label }));
    }
    expect(screen.getByTestId("nutrition-pantry-page")).toBeInTheDocument();
    expect(mockShopping.removeItems).toHaveBeenCalledWith(["s1", "s2"]);
  });

  it("opens the populated meal segment and closes its detail sheet", () => {
    mockLog.nutritionLog = {
      [todayISODate()]: {
        meals: [{ id: "m1", mealType: "breakfast" }],
      },
    } as typeof mockLog.nutritionLog;
    vi.mocked(useNutritionRoute).mockReturnValue(mockRoute("start"));
    render(<NutritionApp />, { wrapper: QueryWrapper });

    fireEvent.click(screen.getByRole("button", { name: "pick-breakfast" }));
    expect(screen.getByTestId("nutrition-overlays")).toHaveAttribute(
      "data-meal-type",
      "breakfast",
    );
    fireEvent.click(screen.getByTestId("close-meal-type"));
    expect(screen.getByTestId("nutrition-overlays")).toHaveAttribute(
      "data-meal-type",
      "closed",
    );
  });
});

describe("NutritionApp — statusText and err banners", () => {
  it("shows a status banner when setStatusText is called by a hook", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    // capturedSetStatusText is populated when useNutritionRemoteActions mock runs
    act(() => {
      capturedSetStatusText("Операція успішна");
    });
    expect(screen.getByText("Операція успішна")).toBeInTheDocument();
  });

  it("shows a danger notice when setErr is called by a hook", () => {
    render(<NutritionApp />, { wrapper: QueryWrapper });
    act(() => {
      capturedSetErr("Помилка мережі");
    });
    const notice = screen.getByRole("alert");
    expect(notice).toHaveTextContent("Помилка мережі");
    expect(notice.className).toContain("text-danger-strong");
  });
});
