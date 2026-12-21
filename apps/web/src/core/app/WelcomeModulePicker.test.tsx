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

  it("пропонує явний старт з усіма без попереднього вибору", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(
      <WelcomeModulePicker onComplete={onComplete} onOpenAuth={vi.fn()} />,
    );
    const copy = messages.welcomeModulePicker;
    expect(
      screen.getByRole("heading", { name: copy.heading }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox", { checked: false })).toHaveLength(4);
    await user.click(screen.getByRole("button", { name: copy.startAll }));
    expect(onComplete.mock.calls[0]?.[0]).toHaveLength(4);
  });

  it.each(["finyk", "fizruk", "nutrition", "routine"] as const)(
    "перший дотик вибирає тільки %s, другий скидає",
    async (id) => {
      const user = userEvent.setup();
      const onComplete = vi.fn();
      render(
        <WelcomeModulePicker onComplete={onComplete} onOpenAuth={vi.fn()} />,
      );
      const goal = screen.getByRole("checkbox", {
        name: new RegExp("^" + MODULE_LABELS[id]),
      });
      await user.click(goal);
      expect(goal).toHaveAttribute("aria-checked", "true");
      expect(screen.getByTestId("welcome-link-example")).toHaveTextContent(
        coreMessages.hub.firstLocalResult[id],
      );
      await user.click(
        screen.getByRole("button", { name: messages.welcomeModulePicker.cta }),
      );
      expect(onComplete).toHaveBeenCalledWith([id]);
      await user.click(goal);
      expect(goal).toHaveAttribute("aria-checked", "false");
      expect(
        screen.getByRole("button", {
          name: messages.welcomeModulePicker.startAll,
        }),
      ).toBeEnabled();
    },
  );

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

  it("показує приклад тільки для вибраної пари й передає обидві сфери", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(
      <WelcomeModulePicker onComplete={onComplete} onOpenAuth={vi.fn()} />,
    );
    for (const id of ["finyk", "fizruk"] as const) {
      await user.click(
        screen.getByRole("checkbox", {
          name: new RegExp("^" + MODULE_LABELS[id]),
        }),
      );
    }
    await user.click(
      screen.getByRole("button", { name: messages.welcomeModulePicker.cta }),
    );
    expect(onComplete).toHaveBeenCalledWith(["finyk", "fizruk"]);
    const phrase = coreMessages.hub.welcomeLinkExamplePhrase;
    // Фраза не вигадана: це одна з фраз курованого набору пар.
    expect(CURATED_PAIR_PHRASES).toContain(phrase);
    const line = screen.getByTestId("welcome-link-example");
    expect(line).toHaveTextContent(phrase);
    expect(line.textContent ?? "").not.toMatch(/\d/);
  });
});
