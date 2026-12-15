/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { fizrukRoutePath, type FizrukPage } from "../lib/fizrukRouter";
import { useFizrukRoute } from "./useFizrukRoute";

function wrapper(initialPath: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/fizruk/*" element={<>{children}</>} />
        </Routes>
      </MemoryRouter>
    );
  };
}

function routeAt(path: string) {
  return renderHook(() => useFizrukRoute(), { wrapper: wrapper(path) }).result
    .current;
}

const ALL_PAGES: readonly FizrukPage[] = [
  "dashboard",
  "atlas",
  "workouts",
  "catalog",
  "templates",
  "workout",
  "history",
  "progress",
  "measurements",
  "programs",
  "body",
  "exercise",
];

const GARBAGE_IDS = [
  "a/b",
  "50%",
  "a?b=1",
  "a#b",
  "з пробілом",
  "'\"<script>",
  "%",
] as const;

describe("маршрути Фізрука зі сміттєвими сегментами", () => {
  beforeEach(() => {
    window.location.hash = "";
    sessionStorage.clear();
  });

  it.each(ALL_PAGES)(
    "%s із трьома зайвими сегментами лишається на своїй сторінці",
    (page) => {
      const path = page === "dashboard" ? "/fizruk" : `/fizruk/${page}/x/y/z`;
      const route = routeAt(path);
      expect(route.page).toBe(page);
      const expected =
        page === "workout"
          ? ["x", "y"]
          : page === "exercise" || page === "atlas"
            ? ["x"]
            : [];
      expect(route.segments).toEqual(expected);
    },
  );

  it.each(GARBAGE_IDS)("id %j доїжджає до сторінки вправи без змін", (id) => {
    const route = routeAt(fizrukRoutePath("exercise", id));
    expect(route).toMatchObject({ page: "exercise", segments: [id] });
  });

  it.each(GARBAGE_IDS)("id %j і itemId доїжджають до сесії без змін", (id) => {
    const route = routeAt(fizrukRoutePath("workout", id, id));
    expect(route).toMatchObject({ page: "workout", segments: [id, id] });
  });

  it("зіпсоване кодування в ручному deep-link не кидає і лишається як є", () => {
    const route = routeAt("/fizruk/exercise/%E0%A4%A");
    expect(route).toMatchObject({ page: "exercise", segments: ["%E0%A4%A"] });
  });

  it("невідома сторінка з хвостом падає на Огляд", () => {
    expect(routeAt("/fizruk/nope/a/b").page).toBe("dashboard");
  });
});
