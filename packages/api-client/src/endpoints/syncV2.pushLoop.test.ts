import { describe, it, expect, vi } from "vitest";

import { ApiError } from "../ApiError";

import type { SyncV2OpKind, SyncV2PushOp, SyncV2PushResponse } from "./syncV2";

import {
  describePushError,
  isTerminalPushFailure,
  isThrottledPushFailure,
  mapDrainedRowToSyncV2PushOp,
  runSyncEnginePushOnce,
  type DrainSyncOpOutboxFn,
  type DrainedOutboxRowShape,
  type MarkOutboxRejectedFn,
  type MarkOutboxRetryFn,
  type MarkOutboxSuccessFn,
  type PlanRetryFn,
  type SyncEnginePushDeps,
  type SyncOpRetryPlanShape,
  type SyncV2PushFn,
} from "./syncV2.pushLoop";

// Stage 5 PR #042e-pushloop (`https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`).
//
// `runSyncEnginePushOnce` is the top-level orchestrator that ties
// together five DI primitives (drain → push → markSuccess /
// markRetry / markRejected) plus a clock and a planRetry policy.
// These tests pin the dispatch table:
//
//   - Each result-status route (`applied` / `duplicate` / `rejected`)
//     hits the correct lifecycle helper exactly once per row.
//   - Transport errors send the entire batch to retry with a stable
//     `last_error` label.
//   - The clock is sampled exactly once per tick and threaded into
//     both `drain` and every `planRetry` call.
//   - Drift-tripwires guard the camelCase ↔ snake_case mapping
//     (`mapDrainedRowToSyncV2PushOp`) and the error-classification
//     bucket scheme (`describePushError`).
//
// The orchestrator is pure — no SQLite, no real fetch — so tests
// stub every dependency with `vi.fn()` and assert the call-graph.

// Plain fixture string used for `idempotencyKey` everywhere in this
// file. Same gitleaks-allow rationale as in
// `syncV2.increment.submit.test.ts`: a constant whose name ends in
// `KEY` matches the `generic-api-key` heuristic regardless of entropy,
// so we use a non-`KEY` suffix here.
const IDEM_A = "fixture-pushloop-001"; // gitleaks:allow
const IDEM_B = "fixture-pushloop-002"; // gitleaks:allow
const IDEM_C = "fixture-pushloop-003"; // gitleaks:allow

const NOW = new Date("2026-05-05T12:00:00.000Z");

function makeRow(
  partial: Partial<DrainedOutboxRowShape> & {
    readonly id: number;
    readonly idempotencyKey: string;
  },
): DrainedOutboxRowShape {
  return {
    id: partial.id,
    table: partial.table ?? "routine_streaks",
    op: partial.op ?? ("increment" as SyncV2OpKind),
    row: partial.row ?? { delta: 1 },
    clientTs: partial.clientTs ?? "2026-05-05T11:59:00.000Z",
    idempotencyKey: partial.idempotencyKey,
    attempts: partial.attempts ?? 0,
    nextRetryAt: partial.nextRetryAt ?? null,
    lastError: partial.lastError ?? null,
    createdAt: partial.createdAt ?? "2026-05-05T11:58:00.000Z",
  };
}

function makeDeps(overrides: Partial<SyncEnginePushDeps> = {}): {
  deps: SyncEnginePushDeps;
  drain: ReturnType<typeof vi.fn> & DrainSyncOpOutboxFn;
  push: ReturnType<typeof vi.fn> & SyncV2PushFn;
  markSuccess: ReturnType<typeof vi.fn> & MarkOutboxSuccessFn;
  markRetry: ReturnType<typeof vi.fn> & MarkOutboxRetryFn;
  markRejected: ReturnType<typeof vi.fn> & MarkOutboxRejectedFn;
  planRetry: ReturnType<typeof vi.fn> & PlanRetryFn;
  now: ReturnType<typeof vi.fn> & (() => Date);
} {
  const drain = vi.fn(async () => [] as readonly DrainedOutboxRowShape[]);
  const push = vi.fn(
    async () =>
      ({
        accepted: 0,
        last_op_id: 0,
        results: [],
      }) as SyncV2PushResponse,
  );
  const markSuccess = vi.fn(async () => {});
  const markRetry = vi.fn(async () => {});
  const markRejected = vi.fn(async () => {});
  const planRetry = vi.fn(
    (previousAttempts: number, _now: Date, lastError: string) => ({
      attempts: previousAttempts + 1,
      status: "pending" as const,
      nextRetryAt: "2026-05-05T12:01:00.000Z",
      lastError,
    }),
  );
  const now = vi.fn(() => NOW);

  const deps: SyncEnginePushDeps = {
    drain: overrides.drain ?? (drain as unknown as DrainSyncOpOutboxFn),
    push: overrides.push ?? (push as unknown as SyncV2PushFn),
    markSuccess:
      overrides.markSuccess ?? (markSuccess as unknown as MarkOutboxSuccessFn),
    markRetry:
      overrides.markRetry ?? (markRetry as unknown as MarkOutboxRetryFn),
    markRejected:
      overrides.markRejected ??
      (markRejected as unknown as MarkOutboxRejectedFn),
    planRetry: overrides.planRetry ?? (planRetry as unknown as PlanRetryFn),
    now: overrides.now ?? (now as unknown as () => Date),
    ...(overrides.jitterMs !== undefined
      ? { jitterMs: overrides.jitterMs }
      : {}),
    ...(overrides.isOnline !== undefined
      ? { isOnline: overrides.isOnline }
      : {}),
  };

  return {
    deps,
    drain: drain as ReturnType<typeof vi.fn> & DrainSyncOpOutboxFn,
    push: push as ReturnType<typeof vi.fn> & SyncV2PushFn,
    markSuccess: markSuccess as ReturnType<typeof vi.fn> & MarkOutboxSuccessFn,
    markRetry: markRetry as ReturnType<typeof vi.fn> & MarkOutboxRetryFn,
    markRejected: markRejected as ReturnType<typeof vi.fn> &
      MarkOutboxRejectedFn,
    planRetry: planRetry as ReturnType<typeof vi.fn> & PlanRetryFn,
    now: now as ReturnType<typeof vi.fn> & (() => Date),
  };
}

describe("runSyncEnginePushOnce — offline guard", () => {
  // Регресія аудиту шару даних 2026-08-05: без гарда кожен тик без мережі
  // (планувальник ~30 с) зараховував невдалу спробу КОЖНОМУ рядку батча,
  // і за 10-15 хвилин офлайну вся черга ставала `dead_letter`, яку оживляє
  // лише ручний тап. Літак / метро / дача = мовчазна втрата черги.
  it("is a no-op when offline: no drain, no push, no attempt burned", async () => {
    const { deps, drain, push, markRetry, planRetry } = makeDeps({
      isOnline: () => false,
    });

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({ drained: 0, pushed: 0, retried: 0, rejected: 0 });
    // Гард стоїть ПЕРЕД drain — черги не торкаємось узагалі.
    expect(drain).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    // Найголовніше: жодної спроби не витрачено.
    expect(planRetry).not.toHaveBeenCalled();
    expect(markRetry).not.toHaveBeenCalled();
  });

  it("runs normally when online", async () => {
    const { deps, drain, push } = makeDeps({ isOnline: () => true });
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(drain).toHaveBeenCalled();
    expect(push).toHaveBeenCalled();
  });

  it("runs normally when the probe is omitted (pre-guard behaviour)", async () => {
    const { deps, drain, push } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(drain).toHaveBeenCalled();
    expect(push).toHaveBeenCalled();
  });
});

describe("runSyncEnginePushOnce — empty drain short-circuits", () => {
  it("returns zeros without calling push or any lifecycle helper", async () => {
    const { deps, drain, push, markSuccess, markRetry, markRejected } =
      makeDeps();
    drain.mockResolvedValueOnce([]);

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({
      drained: 0,
      pushed: 0,
      retried: 0,
      rejected: 0,
    });
    expect(push).not.toHaveBeenCalled();
    expect(markSuccess).not.toHaveBeenCalled();
    expect(markRetry).not.toHaveBeenCalled();
    expect(markRejected).not.toHaveBeenCalled();
  });

  it("forwards the pinned clock and limit verbatim to drain", async () => {
    const { deps, drain } = makeDeps();
    drain.mockResolvedValueOnce([]);

    await runSyncEnginePushOnce(deps, { limit: 17 });

    expect(drain).toHaveBeenCalledTimes(1);
    expect(drain).toHaveBeenCalledWith({ limit: 17, now: NOW });
  });
});

describe("runSyncEnginePushOnce — happy path: applied + duplicate", () => {
  it("DELETEs each acknowledged row exactly once", async () => {
    const { deps, drain, push, markSuccess, markRetry, markRejected } =
      makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A }),
      makeRow({ id: 2, idempotencyKey: IDEM_B }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 2,
      last_op_id: 99,
      results: [
        { idempotency_key: IDEM_A, status: "applied" },
        { idempotency_key: IDEM_B, status: "duplicate" },
      ],
    });

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({
      drained: 2,
      pushed: 2,
      retried: 0,
      rejected: 0,
    });
    expect(markSuccess).toHaveBeenCalledTimes(2);
    expect(markSuccess).toHaveBeenNthCalledWith(1, 1);
    expect(markSuccess).toHaveBeenNthCalledWith(2, 2);
    expect(markRetry).not.toHaveBeenCalled();
    expect(markRejected).not.toHaveBeenCalled();
  });

  it("forwards the camelCase→snake_case wire shape verbatim", async () => {
    const { deps, drain, push } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({
        id: 7,
        idempotencyKey: IDEM_A,
        table: "routine_streaks",
        op: "increment" as SyncV2OpKind,
        row: { delta: -3 },
        clientTs: "2026-05-05T11:30:00.000Z",
      }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 1,
      results: [{ idempotency_key: IDEM_A, status: "applied" }],
    });

    await runSyncEnginePushOnce(deps, { limit: 50 });

    expect(push).toHaveBeenCalledTimes(1);
    const [opsArg, optionsArg] = push.mock.calls[0]!;
    expect(opsArg).toEqual([
      {
        table: "routine_streaks",
        op: "increment",
        row: { delta: -3 },
        client_ts: "2026-05-05T11:30:00.000Z",
        idempotency_key: IDEM_A,
      },
    ]);
    // No originDeviceId → push is called with `undefined` opts.
    expect(optionsArg).toBeUndefined();
  });

  it("threads `originDeviceId` into push opts when present", async () => {
    const { deps, drain, push } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 1,
      results: [{ idempotency_key: IDEM_A, status: "applied" }],
    });

    await runSyncEnginePushOnce(deps, {
      limit: 50,
      originDeviceId: "device-abc",
    });

    expect(push.mock.calls[0]![1]).toEqual({ originDeviceId: "device-abc" });
  });
});

describe("runSyncEnginePushOnce — terminal reject path", () => {
  it("UPDATEs status='rejected' with the server-provided reason", async () => {
    const { deps, drain, push, markSuccess, markRetry, markRejected } =
      makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 5, idempotencyKey: IDEM_A })]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        {
          idempotency_key: IDEM_A,
          status: "rejected",
          reason: "op_not_supported",
        },
      ],
    });

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({
      drained: 1,
      pushed: 0,
      retried: 0,
      rejected: 1,
    });
    expect(markRejected).toHaveBeenCalledTimes(1);
    // Третій аргумент — метадані для обсервабіліті: без них у Sentry
    // видно причину відмови й не видно, ЩО саме відхилено.
    expect(markRejected).toHaveBeenCalledWith(5, "op_not_supported", {
      table: "routine_streaks",
      op: "increment",
    });
    expect(markSuccess).not.toHaveBeenCalled();
    expect(markRetry).not.toHaveBeenCalled();
  });

  it("falls back to 'unspecified' when reason is missing or empty", async () => {
    const { deps, drain, push, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A }),
      makeRow({ id: 2, idempotencyKey: IDEM_B }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        { idempotency_key: IDEM_A, status: "rejected" },
        { idempotency_key: IDEM_B, status: "rejected", reason: "" },
      ],
    });

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRejected).toHaveBeenCalledTimes(2);
    expect(markRejected).toHaveBeenNthCalledWith(1, 1, "unspecified", {
      table: "routine_streaks",
      op: "increment",
    });
    expect(markRejected).toHaveBeenNthCalledWith(2, 2, "unspecified", {
      table: "routine_streaks",
      op: "increment",
    });
  });
});

describe("runSyncEnginePushOnce — transport failure (whole batch retry)", () => {
  it("UPDATEs every drained row with a planRetry plan keyed on `network`", async () => {
    const {
      deps,
      drain,
      push,
      markSuccess,
      markRetry,
      markRejected,
      planRetry,
    } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 10, idempotencyKey: IDEM_A, attempts: 0 }),
      makeRow({ id: 11, idempotencyKey: IDEM_B, attempts: 1 }),
    ]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "network",
        message: "fetch failed",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({
      drained: 2,
      pushed: 0,
      retried: 2,
      rejected: 0,
    });
    expect(planRetry).toHaveBeenCalledTimes(2);
    expect(planRetry).toHaveBeenNthCalledWith(1, 0, NOW, "network");
    expect(planRetry).toHaveBeenNthCalledWith(2, 1, NOW, "network");
    expect(markRetry).toHaveBeenCalledTimes(2);
    // The plan returned by the stub has `attempts = previous + 1`,
    // status='pending', and a fixed nextRetryAt — the test pins the
    // shape passes through to markRetry verbatim.
    expect(markRetry).toHaveBeenNthCalledWith(1, 10, {
      attempts: 1,
      status: "pending",
      nextRetryAt: "2026-05-05T12:01:00.000Z",
      lastError: "network",
    });
    expect(markRetry).toHaveBeenNthCalledWith(2, 11, {
      attempts: 2,
      status: "pending",
      nextRetryAt: "2026-05-05T12:01:00.000Z",
      lastError: "network",
    });
    expect(markSuccess).not.toHaveBeenCalled();
    expect(markRejected).not.toHaveBeenCalled();
  });

  it("threads a `dead_letter` plan from planRetry through unchanged", async () => {
    // planRetry is the single source of truth for the dead-letter
    // flip (PR #042e-prep). The orchestrator must not second-guess
    // its decision — pass the plan to markRetry verbatim.
    const deadPlan: SyncOpRetryPlanShape = {
      attempts: 5,
      status: "dead_letter",
      nextRetryAt: null,
      lastError: "network",
    };
    const planRetry = vi.fn(() => deadPlan);
    const { deps, drain, push, markRetry } = makeDeps({
      planRetry: planRetry as unknown as PlanRetryFn,
    });
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, attempts: 4 }),
    ]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "network",
        message: "fetch failed",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRetry).toHaveBeenCalledTimes(1);
    expect(markRetry).toHaveBeenCalledWith(1, deadPlan);
  });

  it("classifies HTTP 503 as `http_503`", async () => {
    const { deps, drain, push, planRetry } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "http",
        status: 503,
        message: "service unavailable",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledWith(0, NOW, "http_503");
  });

  it("classifies HTTP 401 as `http_401` (transient — re-auth out of band)", async () => {
    const { deps, drain, push, planRetry } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "http",
        status: 401,
        message: "unauthorised",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledWith(0, NOW, "http_401");
  });

  it("classifies an unknown thrown value as `unknown`", async () => {
    const { deps, drain, push, planRetry } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(new TypeError("boom"));

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledWith(0, NOW, "unknown");
  });
});

describe("runSyncEnginePushOnce — 429 / 503 не палять спроби (rel-08)", () => {
  function httpError(status: number, retryAfterMs?: number): ApiError {
    return new ApiError({
      kind: "http",
      status,
      message: `HTTP ${status}`,
      url: "https://api.example.com/api/v2/sync/push",
      retryAfterMs,
    });
  }

  it("429 з Retry-After: attempts не зростає, next_retry_at >= now + Retry-After", async () => {
    const { deps, drain, push, markRetry, markRejected, planRetry } =
      makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, attempts: 4 }),
      makeRow({ id: 2, idempotencyKey: IDEM_B, attempts: 9 }),
    ]);
    push.mockRejectedValueOnce(httpError(429, 30_000));

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({
      drained: 2,
      pushed: 0,
      retried: 2,
      rejected: 0,
    });
    expect(markRejected).not.toHaveBeenCalled();
    expect(planRetry).not.toHaveBeenCalled();
    expect(markRetry).toHaveBeenCalledTimes(2);
    const expectedAt = new Date(NOW.getTime() + 30_000).toISOString();
    expect(markRetry).toHaveBeenNthCalledWith(1, 1, {
      attempts: 4,
      status: "pending",
      nextRetryAt: expectedAt,
      lastError: "http_429",
    });
    // Рядок на межі dead_letter (9 з 10) тротлінг у dead_letter не штовхає.
    expect(markRetry).toHaveBeenNthCalledWith(2, 2, {
      attempts: 9,
      status: "pending",
      nextRetryAt: expectedAt,
      lastError: "http_429",
    });
  });

  it("503 без Retry-After: звичайний backoff, але attempts незмінний", async () => {
    const { deps, drain, push, markRetry, planRetry } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, attempts: 3 }),
    ]);
    push.mockRejectedValueOnce(httpError(503));

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledWith(3, NOW, "http_503");
    // planRetry-стаб збільшує attempts до 4 — throttled-план мусить його скинути.
    expect(markRetry).toHaveBeenCalledWith(1, {
      attempts: 3,
      status: "pending",
      nextRetryAt: "2026-05-05T12:01:00.000Z",
      lastError: "http_503",
    });
  });

  it("503 без Retry-After на межі dead_letter: рядок лишається pending з backoff", async () => {
    const deadLetterPlan: SyncOpRetryPlanShape = {
      attempts: 10,
      status: "dead_letter",
      nextRetryAt: null,
      lastError: "http_503",
    };
    const planRetry = vi.fn((previousAttempts: number) =>
      previousAttempts >= 9
        ? deadLetterPlan
        : {
            attempts: previousAttempts + 1,
            status: "pending" as const,
            nextRetryAt: "2026-05-05T12:00:01.000Z",
            lastError: "http_503",
          },
    );
    const { deps, drain, push, markRetry } = makeDeps({
      planRetry: planRetry as unknown as PlanRetryFn,
    });
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, attempts: 9 }),
    ]);
    push.mockRejectedValueOnce(httpError(503));

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRetry).toHaveBeenCalledWith(1, {
      attempts: 9,
      status: "pending",
      nextRetryAt: "2026-05-05T12:00:01.000Z",
      lastError: "http_503",
    });
  });

  it("Retry-After обмежений стелею 5 хв і отримує джитер", async () => {
    const { deps, drain, push, markRetry } = makeDeps({ jitterMs: () => 100 });
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(httpError(429, 24 * 60 * 60 * 1_000));

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRetry).toHaveBeenCalledWith(1, {
      attempts: 0,
      status: "pending",
      nextRetryAt: new Date(NOW.getTime() + 300_000 + 100).toISOString(),
      lastError: "http_429",
    });
  });

  it("інші 5xx і мережеві збої далі інкрементують attempts через planRetry", async () => {
    const { deps, drain, push, markRetry } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, attempts: 2 }),
    ]);
    push.mockRejectedValueOnce(httpError(500));

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRetry).toHaveBeenCalledWith(1, {
      attempts: 3,
      status: "pending",
      nextRetryAt: "2026-05-05T12:01:00.000Z",
      lastError: "http_500",
    });
  });

  it("isThrottledPushFailure: лише ApiError http 429 / 503", () => {
    expect(isThrottledPushFailure(httpError(429))).toBe(true);
    expect(isThrottledPushFailure(httpError(503))).toBe(true);
    expect(isThrottledPushFailure(httpError(500))).toBe(false);
    expect(isThrottledPushFailure(httpError(401))).toBe(false);
    expect(isThrottledPushFailure(new TypeError("boom"))).toBe(false);
  });
});

describe("runSyncEnginePushOnce — terminal HTTP classes (413 / 400 / 422)", () => {
  // Регресія: будь-який throw із `push` відправляв ВЕСЬ батч у markRetry.
  // Батч дренеться детерміновано (`ORDER BY id ASC`), тож 413 повторювався
  // на кожній спробі, і після SYNC_OP_MAX_ATTEMPTS = 10 усі рядки ставали
  // dead_letter — тиха втрата офлайн-записів.
  function httpError(status: number): ApiError {
    return new ApiError({
      kind: "http",
      status,
      message: `status ${status}`,
      url: "https://api.example.com/api/v2/sync/push",
    });
  }

  it.each([413, 400, 422])(
    "HTTP %i — ізолює обидва погані рядки перед markRejected",
    async (status) => {
      const {
        deps,
        drain,
        push,
        markSuccess,
        markRetry,
        markRejected,
        planRetry,
      } = makeDeps();
      drain.mockResolvedValueOnce([
        makeRow({ id: 10, idempotencyKey: IDEM_A, attempts: 0 }),
        makeRow({
          id: 11,
          idempotencyKey: IDEM_B,
          attempts: 3,
          table: "finyk_budgets",
          op: "insert" as SyncV2OpKind,
        }),
      ]);
      push.mockRejectedValue(httpError(status));

      const result = await runSyncEnginePushOnce(deps, { limit: 100 });

      expect(result).toEqual({
        drained: 2,
        pushed: 0,
        retried: 0,
        rejected: 2,
      });
      expect(markRetry).not.toHaveBeenCalled();
      expect(planRetry).not.toHaveBeenCalled();
      expect(markSuccess).not.toHaveBeenCalled();
      expect(push).toHaveBeenCalledTimes(3);
      expect(markRejected).toHaveBeenCalledTimes(2);
      // Причина — той самий стабільний лейбл, що й у `last_error`, тож
      // кардинальність лишається обмеженою, а в Sentry видно предмет.
      expect(markRejected).toHaveBeenNthCalledWith(1, 10, `http_${status}`, {
        table: "routine_streaks",
        op: "increment",
      });
      expect(markRejected).toHaveBeenNthCalledWith(2, 11, `http_${status}`, {
        table: "finyk_budgets",
        op: "insert",
      });
    },
  );

  it.each([401, 403])(
    "HTTP %i лишається транзієнтом — креденшали оновлюються поза рушієм",
    async (status) => {
      const { deps, drain, push, markRetry, markRejected, planRetry } =
        makeDeps();
      drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
      push.mockRejectedValueOnce(httpError(status));

      const result = await runSyncEnginePushOnce(deps, { limit: 100 });

      expect(result).toMatchObject({ retried: 1, rejected: 0 });
      expect(markRejected).not.toHaveBeenCalled();
      expect(markRetry).toHaveBeenCalledTimes(1);
      expect(planRetry).toHaveBeenCalledWith(0, NOW, `http_${status}`);
    },
  );

  it.each([500, 502, 503])("HTTP %i лишається транзієнтом", async (status) => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(httpError(status));

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toMatchObject({ retried: 1, rejected: 0 });
    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry).toHaveBeenCalledTimes(1);
  });

  it("транспортний збій (не HTTP) лишається транзієнтом", async () => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "network",
        message: "fetch failed",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toMatchObject({ retried: 1, rejected: 0 });
    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry).toHaveBeenCalledTimes(1);
  });

  it("не-ApiError throwable лишається транзієнтом", async () => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(new TypeError("boom"));

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toMatchObject({ retried: 1, rejected: 0 });
    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry).toHaveBeenCalledTimes(1);
  });
});

describe("isTerminalPushFailure — класифікатор", () => {
  it("термінальні лише 400 / 413 / 422 з kind='http'", () => {
    for (const status of [400, 413, 422]) {
      expect(
        isTerminalPushFailure(
          new ApiError({ kind: "http", status, message: "x", url: "u" }),
        ),
      ).toBe(true);
    }
    for (const status of [401, 403, 404, 409, 429, 500, 503]) {
      expect(
        isTerminalPushFailure(
          new ApiError({ kind: "http", status, message: "x", url: "u" }),
        ),
      ).toBe(false);
    }
  });

  it("не-http ApiError і чужі throwables — не термінальні", () => {
    expect(
      isTerminalPushFailure(
        new ApiError({ kind: "network", message: "x", url: "u" }),
      ),
    ).toBe(false);
    expect(
      isTerminalPushFailure(
        new ApiError({ kind: "aborted", message: "x", url: "u" }),
      ),
    ).toBe(false);
    expect(isTerminalPushFailure(new TypeError("boom"))).toBe(false);
    expect(isTerminalPushFailure("nope")).toBe(false);
    expect(isTerminalPushFailure(undefined)).toBe(false);
  });
});

describe("runSyncEnginePushOnce — mixed batch", () => {
  it("dispatches each row to its own lifecycle helper and counts correctly", async () => {
    const { deps, drain, push, markSuccess, markRetry, markRejected } =
      makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A }),
      makeRow({ id: 2, idempotencyKey: IDEM_B }),
      makeRow({ id: 3, idempotencyKey: IDEM_C }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 5,
      results: [
        { idempotency_key: IDEM_A, status: "applied" },
        {
          idempotency_key: IDEM_B,
          status: "rejected",
          reason: "tombstoned",
        },
        // No result for IDEM_C → row goes to retry with
        // `last_error="missing_result"`.
      ],
    });

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toEqual({
      drained: 3,
      pushed: 1,
      retried: 1,
      rejected: 1,
    });
    expect(markSuccess).toHaveBeenCalledTimes(1);
    expect(markSuccess).toHaveBeenCalledWith(1);
    expect(markRejected).toHaveBeenCalledTimes(1);
    expect(markRejected).toHaveBeenCalledWith(2, "tombstoned", {
      table: "routine_streaks",
      op: "increment",
    });
    expect(markRetry).toHaveBeenCalledTimes(1);
    const [retriedId, retriedPlan] = markRetry.mock.calls[0]!;
    expect(retriedId).toBe(3);
    expect(retriedPlan.lastError).toBe("missing_result");
  });

  it("retries on an unknown forward-compat status with a labelled error", async () => {
    const { deps, drain, push, planRetry, markRetry } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        // Cast through `unknown` to bypass the union narrowing — the
        // orchestrator must still dispatch sanely to retry.
        { idempotency_key: IDEM_A, status: "future_status" } as unknown as {
          idempotency_key: string;
          status: "applied" | "duplicate" | "rejected";
        },
      ],
    });

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledWith(
      0,
      NOW,
      "unknown_status:future_status",
    );
    expect(markRetry).toHaveBeenCalledTimes(1);
  });
});

describe("runSyncEnginePushOnce — server retry status (data-18)", () => {
  it("plans a retry when the server omits its reason", async () => {
    const { deps, drain, push, planRetry, markRetry, markRejected } =
      makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [{ idempotency_key: IDEM_A, status: "retry" }],
    });

    const result = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(result).toMatchObject({ retried: 1, rejected: 0 });
    expect(planRetry).toHaveBeenCalledWith(0, NOW, "server_retry:unspecified");
    expect(markRetry).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        attempts: 1,
        lastError: "server_retry:unspecified",
      }),
    );
    expect(markRejected).not.toHaveBeenCalled();
  });

  it("status=retry піднімає звичайний retry без rejected, з причиною в last_error", async () => {
    const { deps, drain, push, planRetry, markRetry, markRejected } =
      makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        {
          idempotency_key: IDEM_A,
          status: "retry",
          reason: "deadlock_detected",
        },
      ],
    });

    const out = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledWith(
      0,
      NOW,
      "server_retry:deadlock_detected",
    );
    expect(markRetry).toHaveBeenCalledTimes(1);
    expect(markRejected).not.toHaveBeenCalled();
    expect(out.retried).toBe(1);
    expect(out.rejected).toBe(0);
  });
});

describe("runSyncEnginePushOnce — fk_violation behind a held-back row", () => {
  it("ретраїть дочірній оп, якщо батько в тому ж тіку отримав retry", async () => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, table: "fizruk_workouts" }),
      makeRow({ id: 2, idempotencyKey: IDEM_B, table: "fizruk_workout_sets" }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        {
          idempotency_key: IDEM_A,
          status: "retry",
          reason: "deadlock_detected",
        },
        {
          idempotency_key: IDEM_B,
          status: "rejected",
          reason: "fk_violation",
        },
      ],
    });

    const out = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry.mock.calls.map((call) => call[0])).toEqual([1, 2]);
    expect(out.retried).toBe(2);
  });
});

describe("runSyncEnginePushOnce — старший рядок у dead_letter (аудит sync #6)", () => {
  it("fk_violation дочірнього опа йде в retry, коли старший рядок у dead_letter", async () => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([
      {
        ...makeRow({
          id: 5,
          idempotencyKey: IDEM_A,
          table: "fizruk_workout_sets",
        }),
        olderDeadLetter: true,
      },
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        { idempotency_key: IDEM_A, status: "rejected", reason: "fk_violation" },
      ],
    });

    const out = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry.mock.calls[0]![1]).toMatchObject({
      lastError: "server_retry:fk_violation",
    });
    expect(out.retried).toBe(1);
  });

  it("not_found на delete йде в retry, коли старший рядок у dead_letter", async () => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([
      {
        ...makeRow({ id: 5, idempotencyKey: IDEM_A, op: "delete" }),
        olderDeadLetter: true,
      },
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        { idempotency_key: IDEM_A, status: "rejected", reason: "not_found" },
      ],
    });

    const out = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry.mock.calls[0]![1]).toMatchObject({
      lastError: "server_retry:not_found",
    });
    expect(out.retried).toBe(1);
  });

  it("not_found на delete йде в retry, коли старший рядок цього тіку отримав retry", async () => {
    const { deps, drain, push, markRetry, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, op: "insert" }),
      makeRow({ id: 2, idempotencyKey: IDEM_B, op: "delete" }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        {
          idempotency_key: IDEM_A,
          status: "retry",
          reason: "deadlock_detected",
        },
        { idempotency_key: IDEM_B, status: "rejected", reason: "not_found" },
      ],
    });

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRejected).not.toHaveBeenCalled();
    expect(markRetry.mock.calls.map((call) => call[0])).toEqual([1, 2]);
  });

  it("без старшого незавершеного рядка not_found на delete і fk_violation відхиляються", async () => {
    const { deps, drain, push, markRejected } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, op: "delete" }),
      makeRow({ id: 2, idempotencyKey: IDEM_B }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        { idempotency_key: IDEM_A, status: "rejected", reason: "not_found" },
        { idempotency_key: IDEM_B, status: "rejected", reason: "fk_violation" },
      ],
    });

    const out = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(markRejected.mock.calls.map((call) => call[0])).toEqual([1, 2]);
    expect(out.rejected).toBe(2);
  });
});

describe("runSyncEnginePushOnce — retry/unknown_table (data-48)", () => {
  it("не палить спроби: attempts лишається, чекає 5 хв, не dead_letter", async () => {
    const { deps, drain, push, markRetry } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A, attempts: 9 }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 0,
      last_op_id: 0,
      results: [
        {
          idempotency_key: IDEM_A,
          status: "retry",
          reason: "unknown_table",
        },
      ],
    });

    const out = await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(out.retried).toBe(1);
    expect(markRetry).toHaveBeenCalledTimes(1);
    expect(markRetry.mock.calls[0]![1]).toMatchObject({
      attempts: 9,
      status: "pending",
      lastError: "server_retry:unknown_table",
      nextRetryAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString(),
    });
  });
});

describe("runSyncEnginePushOnce — clock invariants", () => {
  it("samples `now` exactly once per tick and threads it everywhere", async () => {
    const { deps, drain, push, planRetry, now } = makeDeps();
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A }),
      makeRow({ id: 2, idempotencyKey: IDEM_B }),
    ]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "network",
        message: "fetch failed",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(now).toHaveBeenCalledTimes(1);
    // drain receives the same `now` instance.
    expect(drain.mock.calls[0]![0]).toEqual({ limit: 100, now: NOW });
    // every planRetry call receives the same `now` instance.
    for (const call of planRetry.mock.calls) {
      expect(call[1]).toBe(NOW);
    }
  });
});

describe("mapDrainedRowToSyncV2PushOp — drift tripwire", () => {
  it("flattens camelCase → snake_case byte-aligned", () => {
    const row = makeRow({
      id: 7,
      idempotencyKey: IDEM_A,
      table: "routine_streaks",
      op: "increment" as SyncV2OpKind,
      row: { delta: 1 },
      clientTs: "2026-05-05T11:30:00.000Z",
    });

    const op: SyncV2PushOp = mapDrainedRowToSyncV2PushOp(row);

    expect(op).toEqual({
      table: "routine_streaks",
      op: "increment",
      row: { delta: 1 },
      client_ts: "2026-05-05T11:30:00.000Z",
      idempotency_key: IDEM_A,
    });
    // Drift-tripwire: confirm we did NOT thread local-only fields
    // (id / attempts / nextRetryAt / lastError / createdAt) into the
    // wire envelope. A regression here would leak DB internals.
    expect(Object.keys(op).sort()).toEqual([
      "client_ts",
      "idempotency_key",
      "op",
      "row",
      "table",
    ]);
  });

  it("passes `row` by reference (no copy / no key sort)", () => {
    const innerRow = { delta: 1, extra: "kept" };
    const row = makeRow({ id: 1, idempotencyKey: IDEM_A, row: innerRow });

    const op = mapDrainedRowToSyncV2PushOp(row);

    expect(op.row).toBe(innerRow);
  });

  it("supports each op kind without translation", () => {
    const kinds: ReadonlyArray<SyncV2OpKind> = [
      "insert",
      "update",
      "delete",
      "increment",
    ];
    for (const op of kinds) {
      const row = makeRow({ id: 1, idempotencyKey: IDEM_A, op });
      expect(mapDrainedRowToSyncV2PushOp(row).op).toBe(op);
    }
  });
});

describe("runSyncEnginePushOnce — jitter pass-through (T3 audit MEDIUM)", () => {
  it("does NOT pass a 4th arg to planRetry when deps.jitterMs is absent", async () => {
    // Pre-PR-#040 behaviour. Existing call-sites that omit jitterMs
    // must keep getting (attempts, now, lastError) — no trailing
    // `undefined`. Verifies the conditional in `callPlanRetry`.
    const { deps, drain, push, planRetry } = makeDeps();
    drain.mockResolvedValueOnce([makeRow({ id: 1, idempotencyKey: IDEM_A })]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "network",
        message: "fetch failed",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(planRetry).toHaveBeenCalledTimes(1);
    expect(planRetry.mock.calls[0]).toEqual([0, NOW, "network"]);
  });

  it("threads jitterMs() output into every planRetry call on transport failure", async () => {
    const jitterMs = vi.fn(() => 137);
    const { deps, drain, push, planRetry } = makeDeps({ jitterMs });
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A }),
      makeRow({ id: 2, idempotencyKey: IDEM_B, attempts: 3 }),
    ]);
    push.mockRejectedValueOnce(
      new ApiError({
        kind: "network",
        message: "fetch failed",
        url: "https://api.example.com/api/v2/sync/push",
      }),
    );

    await runSyncEnginePushOnce(deps, { limit: 100 });

    // jitterMs is sampled ONCE PER ROW — never cached across rows
    // within a tick. Two rows → two jitter samples.
    expect(jitterMs).toHaveBeenCalledTimes(2);
    expect(planRetry).toHaveBeenCalledTimes(2);
    expect(planRetry).toHaveBeenNthCalledWith(1, 0, NOW, "network", 137);
    expect(planRetry).toHaveBeenNthCalledWith(2, 3, NOW, "network", 137);
  });

  it("threads jitterMs() output on missing_result + unknown_status retries", async () => {
    const jitterMs = vi.fn(() => 42);
    const { deps, drain, push, planRetry } = makeDeps({ jitterMs });
    drain.mockResolvedValueOnce([
      makeRow({ id: 1, idempotencyKey: IDEM_A }),
      makeRow({ id: 2, idempotencyKey: IDEM_B }),
    ]);
    push.mockResolvedValueOnce({
      accepted: 2,
      last_op_id: 99,
      // Row A → server omits matching result (missing_result branch).
      // Row B → forward-compat unknown status.
      results: [
        {
          idempotency_key: IDEM_B,
          status: "newly_invented" as unknown as "applied",
        },
      ],
    });

    await runSyncEnginePushOnce(deps, { limit: 100 });

    expect(jitterMs).toHaveBeenCalledTimes(2);
    expect(planRetry).toHaveBeenCalledTimes(2);
    expect(planRetry).toHaveBeenNthCalledWith(1, 0, NOW, "missing_result", 42);
    expect(planRetry).toHaveBeenNthCalledWith(
      2,
      0,
      NOW,
      "unknown_status:newly_invented",
      42,
    );
  });
});

describe("describePushError — bucket scheme", () => {
  it("maps each ApiError kind to its stable bucket", () => {
    expect(
      describePushError(
        new ApiError({
          kind: "aborted",
          message: "aborted",
          url: "https://example.com",
        }),
      ),
    ).toBe("aborted");
    expect(
      describePushError(
        new ApiError({
          kind: "network",
          message: "fetch failed",
          url: "https://example.com",
        }),
      ),
    ).toBe("network");
    expect(
      describePushError(
        new ApiError({
          kind: "parse",
          message: "bad json",
          url: "https://example.com",
        }),
      ),
    ).toBe("parse");
  });

  it("includes the HTTP status code for `kind=http`", () => {
    expect(
      describePushError(
        new ApiError({
          kind: "http",
          status: 500,
          message: "boom",
          url: "https://example.com",
        }),
      ),
    ).toBe("http_500");
    expect(
      describePushError(
        new ApiError({
          kind: "http",
          status: 429,
          message: "too many",
          url: "https://example.com",
        }),
      ),
    ).toBe("http_429");
  });

  it("falls back to `http_5xx` for `kind=http` with no status (status=0)", () => {
    // ApiError init w/o `status` → instance `status === 0`. We never
    // emit `http_0` — it would be misleading. Bucket as a generic 5xx.
    expect(
      describePushError(
        new ApiError({
          kind: "http",
          message: "no status set",
          url: "https://example.com",
        }),
      ),
    ).toBe("http_5xx");
  });

  it("classifies non-ApiError throwables as `unknown`", () => {
    expect(describePushError(new TypeError("boom"))).toBe("unknown");
    expect(describePushError("string error")).toBe("unknown");
    expect(describePushError(undefined)).toBe("unknown");
    expect(describePushError({ message: "shaped, but not an ApiError" })).toBe(
      "unknown",
    );
  });
});
