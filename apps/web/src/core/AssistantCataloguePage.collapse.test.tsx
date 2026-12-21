// @vitest-environment jsdom
import { useEffect } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { ASSISTANT_CAPABILITIES } from "@sergeant/shared";
import { __resetHubBusForTests, onHubBus } from "@shared/lib/modules/hubBus";
import {
  HubChatOverlayProvider,
  useHubChatOverlay,
  useHubChatOverlayState,
} from "./hub/useHubChatOverlay";
import { AssistantCataloguePage } from "./AssistantCataloguePage";

// Stub the detail modal — it pulls in chat plumbing we don't need to
// exercise the per-group collapse contract.
vi.mock("./components/CapabilityDetailModal", () => ({
  CapabilityDetailModal: ({
    capability,
    onTryInChat,
  }: {
    capability: (typeof ASSISTANT_CAPABILITIES)[number] | null;
    onTryInChat: (capability: (typeof ASSISTANT_CAPABILITIES)[number]) => void;
  }) =>
    capability ? (
      <button type="button" onClick={() => onTryInChat(capability)}>
        try capability
      </button>
    ) : null,
}));

const COLLAPSED_LS_KEY = "assistant_catalogue_collapsed_v1";

function ChatBusBridge() {
  const { openChat } = useHubChatOverlay();
  useEffect(
    () =>
      onHubBus("openChat", (detail) => {
        openChat({
          initialMessage: detail.message ?? "",
          autoSend: detail.autoSend ?? false,
        });
      }),
    [openChat],
  );
  return null;
}

function ChatStateProbe() {
  const chat = useHubChatOverlay();
  const location = useLocation();
  return (
    <>
      <output data-testid="assistant-current-path">{location.pathname}</output>
      <output data-testid="assistant-chat-open">{String(chat.open)}</output>
      <output data-testid="assistant-chat-message">
        {chat.initialMessage}
      </output>
    </>
  );
}

function AssistantChatHarness({ onClose }: { onClose: () => void }) {
  const chatOverlay = useHubChatOverlayState();
  const navigate = useNavigate();
  return (
    <HubChatOverlayProvider value={chatOverlay}>
      <ChatBusBridge />
      <ChatStateProbe />
      <AssistantCataloguePage
        onClose={() => {
          onClose();
          navigate("/");
        }}
      />
    </HubChatOverlayProvider>
  );
}

describe("AssistantCataloguePage — group collapsing", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetHubBusForTests();
  });
  afterEach(() => {
    cleanup();
    __resetHubBusForTests();
  });

  // PR-C6 (хвиля 8): порожній результат пошуку — Tier 2 канону, тобто
  // `EmptyState` з `role="status"` і дією, яка повертає каталог.
  it("empty search result is a status with a reset action that restores the list", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    const input = screen.getByRole("searchbox", {
      name: "Пошук можливостей",
    });
    fireEvent.change(input, { target: { value: "зззжжжщщщ" } });

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Нічого не знайшов");
    fireEvent.click(screen.getByRole("button", { name: "Скинути пошук" }));

    expect(input).toHaveValue("");
    expect(screen.queryByText("Нічого не знайшов")).not.toBeInTheDocument();
  });

  it("keeps glyphs in the standalone navigation control, not catalogue rows", () => {
    const { container } = render(<AssistantCataloguePage onClose={() => {}} />);
    // Шеврони груп - стан розгортання, а не гліф рядка.
    const glyphs = Array.from(container.querySelectorAll("svg")).filter(
      (svg) => !svg.querySelector('polyline[points="9 6 15 12 9 18"]'),
    );
    expect(glyphs).toHaveLength(1);
  });

  it("groups are expanded by default and a representative row is visible", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    expect(
      screen.getByTestId("catalogue-family-finyk-transactions"),
    ).toBeTruthy();
    const finykToggle = screen.getByTestId("catalogue-module-finyk-toggle");
    expect(finykToggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the catalogue route mounted and forwards the selected capability to chat", () => {
    const onClose = vi.fn();
    const capability = ASSISTANT_CAPABILITIES.find(
      (candidate) => candidate.id === "create_transaction",
    );
    expect(capability).toBeDefined();
    render(
      <MemoryRouter initialEntries={["/assistant"]}>
        <AssistantChatHarness onClose={onClose} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId("catalogue-family-finyk-transactions"));
    fireEvent.click(
      screen.getByTestId("catalogue-capability-create_transaction"),
    );
    fireEvent.click(screen.getByRole("button", { name: "try capability" }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("assistant-current-path")).toHaveTextContent(
      "/assistant",
    );
    expect(screen.getByTestId("assistant-chat-open")).toHaveTextContent("true");
    expect(screen.getByTestId("assistant-chat-message").textContent).toBe(
      capability?.prompt,
    );
  });

  it("clicking a module header collapses just that group and persists to localStorage", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    const finykToggle = screen.getByTestId("catalogue-module-finyk-toggle");
    fireEvent.click(finykToggle);

    expect(finykToggle.getAttribute("aria-expanded")).toBe("false");
    expect(
      screen.queryByTestId("catalogue-family-finyk-transactions"),
    ).toBeNull();
    // Other groups stay expanded.
    expect(
      screen
        .getByTestId("catalogue-module-fizruk-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("true");

    const stored = JSON.parse(
      localStorage.getItem(COLLAPSED_LS_KEY) ?? "[]",
    ) as string[];
    expect(stored).toEqual(["finyk"]);
  });

  it("rehydrates collapsed groups from localStorage on mount", () => {
    localStorage.setItem(COLLAPSED_LS_KEY, JSON.stringify(["finyk", "fizruk"]));
    render(<AssistantCataloguePage onClose={() => {}} />);

    expect(
      screen
        .getByTestId("catalogue-module-finyk-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      screen
        .getByTestId("catalogue-module-fizruk-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      screen.queryByTestId("catalogue-family-finyk-transactions"),
    ).toBeNull();
    // routine/nutrition headers stay expanded → at least one of their rows
    // is rendered.
    expect(
      screen
        .getByTestId("catalogue-module-routine-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("`Сховати всі групи` collapses every group, second click re-expands", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    const toggleAll = screen.getByTestId("catalogue-toggle-all");

    fireEvent.click(toggleAll);
    expect(
      screen.queryByTestId("catalogue-family-finyk-transactions"),
    ).toBeNull();
    expect(
      screen
        .getByTestId("catalogue-module-finyk-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(toggleAll.textContent).toMatch(/Показати всі групи/);

    fireEvent.click(toggleAll);
    expect(
      screen.getByTestId("catalogue-family-finyk-transactions"),
    ).toBeTruthy();
    expect(toggleAll.textContent).toMatch(/Сховати всі групи/);
  });

  it("collapsed groups expand automatically while searching, persisted state is preserved", () => {
    localStorage.setItem(COLLAPSED_LS_KEY, JSON.stringify(["fizruk"]));
    render(<AssistantCataloguePage onClose={() => {}} />);

    const search = screen.getByLabelText("Пошук можливостей");
    fireEvent.change(search, { target: { value: "тренування" } });

    // Search hides the toggle-all row.
    expect(screen.queryByTestId("catalogue-toggle-all")).toBeNull();
    // start_workout (fizruk) row is now visible despite fizruk being
    // persisted as collapsed.
    expect(
      screen.getByTestId("catalogue-capability-start_workout"),
    ).toBeTruthy();

    fireEvent.change(search, { target: { value: "" } });
    // Persisted state restored: fizruk back to collapsed.
    expect(
      screen
        .getByTestId("catalogue-module-fizruk-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(JSON.parse(localStorage.getItem(COLLAPSED_LS_KEY) ?? "[]")).toEqual([
      "fizruk",
    ]);
  });

  it("renders only badge types currently present in the catalogue", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    const legend = screen.getByTestId("catalogue-legend");
    // BadgeChip renders sentence-case labels ("У чаті", "Питає підтвердження", "Новинка");
    // any visual UPPERCASE comes from CSS `text-transform`, which jsdom
    // does not apply to `textContent`. Match against the rendered text.
    expect(legend.textContent).toMatch(/Позначки/);
    expect(legend.textContent).toMatch(/У чаті/);
    expect(legend.textContent).toMatch(/готова кнопка над полем чату/);
    expect(legend.textContent).toMatch(/Питає підтвердження/);
    expect(legend.textContent).toMatch(/Сержант перепитає перед виконанням/);
    expect(legend.textContent).not.toMatch(/Новинка/);
    expect(legend.textContent).not.toMatch(/нещодавно додано/);
  });

  it("does not mark established capabilities as new", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    fireEvent.click(screen.getByTestId("catalogue-family-cross-summaries"));
    fireEvent.click(screen.getByTestId("catalogue-family-finyk-transactions"));
    const row = screen.getByTestId("catalogue-capability-compare_weeks");
    expect(row.textContent).toMatch(/Переглянути .*запит/);
    expect(row.textContent).not.toMatch(/Новинка/);
    const plainRow = screen.getByTestId(
      "catalogue-capability-create_transaction",
    );
    expect(plainRow.textContent).not.toMatch(/Новинка/);
  });

  it("ignores corrupt persisted shapes (non-array, unknown module ids)", () => {
    localStorage.setItem(COLLAPSED_LS_KEY, JSON.stringify({ bad: true }));
    render(<AssistantCataloguePage onClose={() => {}} />);
    expect(
      screen
        .getByTestId("catalogue-module-finyk-toggle")
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });
});

describe("AssistantCataloguePage — родини можливостей", () => {
  it("борги показано однією карткою, дії видно після розгортання", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    const family = screen.getByTestId("catalogue-family-finyk-debts");
    expect(family.textContent).toMatch(/Борги й позики/);
    expect(family.textContent).toMatch(/6 дій/);
    expect(screen.queryByTestId("catalogue-capability-create_debt")).toBeNull();
    fireEvent.click(family);
    expect(family.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("catalogue-capability-create_debt")).toBeTruthy();
  });

  it("пошук показує самі можливості без родин", () => {
    render(<AssistantCataloguePage onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Пошук можливостей"), {
      target: { value: "борг" },
    });
    expect(screen.queryByTestId("catalogue-family-finyk-debts")).toBeNull();
    expect(screen.getByTestId("catalogue-capability-create_debt")).toBeTruthy();
  });
});
