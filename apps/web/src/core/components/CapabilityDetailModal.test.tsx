/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { AssistantCapability } from "@sergeant/shared";

import { CapabilityDetailModal } from "./CapabilityDetailModal";

afterEach(cleanup);

const safeCapability: AssistantCapability = {
  id: "log_meal",
  module: "nutrition",
  label: "Записати прийом їжі",
  icon: "utensils",
  description: "Додай продукти до щоденника харчування.",
  examples: ["додай 200 г рису", "запиши сніданок"],
  prompt: "Запиши прийом їжі: ",
  requiresInput: true,
  requiresOnline: false,
};

const riskyCapability: AssistantCapability = {
  id: "hide_transaction",
  module: "finyk",
  label: "Приховати операцію",
  icon: "eye-off",
  description: "Прибрати операцію зі статистики (без видалення).",
  examples: ["сховай операцію m_42 зі звіту"],
  prompt: "Сховай операцію: ",
  requiresInput: true,
  risky: true,
  requiresOnline: true,
};

describe("CapabilityDetailModal", () => {
  it("renders nothing when capability is null", () => {
    render(
      <CapabilityDetailModal
        capability={null}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows label, description, and examples when open", () => {
    render(
      <CapabilityDetailModal
        capability={safeCapability}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText(safeCapability.label)).toBeTruthy();
    expect(screen.getByText(safeCapability.description)).toBeTruthy();
    expect(screen.getByText("Приклади")).toBeTruthy();
    for (const example of safeCapability.examples) {
      expect(screen.getByText(`«${example}»`)).toBeTruthy();
    }
  });

  it("risky-можливість без гейту каже, що змінює дані одразу, і не обіцяє кнопку", () => {
    render(
      <CapabilityDetailModal
        capability={riskyCapability}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );

    expect(screen.getByText(/без перепитування/)).toBeTruthy();
    expect(screen.queryByText(/кнопка «Скасувати»/)).toBeNull();
    expect(screen.queryByText(/не скасувати/)).toBeNull();
  });

  it("можливість із гейтом підтвердження каже, що Сержант чекатиме «Так»", () => {
    render(
      <CapabilityDetailModal
        capability={{ ...riskyCapability, id: "delete_habit" }}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );

    expect(screen.getByText(/чекатиме твого «Так»/)).toBeTruthy();
  });

  it("fires onTryInChat with the capability when the primary action is clicked", () => {
    const onTryInChat = vi.fn();

    render(
      <CapabilityDetailModal
        capability={safeCapability}
        onClose={vi.fn()}
        onTryInChat={onTryInChat}
      />,
    );

    fireEvent.click(
      screen.getByTestId(`capability-detail-try-${safeCapability.id}`),
    );

    expect(onTryInChat).toHaveBeenCalledTimes(1);
    expect(onTryInChat).toHaveBeenCalledWith(safeCapability);
  });

  it("не обіцяє поле вводу тим можливостям, які надсилаються одразу", () => {
    // Регресія WF-22 (аудит шуму 2026-09-16): підказка БЕЗУМОВНО казала
    // «вставить заготовку у поле вводу, допиши деталі і натисни Enter»,
    // хоча для `requiresInput: false` (14 із 81 можливості) запит іде
    // одразу — тобто картка описувала не той шлях, яким піде людина.
    const autoSend: AssistantCapability = {
      ...safeCapability,
      id: "daily_summary",
      label: "Підсумок дня",
      requiresInput: false,
    };
    render(
      <CapabilityDetailModal
        capability={autoSend}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );
    expect(screen.queryByText(/у поле вводу/)).not.toBeInTheDocument();
    expect(screen.getByText(/одразу надішле запит/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Запустити в чаті" }),
    ).toBeInTheDocument();
  });

  it("для руйнівної можливості без вводу згадує повторне питання перед зміною", () => {
    // Обіцянку тримає інваріант у `toolRisk.test.ts`: кожна risky-можливість
    // каталогу мусить упиратись у `requiresConfirmation`.
    const riskyAutoSend: AssistantCapability = {
      ...riskyCapability,
      id: "clear_pantry",
      label: "Очистити комору",
      requiresInput: false,
    };
    render(
      <CapabilityDetailModal
        capability={riskyAutoSend}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );
    expect(screen.getByText(/ще раз перепитає/)).toBeInTheDocument();
  });

  it("можливості з вводом і далі обіцяє заготовку в полі", () => {
    render(
      <CapabilityDetailModal
        capability={safeCapability}
        onClose={vi.fn()}
        onTryInChat={vi.fn()}
      />,
    );
    expect(screen.getByText(/у поле вводу/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Спробувати в чаті" }),
    ).toBeInTheDocument();
  });
});
