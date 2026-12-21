/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WelcomeModulePicker } from "./WelcomeModulePicker";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";
import { MODULE_LABELS } from "@shared/lib/modules/moduleLabels";
import { CURATED_PAIR_PHRASES } from "../insights/digestCorrelations";

describe("WelcomeModulePicker — preset grid shell", () => {
  afterEach(() => cleanup());

  it("defaults to all modules picked and enables the primary CTA", () => {
    render(<WelcomeModulePicker onComplete={vi.fn()} onOpenAuth={vi.fn()} />);
    const copy = messages.welcomeModulePicker;
    expect(
      screen.getByRole("heading", { name: copy.heading }),
    ).toBeInTheDocument();
    for (const label of Object.values(MODULE_LABELS)) {
      expect(
        screen.getByRole("button", { name: new RegExp(`^${label}`) }),
      ).toHaveAttribute("aria-pressed", "true");
    }
    expect(screen.getByRole("button", { name: copy.cta })).toBeEnabled();
  });

  it("disables the CTA when every module is deselected", async () => {
    const user = userEvent.setup();
    render(<WelcomeModulePicker onComplete={vi.fn()} onOpenAuth={vi.fn()} />);
    const copy = messages.welcomeModulePicker;
    for (const label of Object.values(MODULE_LABELS)) {
      await user.click(
        screen.getByRole("button", { name: new RegExp(`^${label}`) }),
      );
    }
    expect(screen.getByRole("button", { name: copy.cta })).toBeDisabled();
    expect(screen.getByText(copy.emptyHint)).toBeInTheDocument();
  });

  it("fires onComplete with the remaining picks", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(
      <WelcomeModulePicker onComplete={onComplete} onOpenAuth={vi.fn()} />,
    );
    await user.click(
      screen.getByRole("button", {
        name: new RegExp(`^${MODULE_LABELS.routine}`),
      }),
    );
    await user.click(
      screen.getByRole("button", {
        name: new RegExp(`^${MODULE_LABELS.nutrition}`),
      }),
    );
    await user.click(
      screen.getByRole("button", { name: messages.welcomeModulePicker.cta }),
    );
    expect(onComplete).toHaveBeenCalledWith(["finyk", "fizruk"]);
  });

  it("вибір показаний нейтральним чекбоксом і зберігає aria-pressed", async () => {
    const user = userEvent.setup();
    render(<WelcomeModulePicker onComplete={vi.fn()} onOpenAuth={vi.fn()} />);
    const finyk = screen.getByRole("button", {
      name: new RegExp(`^${MODULE_LABELS.finyk}`),
    });
    expect(finyk).toHaveAttribute("aria-pressed", "true");
    expect(finyk.querySelector("[aria-hidden]")?.className).toContain("bg-ink");
    await user.click(finyk);
    expect(finyk).toHaveAttribute("aria-pressed", "false");
    expect(finyk.querySelector("[aria-hidden]")?.className).toContain("bg-bg");
  });

  it("routes returning users via onOpenAuth", async () => {
    const user = userEvent.setup();
    const onOpenAuth = vi.fn();
    render(
      <WelcomeModulePicker onComplete={vi.fn()} onOpenAuth={onOpenAuth} />,
    );
    await user.click(
      screen.getByRole("button", {
        name: messages.welcomeModulePicker.haveAccount,
      }),
    );
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
  });

  it("не пропонує вимкнені сфери та показує локальний результат", async () => {
    const user = userEvent.setup();
    render(<WelcomeModulePicker onComplete={vi.fn()} onOpenAuth={vi.fn()} />);
    for (const id of ["finyk", "fizruk", "nutrition"] as const) {
      await user.click(
        screen.getByRole("button", {
          name: new RegExp("^" + MODULE_LABELS[id]),
        }),
      );
      expect(screen.getByTestId("welcome-link-example")).not.toHaveTextContent(
        coreMessages.hub.welcomeLinkExamplePhrase,
      );
    }
    expect(screen.getByTestId("welcome-link-example")).toHaveTextContent(
      coreMessages.hub.firstLocalResult.routine,
    );
  });

  it("показує один приклад звʼязку з курованої пари, без чисел", () => {
    render(<WelcomeModulePicker onComplete={vi.fn()} onOpenAuth={vi.fn()} />);
    const phrase = coreMessages.hub.welcomeLinkExamplePhrase;
    // Фраза не вигадана: це одна з фраз курованого набору пар.
    expect(CURATED_PAIR_PHRASES).toContain(phrase);
    const line = screen.getByTestId("welcome-link-example");
    expect(line).toHaveTextContent(phrase);
    expect(line.textContent ?? "").not.toMatch(/\d/);
  });
});
