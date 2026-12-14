// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import React from "react";

/**
 * E3 — useSWUpdate defer-while-busy regression tests.
 *
 * Verifies:
 *  1. When Hub is idle and no mutations are in-flight, the update-prompt
 *     fires immediately on `pwa-update-ready`.
 *  2. When Hub is streaming the prompt is deferred until streaming stops.
 *  3. When mutations are in-flight the prompt is deferred until they finish.
 *  4. Hard 10-minute timeout forces the prompt even if Hub is still busy (R5).
 *  5. Prompt does not fire twice even after multiple re-renders.
 */

// --- Mock streamingStore ------------------------------------------------
const mockIsHubStreaming = vi.fn(() => false);
vi.mock("../hub/streamingStore", () => ({
  isHubStreaming: () => mockIsHubStreaming(),
  setHubStreaming: vi.fn(),
}));

// --- Mock useToast -------------------------------------------------------
const mockToastInfo = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastDismiss = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    info: mockToastInfo,
    success: mockToastSuccess,
    dismiss: mockToastDismiss,
    error: vi.fn(),
    warn: vi.fn(),
  }),
}));

const markOnboardingDone = vi.hoisted(() => vi.fn(() => true));
vi.mock("../onboarding/onboardingGate", () => ({
  isOnboardingDone: () => markOnboardingDone(),
}));

// Import AFTER mocks are registered.
import { useSWUpdate } from "./useSWUpdate";
import {
  installTypedInputTracker,
  registerDirtyState,
  resetDirtyStateForTests,
} from "@shared/lib/ui/dirtyState";
import { reloadOnceForChunkError } from "../lib/chunkReload";
import {
  PWA_RELOAD_DEFERRED_EVENT,
  handleNeedReload,
  resetSwReloadForTests,
} from "./swReload";

// -------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------

function makeMutationCache(pendingCount = 0) {
  const mutations = Array.from({ length: pendingCount }, () => ({
    state: { status: "pending" as const },
  }));
  return {
    getAll: () => mutations,
  };
}

/**
 * `applyUpdate` спершу читає реєстрацію SW, тож між кліком і рішенням
 * «слати SKIP_WAITING чи перезавантажуватись» лежить кілька мікротасків.
 * Таймери в цьому suite фейкові, тому чекати можна лише на них.
 */
async function flushMicrotasks(ticks = 5): Promise<void> {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

/**
 * Підміняє `navigator.serviceWorker` і `window.location.reload` на час одного
 * тесту. jsdom не має SW-реєстрації взагалі, а `location.reload` там —
 * неімплементована навігація, тож обидва треба стабити явно.
 */
function stubServiceWorker({ waiting }: { waiting: boolean }) {
  const reloadSpy = vi.fn();
  const originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...originalLocation, reload: reloadSpy },
  });
  // Справжній EventTarget: `applyUpdate` підписується на `controllerchange`.
  const swTarget = new EventTarget();
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: Object.assign(swTarget, {
      getRegistration: vi
        .fn()
        .mockResolvedValue({ waiting: waiting ? {} : null }),
    }),
  });
  return {
    reloadSpy,
    fireControllerChange() {
      swTarget.dispatchEvent(new Event("controllerchange"));
    },
    restore() {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: undefined,
      });
    },
  };
}

function makeWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return React.createElement(
      QueryClientProvider,
      { client: queryClient },
      children,
    );
  };
}

// -------------------------------------------------------------------------
// Suite
// -------------------------------------------------------------------------

describe("useSWUpdate — defer-while-busy", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers();
    mockIsHubStreaming.mockReturnValue(false);
    mockToastInfo.mockReset();
    markOnboardingDone.mockReturnValue(true);
    mockToastSuccess.mockReset();
    mockToastDismiss.mockReset();
    resetSwReloadForTests();
    resetDirtyStateForTests();

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    // Default: no pending mutations.
    vi.spyOn(queryClient, "getMutationCache").mockReturnValue(
      makeMutationCache(0) as ReturnType<QueryClient["getMutationCache"]>,
    );

    // Reset window state.
    delete window.__pwaUpdateReady;
    delete window.__pwaUpdateSW;
  });

  afterEach(() => {
    vi.useRealTimers();
    queryClient.clear();
  });

  it("shows toast immediately when Hub is idle and no mutations", () => {
    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-update-ready"));
    });

    expect(mockToastInfo).toHaveBeenCalledOnce();
    expect(mockToastInfo).toHaveBeenCalledWith(
      "Доступна нова версія",
      null,
      expect.objectContaining({
        label: "Оновити",
        dismissLabel: "Пізніше",
      }),
    );
  });

  it("defers toast while Hub is streaming, shows after stream ends", () => {
    mockIsHubStreaming.mockReturnValue(true);

    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-update-ready"));
    });

    // Still streaming — toast must NOT have fired.
    expect(mockToastInfo).not.toHaveBeenCalled();

    // Hub goes idle.
    mockIsHubStreaming.mockReturnValue(false);

    // Advance the poll interval (1 s) so the poller fires.
    act(() => {
      vi.advanceTimersByTime(1_000);
    });

    expect(mockToastInfo).toHaveBeenCalledOnce();
  });

  it("defers toast while mutations are in-flight, shows after they finish", () => {
    // Mutations running.
    vi.spyOn(queryClient, "getMutationCache").mockReturnValue(
      makeMutationCache(1) as ReturnType<QueryClient["getMutationCache"]>,
    );

    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-update-ready"));
    });

    expect(mockToastInfo).not.toHaveBeenCalled();

    // Mutations finish.
    vi.spyOn(queryClient, "getMutationCache").mockReturnValue(
      makeMutationCache(0) as ReturnType<QueryClient["getMutationCache"]>,
    );

    act(() => {
      vi.advanceTimersByTime(1_000);
    });

    expect(mockToastInfo).toHaveBeenCalledOnce();
  });

  it("R5 — hard 10-min timeout forces prompt even while Hub stays busy", () => {
    mockIsHubStreaming.mockReturnValue(true);

    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-update-ready"));
    });

    expect(mockToastInfo).not.toHaveBeenCalled();

    // Hub stays streaming the entire time.
    // Advance just under 10 minutes → still deferred.
    act(() => {
      vi.advanceTimersByTime(10 * 60 * 1_000 - 1);
    });
    expect(mockToastInfo).not.toHaveBeenCalled();

    // Cross the 10-minute boundary → force-shown.
    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(mockToastInfo).toHaveBeenCalledOnce();
  });

  it("does not show the toast twice after multiple re-renders", () => {
    const { rerender } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-update-ready"));
    });

    expect(mockToastInfo).toHaveBeenCalledOnce();

    rerender();
    rerender();

    expect(mockToastInfo).toHaveBeenCalledTimes(1);
  });

  it("не показує offline-ready тост, поки онбординг не пройдено", () => {
    markOnboardingDone.mockReturnValue(false);
    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-offline-ready"));
    });

    expect(mockToastInfo).not.toHaveBeenCalled();
  });

  it("shows offline-ready toast on pwa-offline-ready", () => {
    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      window.dispatchEvent(new Event("pwa-offline-ready"));
    });

    expect(mockToastInfo).toHaveBeenCalledWith(
      "Застосунок готовий до роботи офлайн",
      4000,
    );
  });

  it("shows toast immediately when __pwaUpdateReady is already set at mount", () => {
    window.__pwaUpdateReady = true;

    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    expect(mockToastInfo).toHaveBeenCalledOnce();
  });

  it("applyUpdate calls window.__pwaUpdateSW when available", async () => {
    const mockUpdateSW = vi.fn();
    window.__pwaUpdateSW = mockUpdateSW;
    const { reloadSpy, restore } = stubServiceWorker({ waiting: true });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });

    expect(mockUpdateSW).toHaveBeenCalledWith(true);
    // Waiting-воркер є — reload зробить сам `vite-plugin-pwa` на
    // `controlling`, тож дублювати його тут не можна.
    expect(reloadSpy).not.toHaveBeenCalled();

    restore();
    delete window.__pwaUpdateSW;
  });

  // Регресія: плашку піднімає не лише SW-шлях, а й build-id hard-floor
  // (`autoUpdate.ts`) — а він спрацьовує саме тоді, коли waiting-воркера
  // немає. `updateSW()` у цьому стані шле `SKIP_WAITING` в нікуди і reload не
  // відбувається, тож кнопка «Оновити» не робила рівно нічого.
  it("applyUpdate falls back to a reload when no waiting worker exists", async () => {
    const mockUpdateSW = vi.fn();
    window.__pwaUpdateSW = mockUpdateSW;
    const { reloadSpy, restore } = stubServiceWorker({ waiting: false });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });

    expect(mockUpdateSW).toHaveBeenCalledWith(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    restore();
    delete window.__pwaUpdateSW;
  });

  it("applyUpdate reloads when the pwa register hook is missing entirely", () => {
    delete window.__pwaUpdateSW;
    const { reloadSpy, restore } = stubServiceWorker({ waiting: false });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      result.current.applyUpdate();
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    restore();
  });
  // rel-14: з waiting-воркером reload більше не віддається на
  // `vite-plugin-pwa` (у першій сесії `isUpdate=false` і reload не наставав).
  it("waiting є: reload рівно один раз після controllerchange", async () => {
    const mockUpdateSW = vi.fn();
    window.__pwaUpdateSW = mockUpdateSW;
    const { reloadSpy, fireControllerChange, restore } = stubServiceWorker({
      waiting: true,
    });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });
    expect(mockUpdateSW).toHaveBeenCalledWith(true);
    expect(reloadSpy).not.toHaveBeenCalled();

    act(() => {
      fireControllerChange();
      fireControllerChange(); // повторна подія не дає другого reload
    });
    // `onNeedReload` з vite-plugin-pwa приходить слідом — теж не дублює.
    handleNeedReload();

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    // Слухач знято після спрацювання.
    act(() => {
      fireControllerChange();
    });
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    restore();
    delete window.__pwaUpdateSW;
  });

  it("controllerchange не прийшов за 3 с: показує статус-тост, а пізній controllerchange усе одно перезавантажує", async () => {
    window.__pwaUpdateSW = vi.fn();
    const { reloadSpy, fireControllerChange, restore } = stubServiceWorker({
      waiting: true,
    });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });

    act(() => {
      vi.advanceTimersByTime(2_999);
    });
    expect(mockToastInfo).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockToastInfo).toHaveBeenCalledOnce();
    expect(mockToastInfo).toHaveBeenCalledWith(
      "Застосовую оновлення…",
      null,
      expect.objectContaining({ label: "Перезавантажити" }),
    );
    expect(reloadSpy).not.toHaveBeenCalled();

    // Кнопка «Перезавантажити» з тоста — ручний reload.
    const action = mockToastInfo.mock.calls[0]?.[2] as { onClick: () => void };
    act(() => {
      action.onClick();
    });
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Пізня активація не дає другого reload.
    act(() => {
      fireControllerChange();
    });
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    restore();
    delete window.__pwaUpdateSW;
  });

  it("controllerchange раніше за 3 с: статус-тост не показується (таймер знято)", async () => {
    window.__pwaUpdateSW = vi.fn();
    const { reloadSpy, fireControllerChange, restore } = stubServiceWorker({
      waiting: true,
    });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });
    act(() => {
      fireControllerChange();
      vi.advanceTimersByTime(10_000);
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(mockToastInfo).not.toHaveBeenCalled();

    restore();
    delete window.__pwaUpdateSW;
  });

  it("своєчасний controllerchange: збережене, але змонтоване поле не відкладає reload", async () => {
    installTypedInputTracker(document);
    const input = document.createElement("input");
    document.body.append(input);
    input.value = "Олена";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    window.__pwaUpdateSW = vi.fn();
    const { reloadSpy, fireControllerChange, restore } = stubServiceWorker({
      waiting: true,
    });
    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });
    act(() => {
      vi.advanceTimersByTime(1_500);
      fireControllerChange();
      handleNeedReload();
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(mockToastInfo).not.toHaveBeenCalled();

    input.remove();
    restore();
    delete window.__pwaUpdateSW;
  });

  it("пізній controllerchange знімає статус-тост «Застосовую оновлення…»", async () => {
    mockToastInfo.mockReturnValueOnce(7);
    window.__pwaUpdateSW = vi.fn();
    const { fireControllerChange, restore } = stubServiceWorker({
      waiting: true,
    });
    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });
    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    const unregister = registerDirtyState();
    act(() => {
      fireControllerChange();
    });

    expect(mockToastDismiss).toHaveBeenCalledWith(7);

    unregister();
    restore();
    delete window.__pwaUpdateSW;
  });

  // data-45: оновлення прийняла ІНША вкладка — ця не перезавантажується мовчки.
  it("вкладка, що не ініціювала оновлення, показує тост замість reload", () => {
    const { reloadSpy, restore } = stubServiceWorker({ waiting: false });

    renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });

    act(() => {
      handleNeedReload(); // що робить onNeedReload у main.tsx
    });

    expect(reloadSpy).not.toHaveBeenCalled();
    expect(mockToastInfo).toHaveBeenCalledWith(
      expect.stringContaining("в іншій вкладці"),
      null,
      expect.objectContaining({ label: "Перезавантажити" }),
    );
    expect(PWA_RELOAD_DEFERRED_EVENT).toBe("pwa-reload-deferred");

    restore();
  });

  it("вкладка, що натиснула «Оновити», перезавантажується через onNeedReload без тоста", async () => {
    window.__pwaUpdateSW = vi.fn();
    const { reloadSpy, restore } = stubServiceWorker({ waiting: true });

    const { result } = renderHook(() => useSWUpdate(), {
      wrapper: makeWrapper(queryClient),
    });
    await act(async () => {
      result.current.applyUpdate();
      await flushMicrotasks();
    });

    act(() => {
      handleNeedReload();
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(mockToastInfo).not.toHaveBeenCalled();

    restore();
    delete window.__pwaUpdateSW;
  });

  // rel-14 / data-45: пізній controllerchange (старий воркер тримав
  // lame-duck) не має стирати форму, відкриту ПІСЛЯ кліку «Оновити».
  describe("пізня активація проти незбереженого вводу", () => {
    async function clickUpdateAndWaitStatusToast() {
      window.__pwaUpdateSW = vi.fn();
      const stub = stubServiceWorker({ waiting: true });
      const hook = renderHook(() => useSWUpdate(), {
        wrapper: makeWrapper(queryClient),
      });
      await act(async () => {
        hook.result.current.applyUpdate();
        await flushMicrotasks();
      });
      act(() => {
        vi.advanceTimersByTime(3_000);
      });
      expect(mockToastInfo).toHaveBeenCalledWith(
        "Застосовую оновлення…",
        null,
        expect.anything(),
      );
      mockToastInfo.mockClear();
      return stub;
    }

    it("пізній controllerchange при відкритій формі: reload не викликається, тост з ручним «Перезавантажити»", async () => {
      const { reloadSpy, fireControllerChange, restore } =
        await clickUpdateAndWaitStatusToast();

      const unregister = registerDirtyState(); // користувач відкрив аркуш
      act(() => {
        fireControllerChange();
        // `onNeedReload` з vite-plugin-pwa приходить слідом у тому ж тіку.
        handleNeedReload();
      });

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(mockToastInfo).toHaveBeenCalledOnce();
      expect(mockToastInfo).toHaveBeenCalledWith(
        expect.stringContaining("Оновлення готове"),
        null,
        expect.objectContaining({ label: "Перезавантажити" }),
      );

      // Користувач сам вирішує: «Перезавантажити» з тоста працює.
      const action = mockToastInfo.mock.calls[0]?.[2] as {
        onClick: () => void;
      };
      unregister();
      act(() => {
        action.onClick();
      });
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      restore();
      delete window.__pwaUpdateSW;
    });

    it("пізній controllerchange без брудного стану: reload рівно один раз", async () => {
      const { reloadSpy, fireControllerChange, restore } =
        await clickUpdateAndWaitStatusToast();

      act(() => {
        fireControllerChange();
        handleNeedReload();
      });

      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(mockToastInfo).not.toHaveBeenCalled();

      restore();
      delete window.__pwaUpdateSW;
    });

    it("пізній controllerchange під час стріму HubChat: reload відкладено", async () => {
      const { reloadSpy, fireControllerChange, restore } =
        await clickUpdateAndWaitStatusToast();

      mockIsHubStreaming.mockReturnValue(true);
      act(() => {
        fireControllerChange();
      });

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(mockToastInfo).toHaveBeenCalledOnce();

      restore();
      delete window.__pwaUpdateSW;
    });

    it("пізній controllerchange при мутації в польоті (QueryClient хука): reload відкладено", async () => {
      const { reloadSpy, fireControllerChange, restore } =
        await clickUpdateAndWaitStatusToast();

      vi.spyOn(queryClient, "getMutationCache").mockReturnValue(
        makeMutationCache(1) as ReturnType<QueryClient["getMutationCache"]>,
      );
      act(() => {
        fireControllerChange();
      });

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(mockToastInfo).toHaveBeenCalledOnce();

      restore();
      delete window.__pwaUpdateSW;
    });

    it("мутація в польоті блокує reload з onNeedReload", async () => {
      window.__pwaUpdateSW = vi.fn();
      const { reloadSpy, restore } = stubServiceWorker({ waiting: true });
      const { result } = renderHook(() => useSWUpdate(), {
        wrapper: makeWrapper(queryClient),
      });
      await act(async () => {
        result.current.applyUpdate();
        await flushMicrotasks();
      });

      act(() => {
        handleNeedReload(window, () => true);
      });

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(mockToastInfo).toHaveBeenCalledWith(
        expect.stringContaining("Оновлення готове"),
        null,
        expect.anything(),
      );

      restore();
      delete window.__pwaUpdateSW;
    });
  });
});

// data-45: chunk-recovery (stale-чанк у вкладці, що не оновилась) не має тихо
// перезавантажувати вкладку з відкритою формою; замість цього useSWUpdate
// показує тост з ручним «Перезавантажити». Справжній `chunkReload`.
describe("useSWUpdate — chunk-recovery проти незбереженого вводу", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    mockIsHubStreaming.mockReturnValue(false);
    mockToastInfo.mockReset();
    markOnboardingDone.mockReturnValue(true);
    resetSwReloadForTests();
    resetDirtyStateForTests();
    sessionStorage.clear();
    queryClient = new QueryClient();
    delete window.__pwaUpdateReady;
  });

  afterEach(() => {
    queryClient.clear();
    resetDirtyStateForTests();
  });

  it("форма відкрита: reload немає, тост stale-chunk з ручною кнопкою; без форми reload є", async () => {
    const { reloadSpy, restore } = stubServiceWorker({ waiting: false });
    renderHook(() => useSWUpdate(), { wrapper: makeWrapper(queryClient) });

    const release = registerDirtyState();
    await act(async () => {
      expect(reloadOnceForChunkError(1_000)).toBe(false);
      await Promise.resolve();
    });

    expect(reloadSpy).not.toHaveBeenCalled();
    expect(mockToastInfo).toHaveBeenCalledOnce();
    expect(mockToastInfo).toHaveBeenCalledWith(
      expect.stringContaining("Частину застосунку не вдалося завантажити"),
      null,
      expect.objectContaining({ label: "Перезавантажити" }),
    );

    const action = mockToastInfo.mock.calls[0]?.[2] as { onClick: () => void };
    release();
    act(() => {
      action.onClick();
    });
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    restore();
  });
});
