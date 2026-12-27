/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { VIBE_PICKS_KEY } from "@sergeant/shared";
import { WhatsNewModal } from "./WhatsNewModal";
import type { WhatsNewRelease } from "./releases";

const release: WhatsNewRelease = {
  id: "2026-05-06-cold-start",
  date: "2026-05-06",
  title: "Підпис рядка",
  summary: "Абзац старого випуску",
  items: [
    { kind: "feature", text: "Пункт старого випуску" },
    {
      kind: "feature",
      area: "Сержант",
      title: "Можна виправити суму в чаті",
      text: "Зміни вчорашню каву на 68 грн",
      href: "/assistant",
    },
    {
      kind: "improvement",
      area: "Фінік",
      title: "Пошук по всій історії",
      text: "Потрібні фільтри можна зберегти",
      href: "/?module=finyk",
      module: "finyk",
    },
  ],
};

function Path() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function renderModal(over: Partial<WhatsNewRelease> = {}) {
  const onClose = vi.fn();
  const onFollow = vi.fn();
  render(
    <MemoryRouter>
      <WhatsNewModal
        open
        release={{ ...release, ...over }}
        onClose={onClose}
        onFollow={onFollow}
      />
      <Path />
    </MemoryRouter>,
  );
  return { onClose, onFollow };
}

describe("<WhatsNewModal />", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("показує дату й пункти без абзацу та міток", () => {
    renderModal();
    expect(
      screen.getByRole("dialog", { name: "Що нового" }),
    ).toBeInTheDocument();
    expect(screen.getByText("6 травня")).toBeInTheDocument();
    expect(screen.getByText("Пункт старого випуску")).toBeInTheDocument();
    expect(screen.queryByText("Абзац старого випуску")).toBeNull();
    expect(screen.queryByText("Нове")).toBeNull();
    expect(screen.queryByText("Зрозуміло")).toBeNull();
  });

  it("кнопкою стає лише пункт, якому є куди вести", () => {
    renderModal();
    expect(screen.queryByRole("button", { name: /Пункт старого/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /виправити суму/ }));
    expect(screen.getByText("/assistant")).toBeInTheDocument();
  });

  it("не веде у вимкнений модуль, але новину лишає", () => {
    localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(["routine"]));
    renderModal();
    expect(screen.queryByRole("button", { name: /Пошук по/ })).toBeNull();
    expect(screen.getByText("Пошук по всій історії")).toBeInTheDocument();
  });

  it("зовнішню адресу відкриває в новій вкладці", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const href = "https://example.com/path";
    const { onFollow } = renderModal({ cta: { label: "Спробувати", href } });
    fireEvent.click(screen.getByRole("button", { name: "Спробувати" }));
    expect(onFollow).toHaveBeenCalledWith(href);
    expect(open).toHaveBeenCalledWith(href, "_blank", "noopener,noreferrer");
  });

  it("закривається з клавіатури", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
