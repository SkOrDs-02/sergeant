// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import {
  canonicalFinykPath,
  finykTabTitle,
  useFinykUrlHygiene,
} from "./useFinykUrlHygiene";

describe("canonicalFinykPath", () => {
  it.each([
    ["/finyk", null],
    ["/finyk/", null],
    ["/finyk/assets", null],
    ["/finyk/transactions", null],
    ["/finyk/abc", "/finyk"],
    ["/finyk/settings", "/finyk"],
    ["/finyk/ASSETS", "/finyk/assets"],
    ["/finyk/cards", "/finyk/assets"],
    ["/finyk/payments", "/finyk/budgets"],
    ["/finyk/Payments", "/finyk/budgets"],
    ["/finyk/overview", "/finyk"],
    ["/fizruk/abc", null],
  ])("%s → %s", (input, expected) => {
    expect(canonicalFinykPath(input)).toBe(expected);
  });
});

describe("useFinykUrlHygiene", () => {
  function setup(url: string, page = "overview") {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
    );
    return renderHook(
      () => {
        useFinykUrlHygiene(page);
        return useLocation();
      },
      { wrapper },
    );
  }

  it("невідомий сегмент → /finyk", async () => {
    const { result } = setup("/finyk/abc");
    await waitFor(() => expect(result.current.pathname).toBe("/finyk"));
  });

  it("аліас нормалізується зі збереженням параметрів і хешу", async () => {
    const { result } = setup("/finyk/CARDS?section=x#h");
    await waitFor(() => expect(result.current.pathname).toBe("/finyk/assets"));
    expect(result.current.search).toBe("?section=x");
    expect(result.current.hash).toBe("#h");
  });

  it("title відображає вкладку", async () => {
    setup("/finyk/transactions", "transactions");
    await waitFor(() =>
      expect(document.title).toBe(finykTabTitle("transactions")),
    );
    expect(document.title).toBe("Sergeant · Фінік · Операції");
  });
});
