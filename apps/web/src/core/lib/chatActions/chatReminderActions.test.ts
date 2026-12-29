// @vitest-environment jsdom
/**
 * `set_one_time_reminder` і `one_time_reminders`: час пристрою -> ISO з
 * офсетом, клієнтські перевірки до запиту, чесні відмови, undo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@sergeant/api-client";
import { requiresConfirmation } from "@sergeant/shared";

const h = vi.hoisted(() => ({
  create: vi.fn(),
  list: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("../../../shared/api", () => ({
  apiClient: {
    reminders: { create: h.create, list: h.list, cancel: h.cancel },
  },
}));

import {
  formatReminderWhen,
  oneTimeReminders,
  parseReminderDueAt,
  setOneTimeReminder,
  toDeviceOffsetIso,
} from "./chatReminderActions";
import { destructiveConfirmItems } from "../../hub/chat/destructiveConfirmItems";

const NOW = new Date(2026, 11, 4, 10, 0, 0); // 2026-12-04 10:00 за поясом пристрою

function dto(over: Record<string, unknown> = {}) {
  return {
    id: "r-1",
    body: "Сплатити оренду",
    due_at: new Date(2026, 11, 11, 18, 0, 0).toISOString(),
    status: "pending",
    created_at: NOW.toISOString(),
    sent_at: null,
    ...over,
  };
}

const set = (input: { text: string; due_at: string }) =>
  setOneTimeReminder({ name: "set_one_time_reminder", input });
const manage = (input: { action: "list" | "cancel"; reminder_id?: string }) =>
  oneTimeReminders({ name: "one_time_reminders", input });

function httpError(status: number, body: Record<string, unknown> = {}) {
  return new ApiError({
    kind: "http",
    message: "x",
    status,
    body,
    url: "/api/v1/reminders",
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  h.create.mockReset();
  h.list.mockReset();
  h.cancel.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("parseReminderDueAt / toDeviceOffsetIso", () => {
  it("місцевий час без пояса читається за поясом пристрою", () => {
    const out = parseReminderDueAt("2026-12-11T18:00");
    expect(out.ok && out.date.getTime()).toBe(
      new Date(2026, 11, 11, 18, 0, 0).getTime(),
    );
  });

  it("ISO із поясом лишається тим самим моментом", () => {
    const out = parseReminderDueAt("2026-12-11T16:00:00Z");
    expect(out.ok && out.date.toISOString()).toBe("2026-12-11T16:00:00.000Z");
  });

  it("неіснуюча дата і сміття відхиляються", () => {
    expect(parseReminderDueAt("2026-02-30T10:00").ok).toBe(false);
    expect(parseReminderDueAt("у п'ятницю").ok).toBe(false);
    expect(parseReminderDueAt("").ok).toBe(false);
  });

  it("офсет у рядку відповідає поясу пристрою і розбирається назад", () => {
    const date = new Date(2026, 11, 11, 18, 0, 0);
    const iso = toDeviceOffsetIso(date);
    expect(iso).toMatch(/^2026-12-11T18:00:00[+-]\d{2}:\d{2}$/);
    expect(new Date(iso).getTime()).toBe(date.getTime());
  });

  it("підпис містить день тижня й годину", () => {
    expect(formatReminderWhen(new Date(2026, 11, 11, 18, 5, 0), NOW)).toMatch(
      /пʼятниця|п'ятниця/,
    );
    expect(formatReminderWhen(new Date(2026, 11, 11, 18, 5, 0), NOW)).toMatch(
      /18:05$/,
    );
  });
});

describe("set_one_time_reminder", () => {
  it("виконується лише після згоди людини (TOOL_RISK, аудит безпеки 2026-12)", () => {
    expect(requiresConfirmation("set_one_time_reminder")).toBe(true);
    expect(
      destructiveConfirmItems([
        {
          id: "t1",
          name: "set_one_time_reminder",
          input: { text: "Оренда", due_at: "2026-12-11T18:00" },
        },
      ]),
    ).toEqual([
      {
        name: "set_one_time_reminder",
        summary: "«Оренда» на 2026-12-11 18:00",
      },
    ]);
  });

  it("шле серверу ISO з офсетом і називає дату, час і текст", async () => {
    h.create.mockResolvedValue({ reminder: dto(), push_ready: true });
    const out = await set({
      text: "  Сплатити оренду ",
      due_at: "2026-12-11T18:00",
    });
    const sent = h.create.mock.calls[0]?.[0] as {
      body: string;
      due_at: string;
    };
    expect(sent.body).toBe("Сплатити оренду");
    expect(sent.due_at).toMatch(/^2026-12-11T18:00:00[+-]\d{2}:\d{2}$/);
    expect(typeof out).toBe("object");
    const res = typeof out === "string" ? out : out.result;
    expect(res).toContain("18:00");
    expect(res).toContain("«Сплатити оренду»");
    expect(res).not.toMatch(/вимкнено/);
  });

  it("push_ready=false: збережено, але пуші вимкнені", async () => {
    h.create.mockResolvedValue({ reminder: dto(), push_ready: false });
    const out = await set({ text: "Оренда", due_at: "2026-12-11T18:00" });
    const res = typeof out === "string" ? out : out.result;
    expect(res).toContain("збережено");
    expect(res).toContain("пуші на цьому акаунті вимкнено");
    expect(res).toContain("налаштуваннях");
  });

  it("undo скасовує нагадування на сервері", async () => {
    h.create.mockResolvedValue({ reminder: dto(), push_ready: true });
    h.cancel.mockResolvedValue({ reminder: dto({ status: "cancelled" }) });
    const out = await set({ text: "Оренда", due_at: "2026-12-11T18:00" });
    if (typeof out === "string") throw new Error("очікував undo");
    out.undo?.();
    expect(h.cancel).toHaveBeenCalledWith("r-1");
  });

  it.each([
    ["порожній текст", { text: " ", due_at: "2026-12-11T18:00" }, /Потрібен/],
    [
      "минулий час",
      { text: "x", due_at: "2026-12-04T09:00" },
      /Не можу поставити нагадування в минулому/,
    ],
    [
      "далі року",
      { text: "x", due_at: "2028-01-01T09:00" },
      /Не можу поставити нагадування далі/,
    ],
    ["без часу", { text: "x", due_at: "п'ятниця" }, /Некоректний час/],
    [
      "задовгий текст",
      { text: "а".repeat(281), due_at: "2026-12-11T18:00" },
      /задовгий/,
    ],
  ])("%s: відмова без запиту", async (_n, input, re) => {
    const out = await set(input);
    expect(out).toMatch(re);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("не залогінений (401): чесна відмова", async () => {
    h.create.mockRejectedValue(httpError(401));
    expect(await set({ text: "x", due_at: "2026-12-11T18:00" })).toMatch(
      /^Увійди в акаунт/,
    );
  });

  it("ліміт 50 активних (409 REMINDER_LIMIT)", async () => {
    h.create.mockRejectedValue(httpError(409, { code: "REMINDER_LIMIT" }));
    const out = await set({ text: "x", due_at: "2026-12-11T18:00" });
    expect(out).toMatch(/^Не можу додати: уже 50 активних/);
  });

  it("мережа лягла: не рапортує успіх", async () => {
    h.create.mockRejectedValue(
      new ApiError({ kind: "network", message: "x", url: "/" }),
    );
    const out = await set({ text: "x", due_at: "2026-12-11T18:00" });
    expect(out).toMatch(/^Не вдалося поставити нагадування/);
    expect(out).toMatch(/Не стверджуй/);
  });

  it("офлайн: запиту немає", async () => {
    const spy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const out = await set({ text: "x", due_at: "2026-12-11T18:00" });
    spy.mockRestore();
    expect(out).toMatch(/немає інтернету/);
    expect(h.create).not.toHaveBeenCalled();
  });
});

describe("one_time_reminders", () => {
  it("list: показує заплановані з id", async () => {
    h.list.mockResolvedValue({ reminders: [dto()] });
    const out = await manage({ action: "list" });
    expect(h.list).toHaveBeenCalledWith({ status: "pending" });
    expect(out).toContain("Заплановано (1):");
    expect(out).toContain("(id:r-1)");
  });

  it("list: порожньо", async () => {
    h.list.mockResolvedValue({ reminders: [] });
    expect(await manage({ action: "list" })).toMatch(/відсутні/);
  });

  it("cancel без id відмовляє без запиту", async () => {
    expect(await manage({ action: "cancel" })).toMatch(/^Потрібен reminder_id/);
    expect(h.cancel).not.toHaveBeenCalled();
  });

  it("cancel: успіх із undo, що створює нагадування знову", async () => {
    h.cancel.mockResolvedValue({ reminder: dto({ status: "cancelled" }) });
    h.create.mockResolvedValue({ reminder: dto(), push_ready: true });
    const out = await manage({ action: "cancel", reminder_id: "r-1" });
    if (typeof out === "string") throw new Error("очікував undo");
    expect(out.result).toContain("Нагадування скасовано");
    out.undo?.();
    expect(h.create).toHaveBeenCalledWith({
      body: "Сплатити оренду",
      due_at: dto().due_at,
    });
  });

  it("cancel: минулий момент не отримує undo", async () => {
    h.cancel.mockResolvedValue({
      reminder: dto({
        due_at: new Date(2026, 11, 4, 9, 0, 0).toISOString(),
        status: "cancelled",
      }),
    });
    const out = await manage({ action: "cancel", reminder_id: "r-1" });
    expect(typeof out).toBe("string");
  });

  it("cancel: уже надіслано і чуже id", async () => {
    h.cancel.mockRejectedValueOnce(
      httpError(409, { code: "REMINDER_ALREADY_SENT" }),
    );
    expect(await manage({ action: "cancel", reminder_id: "r-1" })).toMatch(
      /уже надіслано/,
    );
    h.cancel.mockRejectedValueOnce(httpError(404));
    expect(await manage({ action: "cancel", reminder_id: "r-9" })).toMatch(
      /^Не вдалося скасувати/,
    );
  });

  it("невідомий action", async () => {
    expect(await manage({ action: "wipe" as unknown as "list" })).toMatch(
      /action: list або cancel/,
    );
  });
});
