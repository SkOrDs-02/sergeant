// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BackfillProgressPill } from "./BackfillProgressPill";
import backfillMeta, {
  Completed,
  Failed,
  Idle,
  Running,
  TransientCompleted,
} from "./BackfillProgressPill.stories";
import debtMeta, {
  Default as DebtDefault,
  DueToday,
  HiddenBalance,
  Overdue,
  PaidOff,
  Receivable,
  WithDeleteAction,
  WithLinkAction,
} from "./DebtCard.stories";
import { __resetBalanceFirstPaintMirrorForTests } from "../lib/balanceVisibility";

type BackfillProgressPillProps = ComponentProps<typeof BackfillProgressPill>;

function renderPill(args: BackfillProgressPillProps) {
  return render(<BackfillProgressPill {...args} />);
}

afterEach(() => {
  __resetBalanceFirstPaintMirrorForTests();
});

describe("BackfillProgressPill", () => {
  it("renders running progress with counters and an exact progressbar width", () => {
    renderPill(Running.args as BackfillProgressPillProps);

    expect(screen.getByRole("status")).toHaveAccessibleName(
      /Завантаження виписки · 2\/5 рах\./,
    );
    const progressbar = screen.getByRole("progressbar");
    expect(progressbar).toHaveAttribute("aria-valuenow", "40");
    expect(progressbar.firstElementChild).toHaveStyle({ width: "40%" });
    expect(screen.getByText("1 240 тр.")).toBeInTheDocument();
  });

  it("keeps progressbar math safe for zero totals and over-complete counters", () => {
    const { rerender } = renderPill({
      className: "extra-class",
      progress: {
        status: "running",
        startedAt: "2026-05-05T08:30:00.000Z",
        completedAt: null,
        accountsTotal: 0,
        accountsProcessed: 0,
        currentAccountId: null,
        transactionsProcessed: 0,
        lastError: null,
      },
    });

    const emptyProgressbar = screen.getByRole("progressbar");
    expect(emptyProgressbar).toHaveAttribute("aria-valuenow", "0");
    expect(emptyProgressbar.firstElementChild).toHaveStyle({ width: "0%" });
    expect(screen.getByRole("status")).toHaveClass("extra-class");

    rerender(
      <BackfillProgressPill
        progress={{
          status: "running",
          startedAt: "2026-05-05T08:30:00.000Z",
          completedAt: null,
          accountsTotal: 2,
          accountsProcessed: 3,
          currentAccountId: null,
          transactionsProcessed: 10,
          lastError: null,
        }}
      />,
    );

    const cappedProgressbar = screen.getByRole("progressbar");
    expect(cappedProgressbar).toHaveAttribute("aria-valuenow", "100");
    expect(cappedProgressbar.firstElementChild).toHaveStyle({ width: "100%" });
  });

  it("renders completed and failed terminal states without a progressbar", () => {
    const { rerender } = renderPill(
      Completed.args as BackfillProgressPillProps,
    );

    expect(screen.getByText("Завершено")).toBeInTheDocument();
    expect(screen.getByText("3 120 операцій")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

    rerender(
      <BackfillProgressPill {...(Failed.args as BackfillProgressPillProps)} />,
    );

    expect(
      screen.getByText("Не вдалося довантажити виписку"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Mono API: 429 Too Many Requests"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  // Українська плюралізація — три форми (one/few/many), не бінарна
  // англійська «N vs many». 11 і 21 ловлять класичну помилку: 11 бере
  // "many" ("транзакцій"), 21 повертається до "one" ("транзакція").
  it.each([
    [1, "операція"],
    [2, "операції"],
    [5, "операцій"],
    [11, "операцій"],
    [21, "операція"],
  ])("uses the correct plural form for N=%i (%s)", (n, form) => {
    renderPill({
      progress: {
        status: "completed",
        startedAt: "2026-05-05T08:30:00.000Z",
        completedAt: "2026-05-05T08:34:12.000Z",
        accountsTotal: 1,
        accountsProcessed: 1,
        currentAccountId: null,
        transactionsProcessed: n,
        lastError: null,
      },
    });

    expect(screen.getByText(`${n} ${form}`)).toBeInTheDocument();
  });

  it("falls back to a generic failed detail when Mono does not return an error", () => {
    renderPill({
      progress: {
        status: "failed",
        startedAt: "2026-05-05T08:30:00.000Z",
        completedAt: "2026-05-05T08:34:12.000Z",
        accountsTotal: 1,
        accountsProcessed: 0,
        currentAccountId: null,
        transactionsProcessed: 0,
        lastError: null,
      },
    });

    expect(
      screen.getByText("Не вдалося довантажити виписку"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Спробуй ще раз через «Синхронізувати історію»."),
    ).toBeInTheDocument();
  });

  it("hides idle and transient completed snapshots", () => {
    const { container, rerender } = renderPill(
      Idle.args as BackfillProgressPillProps,
    );

    expect(container).toBeEmptyDOMElement();

    rerender(
      <BackfillProgressPill
        {...(TransientCompleted.args as BackfillProgressPillProps)}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps Storybook scenarios wired to the intended components", () => {
    expect(backfillMeta.title).toBe("Finyk / BackfillProgressPill");
    expect(backfillMeta.component).toBe(BackfillProgressPill);
    expect(Running.args?.progress?.status).toBe("running");
    expect(Completed.args?.progress?.status).toBe("completed");
    expect(Failed.args?.progress?.lastError).toContain("429");
  });
});

describe("DebtCard stories", () => {
  it("documents the story variants counted in Finyk coverage", () => {
    expect(debtMeta.title).toBe("Finyk / DebtCard");
    expect(debtMeta.args).toMatchObject({
      name: "Кредит у мами",
      remaining: 3500,
      showBalance: true,
    });
    expect(DebtDefault.args).toBeUndefined();
    expect(PaidOff.args).toMatchObject({ remaining: 0, total: 1200 });
    expect(Receivable.args).toMatchObject({ isReceivable: true });
    expect(Overdue.args).toMatchObject({ dueDate: "2026-04-20" });
    expect(DueToday.args?.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(HiddenBalance.args).toMatchObject({ showBalance: false });

    WithLinkAction.args?.onLink?.();
    WithDeleteAction.args?.onDelete?.();
    expect(WithLinkAction.args).toMatchObject({ linkedCount: 3 });
  });
});
