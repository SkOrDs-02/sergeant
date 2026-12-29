/** @vitest-environment jsdom */
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceDayKey } from "@sergeant/shared";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";

const executeMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/hubChatActions", () => ({ executeActions: executeMock }));
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ show: vi.fn() }),
}));
vi.mock("../../observability/analytics", () => ({ trackEvent: vi.fn() }));

import type { ChatMessage } from "../../lib/hubChatUtils";
import { PendingActionsCard } from "./PendingActionsCard";
import type { PendingActions } from "./pendingActions";
import { usePendingActions } from "./usePendingActions";

const seen: { thread: ChatMessage[] } = { thread: [] };

function Harness({ pending }: { pending: PendingActions }) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "a1", role: "assistant", text: "Гаразд.", pendingActions: pending },
  ]);
  useEffect(() => {
    seen.thread = messages;
  }, [messages]);
  const answer = usePendingActions({ messages, setMessages });
  return (
    <PendingActionsCard
      value={messages[0]?.pendingActions}
      onAnswer={(ok) => answer("a1", ok)}
    />
  );
}

const injury = (day = deviceDayKey()): PendingActions => ({
  calls: [
    { id: "t1", name: "mark_injury", input: { action: "mark", site: "knee" } },
  ],
  items: [{ name: "mark_injury", summary: "позначити: Коліно" }],
  day,
  state: "pending",
});

const show = (pending: PendingActions) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness pending={pending} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  executeMock.mockReset();
  executeMock.mockResolvedValue([
    {
      name: "mark_injury",
      result: "Позначено (id:i1)",
      ok: true,
      latencyMs: 1,
    },
  ]);
});
afterEach(cleanup);

describe("картка згоди", () => {
  it("«Підтвердити» виконує один раз навіть на подвійний тап", async () => {
    show(injury());
    expect(screen.getByText("позначити: Коліно")).toBeTruthy();
    const button = screen.getByRole("button", { name: COPY.pendingConfirm });
    await act(async () => {
      button.click();
      button.click();
    });
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(seen.thread[0]?.pendingActions?.state).toBe("done");
    expect(seen.thread[0]?.cards).toHaveLength(1);
    expect(seen.thread[0]?.["toolRefs"]).toContain("id:i1");
    expect(screen.queryByTestId("pending-actions-card")).toBeNull();
  });

  it("«Не треба» нічого не виконує", () => {
    show(injury());
    fireEvent.click(screen.getByRole("button", { name: COPY.pendingDismiss }));
    expect(executeMock).not.toHaveBeenCalled();
    expect(screen.getByText(COPY.pendingDismissed)).toBeTruthy();
  });

  it("картка, відкрита до півночі, після тапу показує причину", () => {
    vi.useFakeTimers({ now: new Date("2026-12-29T12:00:00") });
    try {
      show(injury());
      vi.setSystemTime(new Date("2026-12-30T12:00:00"));
      fireEvent.click(
        screen.getByRole("button", { name: COPY.pendingConfirm }),
      );
      expect(executeMock).not.toHaveBeenCalled();
      expect(screen.getByText(COPY.pendingExpired)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("учорашнє прохання кнопок уже не має", () => {
    show(injury("2026-01-01"));
    expect(screen.getByText(COPY.pendingExpired)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
