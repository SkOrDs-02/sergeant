/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@sergeant/api-client";
import { chatReminderKeys } from "@shared/lib/api/queryKeys";
import { ChatRemindersSetting } from "./ChatRemindersSetting";

const { listMock, cancelMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  cancelMock: vi.fn(),
}));

vi.mock("@shared/api", () => ({
  apiClient: { reminders: { list: listMock, cancel: cancelMock } },
}));

function reminder(id: string, body: string, dueAt: string) {
  return {
    id,
    body,
    due_at: dueAt,
    status: "pending" as const,
    created_at: "2026-12-01T10:00:00.000Z",
    sent_at: null,
  };
}

function renderSetting(pushSubscribed = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <ChatRemindersSetting pushSubscribed={pushSubscribed} />
    </QueryClientProvider>,
  );
  return { client, ...view };
}

describe("ChatRemindersSetting", () => {
  beforeEach(() => {
    listMock.mockReset();
    cancelMock.mockReset();
  });

  it("shows active reminders with text and local time", async () => {
    listMock.mockResolvedValue({
      reminders: [reminder("a", "Купити хліб", "2030-12-11T16:00:00.000Z")],
    });
    renderSetting();
    expect(await screen.findByText("Купити хліб")).toBeTruthy();
    expect(listMock).toHaveBeenCalledWith(
      { status: "pending" },
      expect.anything(),
    );
    const cancel = screen.getByRole("button", {
      name: "Скасувати нагадування: Купити хліб",
    });
    expect(cancel.className).toContain("min-h-[44px]");
  });

  it("shows the empty hint when nothing is scheduled", async () => {
    listMock.mockResolvedValue({ reminders: [] });
    renderSetting();
    expect(await screen.findByText(/нагадай о 18:00 купити хліб/)).toBeTruthy();
  });

  it("hints that push is off when the device is not subscribed", async () => {
    listMock.mockResolvedValue({
      reminders: [reminder("a", "Купити хліб", "2030-12-11T16:00:00.000Z")],
    });
    renderSetting(false);
    expect(
      await screen.findByText(/Пуші на цьому пристрої вимкнені/),
    ).toBeTruthy();
  });

  it("cancels a reminder optimistically and invalidates the factory key", async () => {
    listMock.mockResolvedValue({
      reminders: [reminder("a", "Купити хліб", "2030-12-11T16:00:00.000Z")],
    });
    cancelMock.mockResolvedValue({
      reminder: {
        ...reminder("a", "Купити хліб", "2030-12-11T16:00:00.000Z"),
        status: "cancelled",
      },
    });
    const { client } = renderSetting();
    const spy = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Скасувати нагадування: Купити хліб",
      }),
    );
    await waitFor(() => expect(cancelMock).toHaveBeenCalledWith("a"));
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({ queryKey: chatReminderKeys.all }),
    );
  });

  it("rolls back and reports a failed cancel", async () => {
    listMock.mockResolvedValue({
      reminders: [reminder("a", "Купити хліб", "2030-12-11T16:00:00.000Z")],
    });
    cancelMock.mockRejectedValue(new Error("boom"));
    renderSetting();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Скасувати нагадування: Купити хліб",
      }),
    );
    expect(await screen.findByText(/Не вдалося скасувати/)).toBeTruthy();
  });

  it("shows an error with a retry action when loading fails", async () => {
    listMock.mockRejectedValueOnce(new Error("down"));
    renderSetting();
    expect(await screen.findByText(/Не вдалося завантажити/)).toBeTruthy();
    listMock.mockResolvedValue({ reminders: [] });
    fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    expect(await screen.findByText(/нагадай о 18:00/)).toBeTruthy();
  });

  it("shows the sign-in hint instead of an error for a guest (401)", async () => {
    listMock.mockRejectedValueOnce(
      new ApiError({
        kind: "http",
        status: 401,
        message: "unauthorized",
        url: "/api/v1/reminders",
      }),
    );
    renderSetting();
    expect(await screen.findByText(/після входу в акаунт/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Повторити" })).toBeNull();
  });
});
