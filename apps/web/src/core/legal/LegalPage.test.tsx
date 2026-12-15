// @vitest-environment jsdom
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  LEGAL_COOKIES_PATH,
  LEGAL_OFFER_PATH,
  LEGAL_PRIVACY_PATH,
  LEGAL_TERMS_PATH,
} from "../app/appPaths";
import { LegalPage } from "./LegalPage";

const cases = [
  [LEGAL_PRIVACY_PATH, "Політика приватності"],
  [LEGAL_TERMS_PATH, "Умови користування"],
  [LEGAL_COOKIES_PATH, "Політика cookies"],
  [LEGAL_OFFER_PATH, "Публічна оферта"],
] as const;

describe("LegalPage", () => {
  it.each(cases)(
    "renders public legal page %s with heading and footer links",
    (pathname, heading) => {
      render(
        <MemoryRouter>
          <LegalPage pathname={pathname} />
        </MemoryRouter>,
      );

      expect(
        screen.getByRole("heading", { level: 1, name: heading }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("navigation", { name: "Юридичні документи" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Приватність" })).toHaveAttribute(
        "href",
        LEGAL_PRIVACY_PATH,
      );
      expect(screen.getByRole("link", { name: "Умови" })).toHaveAttribute(
        "href",
        LEGAL_TERMS_PATH,
      );
      expect(screen.getByRole("link", { name: "Cookies" })).toHaveAttribute(
        "href",
        LEGAL_COOKIES_PATH,
      );
      expect(screen.getByRole("link", { name: "Оферта" })).toHaveAttribute(
        "href",
        LEGAL_OFFER_PATH,
      );
    },
  );

  // Документи оновлюються незалежно: правка тексту політик 2026-10-01 не
  // мусить показувати «оновлення» на умовах і оферті (рішення власника), а
  // правка політики приватності 2026-10-23 (priv-10) — на cookies. Vercel Web
  // Analytics 2026-11-11 змінила обидва: cookies і перелік субпроцесорів.
  // OpenAI для чеків і скриншотів виписок 2026-11-19 змінив лише політику
  // приватності, cookies лишаються з датою 11 листопада.
  // Нова редакція 2026-12-14 (прибрано антитези, гейт копії) змінила
  // приватність, cookies і умови; оферта лишається з 25 листопада.
  it.each([
    [LEGAL_PRIVACY_PATH, "15 грудня 2026"],
    [LEGAL_COOKIES_PATH, "14 грудня 2026"],
    [LEGAL_TERMS_PATH, "14 грудня 2026"],
    [LEGAL_OFFER_PATH, "25 листопада 2026"],
  ] as const)("%s показує власну дату оновлення: %s", (pathname, date) => {
    render(
      <MemoryRouter>
        <LegalPage pathname={pathname} />
      </MemoryRouter>,
    );

    expect(screen.getByText(`Останнє оновлення: ${date}`)).toBeInTheDocument();
  });
});
