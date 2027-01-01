/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  BrowserRouter,
  MemoryRouter,
  Routes,
  Route,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useHistoryDismiss } from "@shared/hooks/useHistoryDismiss";
import { deviceDayKey } from "@sergeant/shared";
import { useFizrukRoute } from "./useFizrukRoute";

function wrapper(initialPath: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/fizruk/*" element={<>{children}</>} />
          <Route path="*" element={<>{children}</>} />
        </Routes>
      </MemoryRouter>
    );
  };
}

describe("useFizrukRoute", () => {
  beforeEach(() => {
    window.location.hash = "";
    // Defect #1 (source-aware exercise-page back navigation) persists a
    // "where did the user come from" pointer in `sessionStorage` — clear it
    // between tests so one test's navigation history can't leak into the
    // next.
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves dashboard for the bare /fizruk path", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk"),
    });
    expect(result.current.page).toBe("dashboard");
    expect(result.current.segments).toEqual([]);
  });

  it("після зміни дня показує історію дати сповіщення, не сьогоднішній план", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk?date=2020-12-31&template=old"),
    });
    expect(result.current.page).toBe("history");
    expect(result.current.evidenceDate).toBe("2020-12-31");
    expect(result.current.reminderTemplateId).toBeNull();
  });
  it("не відкриває історію з майбутньою датою", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk?date=2999-01-01&template=future"),
    });
    expect(result.current.page).toBe("dashboard");
    expect(result.current.reminderTemplateId).toBeNull();
  });
  it("одноразово прибирає дані нагадування, зберігає решту адреси", () => {
    const { result } = renderHook(
      () => ({ route: useFizrukRoute(), location: useLocation() }),
      {
        wrapper: wrapper(
          "/fizruk?date=" + deviceDayKey() + "&template=l1&rest=1",
        ),
      },
    );
    expect(result.current.route.reminderTemplateId).toBe("l1");
    act(() => result.current.route.clearWorkoutReminder?.());
    expect(result.current.location.search).toBe("?rest=1");
    expect(result.current.route.reminderTemplateId).toBeNull();
  });
  it("resolves a named page", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk/workouts"),
    });
    expect(result.current.page).toBe("workouts");
  });

  it("parses an exercise tail segment", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk/exercise/abc-123"),
    });
    expect(result.current.page).toBe("exercise");
    expect(result.current.segments).toEqual(["abc-123"]);
  });

  it("parses an active workout tail segment", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk/workout/w-123"),
    });
    expect(result.current.page).toBe("workout");
    expect(result.current.segments).toEqual(["w-123"]);
  });

  it("falls back to the default page outside /fizruk", () => {
    const { result } = renderHook(() => useFizrukRoute("progress"), {
      wrapper: wrapper("/elsewhere"),
    });
    expect(result.current.page).toBe("progress");
  });

  it("falls back to dashboard for an unknown sub-path", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk/bogus"),
    });
    expect(result.current.page).toBe("dashboard");
  });

  it("navigate() pushes the target path", () => {
    const seen: string[] = [];
    function Probe() {
      const loc = useLocation();
      seen.push(loc.pathname);
      return useFizrukRoute();
    }
    const { result } = renderHook(() => Probe(), {
      wrapper: wrapper("/fizruk"),
    });
    act(() => {
      result.current.navigate("workouts");
    });
    expect(seen.at(-1)).toBe("/fizruk/workouts");
  });

  it("returning from a directory does not reopen it on the next history back", async () => {
    const { result } = renderHook(
      () => ({
        route: useFizrukRoute(),
        back: useNavigate(),
        path: useLocation().pathname,
      }),
      { wrapper: wrapper("/fizruk") },
    );
    act(() => result.current.route.navigate("workouts"));
    act(() => result.current.route.navigate("catalog"));
    act(() => result.current.route.navigate("workouts", { back: true }));
    expect(result.current.path).toBe("/fizruk/workouts");
    await act(async () => {
      await result.current.back(-1);
    });
    expect(result.current.path).toBe("/fizruk");
  });

  it("replace між сусідніми вправами сесії: системне «Назад» веде до списку, а не до попередньої вправи", async () => {
    const { result } = renderHook(
      () => ({
        route: useFizrukRoute(),
        back: useNavigate(),
        path: useLocation().pathname,
      }),
      { wrapper: wrapper("/fizruk/workout/w1") },
    );
    act(() => result.current.route.navigate("workout/w1/a"));
    act(() => result.current.route.navigate("workout/w1/b", { replace: true }));
    act(() => result.current.route.navigate("workout/w1/c", { replace: true }));
    expect(result.current.path).toBe("/fizruk/workout/w1/c");
    await act(async () => {
      await result.current.back(-1);
    });
    expect(result.current.path).toBe("/fizruk/workout/w1");
  });

  it("«Список» з вправи (back) повертається назад, коли попередній запис - список", async () => {
    const { result } = renderHook(
      () => ({
        route: useFizrukRoute(),
        back: useNavigate(),
        path: useLocation().pathname,
      }),
      { wrapper: wrapper("/fizruk/workout/w1") },
    );
    act(() => result.current.route.navigate("workout/w1/a"));
    act(() => result.current.route.navigate("workout/w1/b", { replace: true }));
    act(() => result.current.route.navigate("workout/w1", { back: true }));
    expect(result.current.path).toBe("/fizruk/workout/w1");
    // Один крок назад виходить зі списку (а не відкриває вправу знову).
    await act(async () => {
      await result.current.back(-1);
    });
    expect(result.current.path).not.toContain("/w1/");
  });

  it("returns from a cold directory link without adding another history entry", async () => {
    const { result } = renderHook(
      () => ({
        route: useFizrukRoute(),
        back: useNavigate(),
        path: useLocation().pathname,
      }),
      { wrapper: wrapper("/fizruk/catalog") },
    );
    act(() => result.current.route.navigate("workouts", { back: true }));
    expect(result.current.path).toBe("/fizruk/workouts");
    await act(async () => {
      await result.current.back(-1);
    });
    expect(result.current.path).toBe("/fizruk/workouts");
  });

  it("navigate() reaches the dedicated history route", () => {
    const seen: string[] = [];
    function Probe() {
      const loc = useLocation();
      seen.push(loc.pathname);
      return useFizrukRoute();
    }
    const { result } = renderHook(() => Probe(), {
      wrapper: wrapper("/fizruk/workouts"),
    });
    act(() => {
      result.current.navigate("history");
    });
    expect(seen.at(-1)).toBe("/fizruk/history");
    expect(result.current.page).toBe("history");
  });

  it("navigate() accepts a page/segment string", () => {
    const seen: string[] = [];
    function Probe() {
      const loc = useLocation();
      seen.push(loc.pathname);
      return useFizrukRoute();
    }
    const { result } = renderHook(() => Probe(), {
      wrapper: wrapper("/fizruk"),
    });
    act(() => {
      result.current.navigate("exercise/xyz");
    });
    expect(seen.at(-1)).toBe("/fizruk/exercise/xyz");
  });

  it("navigate() to the current page is a no-op", () => {
    const { result } = renderHook(() => useFizrukRoute(), {
      wrapper: wrapper("/fizruk/workouts"),
    });
    act(() => {
      result.current.navigate("workouts");
    });
    expect(result.current.page).toBe("workouts");
  });

  it("redirects a legacy hash URL to the path equivalent", () => {
    const seen: string[] = [];
    window.location.hash = "#workouts";
    function Probe() {
      const loc = useLocation();
      seen.push(loc.pathname);
      return useFizrukRoute();
    }
    renderHook(() => Probe(), { wrapper: wrapper("/fizruk") });
    expect(seen.at(-1)).toBe("/fizruk/workouts");
  });

  describe("defect #1 — source-aware exercise-page back navigation", () => {
    it("navigate('workouts') from the exercise page returns to Progress when that was the source", () => {
      const seen: string[] = [];
      function Probe() {
        const loc = useLocation();
        seen.push(loc.pathname);
        return useFizrukRoute();
      }
      const { result } = renderHook(() => Probe(), {
        wrapper: wrapper("/fizruk/progress"),
      });
      act(() => {
        result.current.navigate("exercise/bench_press_barbell");
      });
      expect(seen.at(-1)).toBe("/fizruk/exercise/bench_press_barbell");

      // The header's contextual back arrow returns to Progress, not to the
      // hardcoded workouts page.
      act(() => {
        result.current.navigate("workouts", { back: true });
      });
      expect(seen.at(-1)).toBe("/fizruk/progress");
    });

    it("navigate('workouts') from the exercise page returns to an active workout session when that was the source", () => {
      const seen: string[] = [];
      function Probe() {
        const loc = useLocation();
        seen.push(loc.pathname);
        return useFizrukRoute();
      }
      const { result } = renderHook(() => Probe(), {
        wrapper: wrapper("/fizruk/workout/w-42"),
      });
      act(() => {
        result.current.navigate("exercise/bench_press_barbell");
      });
      expect(seen.at(-1)).toBe("/fizruk/exercise/bench_press_barbell");

      act(() => {
        result.current.navigate("workouts", { back: true });
      });
      expect(seen.at(-1)).toBe("/fizruk/workout/w-42");
    });

    it("navigate('workouts') from the exercise page falls back to the journal for a fresh deep-link (no recorded source)", () => {
      const seen: string[] = [];
      function Probe() {
        const loc = useLocation();
        seen.push(loc.pathname);
        return useFizrukRoute();
      }
      const { result } = renderHook(() => Probe(), {
        wrapper: wrapper("/fizruk/exercise/bench_press_barbell"),
      });
      act(() => {
        result.current.navigate("workouts", { back: true });
      });
      expect(seen.at(-1)).toBe("/fizruk/workouts");
    });

    it.each([
      ["workouts", "/fizruk/workouts"],
      ["history", "/fizruk/history"],
    ])(
      "navigate('%s') без back веде саме туди, хоч прийшли з Прогресу",
      (target, expected) => {
        const seen: string[] = [];
        function Probe() {
          const loc = useLocation();
          seen.push(loc.pathname);
          return useFizrukRoute();
        }
        const { result } = renderHook(() => Probe(), {
          wrapper: wrapper("/fizruk/progress"),
        });
        act(() => {
          result.current.navigate("exercise/bench_press_barbell");
        });
        act(() => {
          result.current.navigate(target);
        });
        expect(seen.at(-1)).toBe(expected);
      },
    );

    it("navigate('exercise/<id>') while already on the exercise page is unaffected (segment present)", () => {
      const seen: string[] = [];
      function Probe() {
        const loc = useLocation();
        seen.push(loc.pathname);
        return useFizrukRoute();
      }
      const { result } = renderHook(() => Probe(), {
        wrapper: wrapper("/fizruk/exercise/bench_press_barbell"),
      });
      act(() => {
        result.current.navigate("exercise/deadlift_barbell");
      });
      expect(seen.at(-1)).toBe("/fizruk/exercise/deadlift_barbell");
    });
  });
});

it.each(["history", "body"])("opens the evidence day on %s", (page) => {
  const { result } = renderHook(() => useFizrukRoute(), {
    wrapper: wrapper("/fizruk/" + page + "?date=2026-12-20"),
  });
  expect(result.current.evidenceDate).toBe("2026-12-20");
});

it.each([false, true])(
  "повертається до списку одразу після заміни вправи (відкат уже почався: %s)",
  async (inFlight) => {
    const initial = window.location.href;
    const state = window.history.state;
    window.history.replaceState({ idx: 0 }, "", "/fizruk/workout/w1");
    const { result, rerender, unmount } = renderHook(
      (open: boolean) => {
        useHistoryDismiss(open, () => {});
        return useFizrukRoute();
      },
      { wrapper: BrowserRouter, initialProps: false },
    );
    try {
      act(() => result.current.navigate("workout/w1/a"));
      expect(window.location.pathname).toBe("/fizruk/workout/w1/a");
      rerender(true);
      expect(window.history.state.sergeantDialog).toBeDefined();
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      rerender(false);
      if (inFlight) await waitFor(() => expect(back).toHaveBeenCalledOnce());
      act(() => result.current.navigate("workout/w1", { back: true }));
      if (inFlight) {
        back.mockRestore();
        window.history.back();
      }
      await waitFor(() =>
        expect(window.location.pathname).toBe("/fizruk/workout/w1"),
      );
    } finally {
      unmount();
      vi.restoreAllMocks();
      window.history.replaceState(state, "", initial);
    }
  },
);

it.each([false, true])(
  "вибір вкладки після закриття форми не залишає запис діалогу (Back у процесі: %s)",
  async (inFlight) => {
    const initial = window.location.href;
    const state = window.history.state;
    window.history.replaceState({ idx: 0 }, "", "/fizruk/body");
    const { result, rerender, unmount } = renderHook(
      (open: boolean) => {
        useHistoryDismiss(open, () => {});
        return useFizrukRoute();
      },
      { wrapper: BrowserRouter, initialProps: true },
    );
    try {
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      rerender(false);
      if (inFlight) await waitFor(() => expect(back).toHaveBeenCalledOnce());
      act(() => result.current.navigate("progress"));
      back.mockRestore();
      if (inFlight) {
        const beforePop = window.location.pathname;
        const popped = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true }),
        );
        window.history.back();
        await act(async () => {
          await popped;
        });
        expect(beforePop).toBe("/fizruk/body");
      }
      await waitFor(() =>
        expect(window.location.pathname).toBe("/fizruk/progress"),
      );
      expect(window.history.state.usr.fizrukFrom).toBe("/fizruk/body");
      window.history.back();
      await waitFor(() =>
        expect(window.location.pathname).toBe("/fizruk/body"),
      );
      expect(window.history.state.sergeantDialog).toBeUndefined();
    } finally {
      unmount();
      vi.restoreAllMocks();
      window.history.replaceState(state, "", initial);
    }
  },
);
