import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  issueRoundTripTicket,
  consumeRoundTripTicket,
  __resetRoundTripTickets,
  __roundTripTicketStoreSize,
  hasRoundTripTicket,
} from "./chatRoundTripTicket.js";
import type { Request } from "express";

beforeEach(() => {
  __resetRoundTripTickets();
  vi.useRealTimers();
});

describe("chatRoundTripTicket — AI-5 continuation authorization", () => {
  it("issues a non-empty opaque ticket per call", () => {
    const a = issueRoundTripTicket({ userId: "u-1" });
    const b = issueRoundTripTicket({ userId: "u-1" });
    expect(typeof a).toBe("string");
    expect(a.length).toBeGreaterThan(10);
    expect(a).not.toBe(b);
    expect(__roundTripTicketStoreSize()).toBe(2);
  });

  it("consumes a valid ticket for the issuing user exactly once", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(true);
    // Одноразовий — другий consume того самого квитка вже не спрацьовує.
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(false);
  });

  it("issues a caller-supplied id verbatim (0025 Фаза 2 — traceId reuse)", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1", id: "trace-abc" });
    expect(ticket).toBe("trace-abc");
    expect(consumeRoundTripTicket({ ticket: "trace-abc", userId: "u-1" })).toBe(
      true,
    );
  });

  it("rejects an unknown / forged ticket string", () => {
    expect(
      consumeRoundTripTicket({
        ticket: "forged-not-a-real-ticket",
        userId: "u-1",
      }),
    ).toBe(false);
  });

  it("rejects a ticket issued to a different user (no cross-user reuse)", () => {
    const ticket = issueRoundTripTicket({ userId: "someone-else" });
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(false);
    // Не видаляється при чужій спробі — справжній власник усе ще може його вжити.
    expect(consumeRoundTripTicket({ ticket, userId: "someone-else" })).toBe(
      true,
    );
  });

  it("expires a ticket after its TTL", () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    vi.setSystemTime(now + 121_000); // TTL = 120s
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(false);
    vi.useRealTimers();
  });
});

describe("hasRoundTripTicket — продовження ходу поза rate limit (2026-12-08)", () => {
  const continuation = (ticket: string) =>
    ({
      body: {
        round_trip_ticket: ticket,
        tool_results: [{ tool_use_id: "t1", content: "ok" }],
        tool_calls_raw: [{ type: "tool_use", id: "t1" }],
      },
    }) as unknown as Request;

  it("живий квиток свого користувача → true, і квиток не погашається", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    expect(hasRoundTripTicket(continuation(ticket), "u-1")).toBe(true);
    expect(hasRoundTripTicket(continuation(ticket), "u-1")).toBe(true);
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(true);
    expect(hasRoundTripTicket(continuation(ticket), "u-1")).toBe(false);
  });

  it("чужий, вигаданий або прострочений квиток → false", () => {
    vi.useFakeTimers();
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    expect(hasRoundTripTicket(continuation(ticket), "u-2")).toBe(false);
    expect(hasRoundTripTicket(continuation("forged"), "u-1")).toBe(false);
    vi.advanceTimersByTime(121_000);
    expect(hasRoundTripTicket(continuation(ticket), "u-1")).toBe(false);
  });

  it("квиток без форми продовження (порожні tool_results) → false", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    const req = {
      body: { round_trip_ticket: ticket, tool_results: [], tool_calls_raw: [] },
    } as unknown as Request;
    expect(hasRoundTripTicket(req, "u-1")).toBe(false);
  });
});
