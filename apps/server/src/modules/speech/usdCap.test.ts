import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";

const { queryMock, warnMock, capIncMock, securityMock, envMock } = vi.hoisted(
  () => ({
    queryMock: vi.fn(),
    warnMock: vi.fn(),
    capIncMock: vi.fn(),
    securityMock: vi.fn(),
    envMock: { SPEECH_USD_CAP_DAILY_MICROS: 250_000 },
  }),
);

vi.mock("../../db.js", () => ({
  withSubjectContext: (_subject: string, fn: (db: unknown) => unknown) =>
    fn({ query: queryMock }),
}));
vi.mock("../../env/env.js", () => ({ env: envMock }));
vi.mock("../../obs/logger.js", () => ({
  logger: { info: vi.fn(), warn: warnMock, error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../obs/metrics.js", () => ({
  speechUsdCapEventsTotal: { inc: capIncMock },
}));
vi.mock("../../obs/securityEvents.js", () => ({
  emitSecurityEvent: securityMock,
}));

import { AppError } from "../../obs/errors.js";
import {
  __testing,
  assertSpeechUsdCap,
  releaseSpeechUsdReservation,
  settleSpeechUsdReservation,
} from "./usdCap.js";

const MODEL = "eleven_flash_v2_5";

function makeReq(userId: string | null = "user-1"): Request {
  return (userId ? { user: { id: userId } } : {}) as unknown as Request;
}

beforeEach(() => {
  queryMock.mockReset();
  warnMock.mockReset();
  capIncMock.mockReset();
  securityMock.mockReset();
  envMock.SPEECH_USD_CAP_DAILY_MICROS = 250_000;
});

describe("тариф і стеля", () => {
  it("Flash і Gemini 40 мікродоларів за знак, Multilingual v2 80, невідома модель за дорожчим", () => {
    expect(__testing.estimateMicros(300, MODEL)).toBe(12_000);
    expect(
      __testing.estimateMicros(300, "google/gemini-3.1-flash-tts-preview"),
    ).toBe(12_000);
    expect(__testing.estimateMicros(300, "tts-rt-v2")).toBe(4500);
    expect(__testing.estimateMicros(300, "eleven_multilingual_v2")).toBe(
      24_000,
    );
    expect(__testing.estimateMicros(300, "щось-нове")).toBe(24_000);
    expect(__testing.estimateMicros(0, MODEL)).toBe(0);
  });

  it("стеля береться з env, відʼємне значення це 0", () => {
    expect(__testing.dailyCapMicros()).toBe(250_000);
    envMock.SPEECH_USD_CAP_DAILY_MICROS = -5;
    expect(__testing.dailyCapMicros()).toBe(0);
  });
});

describe("assertSpeechUsdCap", () => {
  it("резервує оцінку атомарним UPSERT під бакетом speech:<model>", async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ usd_micros: "12000" }] });

    const out = await assertSpeechUsdCap(makeReq(), 300, MODEL);

    expect(out).toMatchObject({ spent_micros: 12_000 });
    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain("WHERE t.usd_micros + EXCLUDED.usd_micros <= $6");
    expect(params).toEqual([
      "u:user-1",
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      "speech:eleven_flash_v2_5",
      "speech",
      12_000,
      250_000,
    ]);
  });

  it("стеля: UPSERT нічого не повернув, кидає 402 SPEECH_USD_CAP", async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ usd_micros: "248000" }] });

    const err = await assertSpeechUsdCap(makeReq(), 300, MODEL).catch(
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 402, code: "SPEECH_USD_CAP" });
    expect(capIncMock).toHaveBeenCalledWith({ outcome: "cap_hit" });
    expect(securityMock).toHaveBeenCalledWith(
      expect.objectContaining({ event: "speech_usd_cap_hit" }),
    );
    expect(warnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "speech.usd_cap_hit",
        spent_micros: 248_000,
      }),
    );
  });

  it("текст, дорожчий за всю стелю, відсікається без резервування", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    // 6251 знак × 40 = 250 040 > 250 000
    await expect(
      assertSpeechUsdCap(makeReq(), 6251, MODEL),
    ).rejects.toMatchObject({ status: 402 });

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls[0]![0]).toContain("SELECT usd_micros");
  });

  it("база недоступна: fail-open з лічильником", async () => {
    queryMock.mockRejectedValueOnce(new Error("db down"));

    const out = await assertSpeechUsdCap(makeReq(), 300, MODEL);

    expect(out).toMatchObject({ reason: "store_unavailable" });
    expect(capIncMock).toHaveBeenCalledWith({ outcome: "store_unavailable" });
  });

  it("стеля 0 вимикає перевірку", async () => {
    envMock.SPEECH_USD_CAP_DAILY_MICROS = 0;
    await assertSpeechUsdCap(makeReq(), 300, MODEL);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe("резерв після виклику апстріму", () => {
  it("відмова апстріму повертає резерв, повторний виклик нічого не робить", async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ usd_micros: "12000" }] });
    const req = makeReq();
    await assertSpeechUsdCap(req, 300, MODEL);
    queryMock.mockResolvedValue({ rows: [] });

    await releaseSpeechUsdReservation(req);
    await releaseSpeechUsdReservation(req);

    expect(queryMock).toHaveBeenCalledTimes(2);
    const [sql, params] = queryMock.mock.calls[1]!;
    expect(sql).toContain("GREATEST(0, usd_micros - $5)");
    expect(params[4]).toBe(12_000);
  });

  it("після успіху резерв лишається витратою", async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ usd_micros: "12000" }] });
    const req = makeReq();
    await assertSpeechUsdCap(req, 300, MODEL);

    settleSpeechUsdReservation(req);
    await releaseSpeechUsdReservation(req);

    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});
