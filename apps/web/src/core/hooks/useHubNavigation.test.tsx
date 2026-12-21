// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useHistoryDismiss } from "@shared/hooks/useHistoryDismiss";
import { act, renderHook } from "@testing-library/react";
import {
  MemoryRouter,
  Routes,
  Route,
  useLocation,
  Outlet,
} from "react-router-dom";
import { markHubRouteWarm } from "../app/hubRouteWarm";
import { useHubNavigation, type HubNavigation } from "./useHubNavigation";

// `goToModuleSettings` calls into the analytics + recent-modules side
// effects. They are not the focus of this suite, so stub them to keep
// the assertions on the URL contract.
vi.mock("../observability/posthog", () => ({
  capturePostHogEvent: vi.fn(),
}));
vi.mock("../lib/recentModules", () => ({
  recordModuleOpen: vi.fn(),
}));
// Тримає навігацію «в польоті»: справжній data router комітить хаб
// асинхронно, а MemoryRouter синхронно, тож без цього тест не бачить
// піднятого `hubPending`.
const navHold = { on: false };
const navCalls: unknown[][] = [];
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => {
      const real = actual.useNavigate();
      return (...args: Parameters<typeof real>) => {
        navCalls.push(args);
        if (navHold.on) return undefined;
        return real(...args);
      };
    },
  };
});
const trackEventMock = vi.fn();
vi.mock("../observability/analytics", () => ({
  trackEvent: (...args: unknown[]) => trackEventMock(...args),
  ANALYTICS_EVENTS: { MODULE_OPENED: "module_opened" },
}));

function makeWrapper(initialEntries: string[]) {
  const locationRef = {
    current: null as ReturnType<typeof useLocation> | null,
  };

  function LocationCapture() {
    locationRef.current = useLocation();
    return <Outlet />;
  }

  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route element={<LocationCapture />}>
            <Route path="*" element={<>{children}</>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }

  return { Wrapper, locationRef };
}

describe("useHubNavigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navHold.on = false;
  });

  // Repro for the bug the user flagged on 2026-05-08: tapping the gear
  // icon in `FizrukHeader` invoked `goToModuleSettings("fizruk")` and
  // navigated to `/#settings-fizruk`. The hash is correct, but
  // `useHubUIState` reads the active Hub tab from `?tab=...`, so without
  // the query param the Hub fell back to the Dashboard view — the user
  // landed on hub home with a hash that scrolled to nothing. The fix
  // routes through `/?tab=settings#settings-<id>` so the Settings tab
  // mounts AND the section anchor scrolls into view.
  it("goToModuleSettings('fizruk') navigates to /?tab=settings#settings-fizruk", () => {
    const { Wrapper, locationRef } = makeWrapper(["/?module=fizruk"]);
    const { result } = renderHook<HubNavigation, void>(
      () => useHubNavigation(),
      {
        wrapper: Wrapper,
      },
    );

    act(() => {
      result.current.goToModuleSettings("fizruk");
    });

    expect(locationRef.current?.pathname).toBe("/");
    expect(locationRef.current?.search).toBe("?tab=settings");
    expect(locationRef.current?.hash).toBe("#settings-fizruk");
  });

  it("goToModuleSettings clears the active module before navigating", () => {
    const { Wrapper } = makeWrapper(["/?module=fizruk"]);
    const { result } = renderHook<HubNavigation, void>(
      () => useHubNavigation(),
      {
        wrapper: Wrapper,
      },
    );

    expect(result.current.activeModule).toBe("fizruk");

    act(() => {
      result.current.goToModuleSettings("fizruk");
    });

    expect(result.current.activeModule).toBeNull();
  });

  // Репорт власника 2026-12-15: «додому» з модуля секунду мовчало, потім
  // знову показувало модуль, і лише тоді хаб. Стан більше не ставиться
  // вручну всередині власного view transition: `activeModule` має
  // злітати разом із маршрутом, з URL.
  it("goToHub веде на / і знімає активний модуль разом із маршрутом", () => {
    const { Wrapper, locationRef } = makeWrapper(["/routine"]);
    const { result } = renderHook<HubNavigation, void>(
      () => useHubNavigation(),
      { wrapper: Wrapper },
    );
    expect(result.current.activeModule).toBe("routine");

    act(() => result.current.goToHub());

    expect(locationRef.current?.pathname).toBe("/");
    expect(result.current.activeModule).toBeNull();
    expect(result.current.moduleAnimClass).toBe("hub-enter");
  });

  it("hubPending знімається, щойно маршрут хаба закомічено", () => {
    const { Wrapper } = makeWrapper(["/finyk"]);
    const { result } = renderHook<HubNavigation, void>(
      () => useHubNavigation(),
      { wrapper: Wrapper },
    );
    expect(result.current.hubPending).toBe(false);
    // MemoryRouter комітить навігацію синхронно, тож у тому ж `act`
    // прапорець встигає і піднятись, і впасти.
    act(() => result.current.goToHub());
    expect(result.current.hubPending).toBe(false);
  });

  it.each([false, true])(
    "перехід на хаб після діалогу, Back уже почався %s",
    (started) => {
      const { Wrapper } = makeWrapper(["/routine"]);
      const { result } = renderHook(() => useHubNavigation(), {
        wrapper: Wrapper,
      });
      const previous = history.state;
      const back = vi.spyOn(history, "back").mockImplementation(() => {});
      vi.useFakeTimers();
      try {
        history.replaceState({ idx: 3 }, "");
        const dialog = renderHook(
          ({ open }) => useHistoryDismiss(open, () => {}),
          { initialProps: { open: true } },
        );
        dialog.rerender({ open: false });
        if (started)
          act(() => {
            vi.advanceTimersByTime(500);
          });
        navCalls.length = 0;
        act(() => result.current.goToHub());
        if (started) {
          expect(navCalls).toHaveLength(0);
          act(() => {
            window.dispatchEvent(new PopStateEvent("popstate"));
          });
        }
        act(() => {
          vi.advanceTimersByTime(1500);
        });
        expect(back).toHaveBeenCalledTimes(started ? 1 : 0);
        expect(navCalls).toContainEqual([
          "/",
          { replace: !started, flushSync: false },
        ]);
        expect(history.state.idx).toBe(4);
      } finally {
        history.replaceState(previous, "");
        back.mockRestore();
        vi.useRealTimers();
      }
    },
  );
  it("goToHub комітить хаб синхронно лише на теплому маршруті хаба", () => {
    const { Wrapper } = makeWrapper(["/finyk"]);
    const { result } = renderHook<HubNavigation, void>(
      () => useHubNavigation(),
      { wrapper: Wrapper },
    );
    navCalls.length = 0;
    act(() => result.current.goToHub());
    expect(navCalls).toContainEqual([
      "/",
      { replace: false, flushSync: false },
    ]);
    markHubRouteWarm();
    navCalls.length = 0;
    act(() => result.current.goToHub());
    expect(navCalls).toContainEqual(["/", { replace: false, flushSync: true }]);
  });

  it("hubPending піднімається, поки хаб не закомічено, і падає за стелею 8 с", () => {
    vi.useFakeTimers();
    try {
      navHold.on = true;
      const { Wrapper, locationRef } = makeWrapper(["/finyk"]);
      const { result } = renderHook<HubNavigation, void>(
        () => useHubNavigation(),
        { wrapper: Wrapper },
      );
      act(() => result.current.goToHub());
      expect(result.current.hubPending).toBe(true);
      expect(locationRef.current?.pathname).toBe("/finyk");

      act(() => {
        vi.advanceTimersByTime(7999);
      });
      expect(result.current.hubPending).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.hubPending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("openModule виставляє модуль із маршруту", () => {
    const { Wrapper, locationRef } = makeWrapper(["/"]);
    const { result } = renderHook<HubNavigation, void>(
      () => useHubNavigation(),
      { wrapper: Wrapper },
    );

    act(() => result.current.openModule("fizruk", { hash: "log" }));

    expect(locationRef.current?.pathname).toBe("/fizruk/log");
    expect(result.current.activeModule).toBe("fizruk");
    expect(result.current.moduleAnimClass).toBe("module-enter");
  });

  describe("openModule — MODULE_OPENED (базова лінія перед віссю дії хабу)", () => {
    beforeEach(() => trackEventMock.mockClear());

    it("стріляє одну подію з модулем і названим джерелом", () => {
      const { Wrapper } = makeWrapper(["/"]);
      const { result } = renderHook<HubNavigation, void>(
        () => useHubNavigation(),
        { wrapper: Wrapper },
      );
      act(() => result.current.openModule("finyk", { source: "search" }));
      expect(trackEventMock).toHaveBeenCalledTimes(1);
      expect(trackEventMock).toHaveBeenCalledWith("module_opened", {
        module: "finyk",
        source: "search",
      });
    });

    it("без джерела — `other`, а не відсутнє поле і не `unknown`", () => {
      // Дашборд у PostHog групує по `source`; порожнє поле випадало б з
      // усіх груп і робило б суму меншою за факт.
      const { Wrapper } = makeWrapper(["/"]);
      const { result } = renderHook<HubNavigation, void>(
        () => useHubNavigation(),
        { wrapper: Wrapper },
      );
      act(() => result.current.openModule("routine"));
      expect(trackEventMock).toHaveBeenCalledWith("module_opened", {
        module: "routine",
        source: "other",
      });
    });

    it("невалідний модуль — жодної події", () => {
      const { Wrapper } = makeWrapper(["/"]);
      const { result } = renderHook<HubNavigation, void>(
        () => useHubNavigation(),
        { wrapper: Wrapper },
      );
      act(() => result.current.openModule("nope"));
      expect(trackEventMock).not.toHaveBeenCalled();
    });
  });
});
