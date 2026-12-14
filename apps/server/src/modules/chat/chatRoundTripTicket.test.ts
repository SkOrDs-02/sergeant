import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  issueRoundTripTicket,
  consumeRoundTripTicket,
  __resetRoundTripTickets,
  __roundTripTicketStoreSize,
  claimRoundTripTicket,
  type WithRoundTripRound,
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

describe("claimRoundTripTicket — продовження ходу поза rate limit", () => {
  const continuation = (ticket: string) =>
    ({
      body: {
        round_trip_ticket: ticket,
        tool_results: [{ tool_use_id: "t1", content: "ok" }],
        tool_calls_raw: [{ type: "tool_use", id: "t1" }],
      },
    }) as unknown as Request & WithRoundTripRound;

  it("живий квиток свого користувача гаситься одразу, раунд лягає на req", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1", round: 2 });
    const req = continuation(ticket);
    expect(claimRoundTripTicket(req, "u-1")).toBe(true);
    expect(req.aiRoundTripRound).toBe(2);
    // Той самий req (повторний виклик ланцюга) не гасить удруге.
    expect(claimRoundTripTicket(req, "u-1")).toBe(true);
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(false);
  });

  it("два запити з одним квитком: обходить ліміт лише перший", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    const a = continuation(ticket);
    const b = continuation(ticket);
    expect(claimRoundTripTicket(a, "u-1")).toBe(true);
    expect(claimRoundTripTicket(b, "u-1")).toBe(false);
    expect(b.aiRoundTripRound).toBeUndefined();
  });

  it("чужий, вигаданий або прострочений квиток → false", () => {
    vi.useFakeTimers();
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    expect(claimRoundTripTicket(continuation(ticket), "u-2")).toBe(false);
    expect(claimRoundTripTicket(continuation("forged"), "u-1")).toBe(false);
    vi.advanceTimersByTime(121_000);
    expect(claimRoundTripTicket(continuation(ticket), "u-1")).toBe(false);
    vi.useRealTimers();
  });

  it("квиток без форми продовження (порожні tool_results) → false і не гаситься", () => {
    const ticket = issueRoundTripTicket({ userId: "u-1" });
    const req = {
      body: { round_trip_ticket: ticket, tool_results: [], tool_calls_raw: [] },
    } as unknown as Request;
    expect(claimRoundTripTicket(req, "u-1")).toBe(false);
    expect(consumeRoundTripTicket({ ticket, userId: "u-1" })).toBe(true);
  });
});
