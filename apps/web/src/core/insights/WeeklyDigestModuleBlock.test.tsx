/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "@finyk/lib/sqliteReader";
import { ModuleBlock } from "./WeeklyDigestModuleBlock";

afterEach(() => {
  cleanup();
  clearFinykSqliteCache();
  localStorage.clear();
});

describe("WeeklyDigestModuleBlock", () => {
  it("текстовий рядок зберігає факт, coverage та всі рекомендації при розкритті", () => {
    const { container } = render(
      <ModuleBlock
        moduleKey="nutrition"
        badge="· записано 2/7"
        data={{
          summary: "Два дні записів",
          comment: "Середнє лише за записані дні: 1900 ккал.",
          recommendations: ["Запиши вечерю", "Перевір ціль білка"],
        }}
      />,
    );
    const toggle = screen.getByRole("button", { name: /Їжа/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const body = document.getElementById(
      toggle.getAttribute("aria-controls")!,
    )!;
    expect(within(body).queryByRole("paragraph")).toBeNull();
    // Єдиний гліф рядка - шеврон стану, інших іконок немає.
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(toggle.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Два дні записів")).toBeInTheDocument();
    expect(screen.getByText("· записано 2/7")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(body).getByRole("paragraph")).toHaveTextContent(
      "Середнє лише за записані дні: 1900 ккал.",
    );
    expect(
      screen.getByText("Середнє лише за записані дні: 1900 ккал."),
    ).toBeInTheDocument();
    expect(screen.getByText("Запиши вечерю")).toBeInTheDocument();
    expect(screen.getByText("Перевір ціль білка")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("без коментаря й порад показує весь підсумок без кнопки", () => {
    render(
      <ModuleBlock
        moduleKey="fizruk"
        data={{ summary: "Два тренування", comment: "", recommendations: [] }}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Два тренування").className).not.toContain(
      "truncate",
    );
  });

  it("«Приховувати суми»: фінансовий текст ховає цілком, в інших блоках лише грошовий", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    const { container } = render(
      <>
        <ModuleBlock
          moduleKey="finyk"
          data={{
            summary: "Витрачено 12000",
            comment: "Це 30% бюджету 40 000 грн.",
            recommendations: ["Відклади 500 грн"],
          }}
        />
        <ModuleBlock
          moduleKey="routine"
          data={{
            summary: "Читання 5 із 7",
            comment: "Кава коштувала 75 ₴.",
            recommendations: ["Читай зранку"],
          }}
        />
      </>,
    );
    expect(container.textContent).not.toMatch(/12000|30%|40 000|500|75/);
    expect(screen.getAllByText("Суми приховано")).toHaveLength(2);
    expect(screen.getByText("Читання 5 із 7")).toBeInTheDocument();
    expect(screen.getByText("Читай зранку")).toBeInTheDocument();
  });
});
