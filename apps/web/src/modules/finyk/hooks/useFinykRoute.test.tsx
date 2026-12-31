// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  renderHook,
  act,
  waitFor,
} from "@testing-library/react";
import {
  BrowserRouter,
  MemoryRouter,
  Routes,
  Route,
  useLocation,
  useNavigationType,
} from "react-router-dom";
import { useHistoryDismiss } from "@shared/hooks/useHistoryDismiss";
import { useFinykRoute, useFinykQueryParam } from "./useFinykRoute";

function RouteProbe() {
  const [page, navigate] = useFinykRoute();
  const cat = useFinykQueryParam("cat");
  const location = useLocation();
  const navType = useNavigationType();
  return (
    <div>
      <span data-testid="page">{page}</span>
      <span data-testid="path">{location.pathname}</span>
      <span data-testid="search">{location.search}</span>
      <span data-testid="cat">{cat ?? "none"}</span>
      <span data-testid="nav-type">{navType}</span>
      <button onClick={() => navigate("transactions", { replace: true })}>
        clear-tx
      </button>
      <button onClick={() => navigate("budgets")}>go-budgets</button>
      <button onClick={() => navigate("unknown-page")}>go-unknown</button>
      <button onClick={() => navigate("budgets")}>go-budgets-again</button>
      <button onClick={() => navigate("assets?section=subscriptions")}>
        go-subs
      </button>
    </div>
  );
}

function renderAt(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/finyk/*" element={<RouteProbe />} />
        <Route path="*" element={<RouteProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("useFinykRoute", () => {
  it("defaults to overview at the finyk root", () => {
    renderAt("/finyk");
    expect(screen.getByTestId("page")).toHaveTextContent("overview");
  });

  it("reads the page from a path segment", () => {
    renderAt("/finyk/budgets");
    expect(screen.getByTestId("page")).toHaveTextContent("budgets");
  });

  it("falls back to overview for an unknown segment", () => {
    renderAt("/finyk/nonsense");
    expect(screen.getByTestId("page")).toHaveTextContent("overview");
  });

  it("navigates to a typed page", () => {
    renderAt("/finyk");
    fireEvent.click(screen.getByText("go-budgets"));
    expect(screen.getByTestId("page")).toHaveTextContent("budgets");
    expect(screen.getByTestId("path")).toHaveTextContent("/finyk/budgets");
  });

  it("navigates to a page section via a canonical query string", () => {
    renderAt("/finyk");
    fireEvent.click(screen.getByText("go-subs"));
    expect(screen.getByTestId("path")).toHaveTextContent("/finyk/assets");
    expect(screen.getByTestId("search")).toHaveTextContent(
      "?section=subscriptions",
    );
  });

  it("coerces an unknown navigation target back to overview", () => {
    renderAt("/finyk/budgets");
    fireEvent.click(screen.getByText("go-unknown"));
    expect(screen.getByTestId("page")).toHaveTextContent("overview");
    expect(screen.getByTestId("path")).toHaveTextContent("/finyk");
  });

  it("replace: прибирає одноразовий параметр без нового запису історії (Ф-2 а)", () => {
    renderAt("/finyk/transactions?tx=abc");
    fireEvent.click(screen.getByText("clear-tx"));
    expect(screen.getByTestId("path")).toHaveTextContent("/finyk/transactions");
    expect(screen.getByTestId("search")).toBeEmptyDOMElement();
    expect(screen.getByTestId("nav-type")).toHaveTextContent("REPLACE");
  });

  it("treats a non-finyk pathname as overview", () => {
    renderAt("/something-else");
    expect(screen.getByTestId("page")).toHaveTextContent("overview");
  });
});

describe("useFinykQueryParam", () => {
  it("reads a query param from the current URL", () => {
    renderAt("/finyk/budgets?cat=smoking");
    expect(screen.getByTestId("cat")).toHaveTextContent("smoking");
  });

  it("returns null when the param is absent", () => {
    renderAt("/finyk/budgets");
    expect(screen.getByTestId("cat")).toHaveTextContent("none");
  });
});

it.each([false, true])(
  "вибір вкладки після закриття форми не залишає запис діалогу (Back у процесі: %s)",
  async (inFlight) => {
    const initial = window.location.href;
    const state = window.history.state;
    window.history.replaceState({ idx: 0 }, "", "/finyk/assets");
    const { result, rerender, unmount } = renderHook(
      (open: boolean) => {
        useHistoryDismiss(open, () => {});
        return useFinykRoute();
      },
      { wrapper: BrowserRouter, initialProps: true },
    );
    try {
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      rerender(false);
      if (inFlight) await waitFor(() => expect(back).toHaveBeenCalledOnce());
      act(() => result.current[1]("transactions"));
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
        expect(beforePop).toBe("/finyk/assets");
      }
      await waitFor(() =>
        expect(window.location.pathname).toBe("/finyk/transactions"),
      );
      window.history.back();
      await waitFor(() =>
        expect(window.location.pathname).toBe("/finyk/assets"),
      );
      expect(window.history.state.sergeantDialog).toBeUndefined();
    } finally {
      unmount();
      vi.restoreAllMocks();
      window.history.replaceState(state, "", initial);
    }
  },
);
