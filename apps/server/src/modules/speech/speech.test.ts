/**
 * `POST /api/speech` на справжньому `http.createServer` + Express: форма
 * відповіді, порядок «стеля до апстріму», повернення резерву і скасування
 * платного виклику при розриві зʼєднання (той самий клас, що rel-17 у
 * `transcribe.clientAbort.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";

const {
  providerState,
  synthMock,
  assertCapMock,
  releaseMock,
  settleMock,
  warnMock,
  traceMock,
} = vi.hoisted(() => ({
  traceMock: vi.fn(),
  providerState: {
    configured: true,
    contentType: "audio/mpeg",
    requested: undefined as string | undefined,
  },
  synthMock: vi.fn(),
  assertCapMock: vi.fn(),
  releaseMock: vi.fn(),
  settleMock: vi.fn(),
  warnMock: vi.fn(),
}));

vi.mock("./provider.js", () => ({
  resolveSpeechProvider: (requested?: string) => {
    providerState.requested = requested;
    return providerState.configured
      ? {
          id: "elevenlabs",
          model: "eleven_flash_v2_5",
          contentType: providerState.contentType,
          synthesize: synthMock,
        }
      : null;
  },
}));
vi.mock("./trace.js", () => ({ recordSpeechTrace: traceMock }));
vi.mock("./usdCap.js", () => ({
  estimateSpeechUsdMicros: (chars: number) => chars * 40,
  assertSpeechUsdCap: assertCapMock,
  releaseSpeechUsdReservation: releaseMock,
  settleSpeechUsdReservation: settleMock,
}));
vi.mock("../../obs/logger.js", () => ({
  logger: { info: vi.fn(), warn: warnMock, error: vi.fn(), debug: vi.fn() },
}));

import { SpeechUpstreamError } from "../../lib/speechUpstreamError.js";
import { AppError } from "../../obs/errors.js";
import speechHandler from "./speech.js";

const SECRET_TEXT = "Витрачено 1 250 грн, вага 72,4 кг";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let server: http.Server | undefined;

async function startServer(): Promise<number> {
  const app = express();
  app.use(express.json());
  app.post("/api/speech", (req, res, next) => {
    speechHandler(req, res).catch(next);
  });
  app.use(
    (
      err: { status?: number; code?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(err.status ?? 500).json({ code: err.code ?? "INTERNAL" });
    },
  );
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

async function post(port: number, body: unknown): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/api/speech`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  providerState.configured = true;
  synthMock.mockReset();
  assertCapMock.mockReset().mockResolvedValue({ cap_micros: 250_000 });
  releaseMock.mockReset().mockResolvedValue(undefined);
  settleMock.mockReset();
  warnMock.mockReset();
});

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

describe("POST /api/speech", () => {
  it("тип аудіо у відповіді бере від провайдера (Gemini віддає wav)", async () => {
    providerState.contentType = "audio/wav";
    synthMock.mockResolvedValue(Buffer.from([1, 2]));
    const port = await startServer();
    try {
      const res = await post(port, { text: "Привіт" });
      expect(res.headers.get("content-type")).toBe("audio/wav");
    } finally {
      providerState.contentType = "audio/mpeg";
    }
  });

  it("віддає mp3 і фіксує резерв як витрату", async () => {
    synthMock.mockResolvedValue(Buffer.from([1, 2, 3, 4]));
    const port = await startServer();

    const res = await post(port, { text: `  ${SECRET_TEXT}  ` });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(traceMock).toHaveBeenCalledWith({
      provider: "elevenlabs",
      model: "eleven_flash_v2_5",
      chars: SECRET_TEXT.length,
      upstreamMs: expect.any(Number),
      outcome: "ok",
      audioBytes: 4,
      costMicrosEstimate: SECRET_TEXT.length * 40,
    });
    expect((await res.arrayBuffer()).byteLength).toBe(4);
    expect(synthMock).toHaveBeenCalledWith(
      SECRET_TEXT,
      expect.any(AbortSignal),
    );
    expect(assertCapMock.mock.calls[0]![2]).toBe("eleven_flash_v2_5");
    // Стеля рахує знаки того тексту, що пішов в апстрім.
    expect(assertCapMock.mock.calls[0]![1]).toBe(SECRET_TEXT.length);
    expect(settleMock).toHaveBeenCalledTimes(1);
    expect(releaseMock).not.toHaveBeenCalled();
  });

  it("без налаштованого провайдера віддає 503 і нічого не викликає", async () => {
    providerState.configured = false;
    const port = await startServer();

    const res = await post(port, { text: "привіт" });

    expect(res.status).toBe(503);
    const raw = await res.text();
    expect(JSON.parse(raw)).toMatchObject({ code: "SPEECH_UNAVAILABLE" });
    expect(raw).not.toMatch(/ELEVENLABS|OPENROUTER|SPEECH_PROVIDER/);
    expect(assertCapMock).not.toHaveBeenCalled();
    expect(synthMock).not.toHaveBeenCalled();
  });

  it("передає названого в запиті провайдера, невідомого відхиляє", async () => {
    synthMock.mockResolvedValue(Buffer.from([1]));
    const port = await startServer();

    expect((await post(port, { text: "привіт" })).status).toBe(200);
    expect(providerState.requested).toBeUndefined();

    await post(port, { text: "привіт", provider: "soniox" });
    expect(providerState.requested).toBe("soniox");

    const bad = await post(port, { text: "привіт", provider: "хтось" });
    expect(bad.status).toBe(400);
  });

  it("порожній текст це 400 до стелі й апстріму", async () => {
    const port = await startServer();
    const res = await post(port, { text: "   " });
    expect(res.status).toBe(400);
    expect(assertCapMock).not.toHaveBeenCalled();
    expect(synthMock).not.toHaveBeenCalled();
  });

  it("стеля вичерпана: апстрім не викликано", async () => {
    assertCapMock.mockRejectedValue(
      new AppError("стеля", { status: 402, code: "SPEECH_USD_CAP" }),
    );
    const port = await startServer();

    const res = await post(port, { text: "привіт" });

    expect(res.status).toBe(402);
    expect(((await res.json()) as { code: string }).code).toBe(
      "SPEECH_USD_CAP",
    );
    expect(synthMock).not.toHaveBeenCalled();
  });

  it("відмова апстріму віддає статус провайдера і його пояснення", async () => {
    synthMock.mockRejectedValue(
      new SpeechUpstreamError("OpenRouter TTS повернув 404", 502, "error", {
        status: 404,
        detail: "No endpoints found",
      }),
    );
    const port = await startServer();

    const res = await post(port, { text: SECRET_TEXT });

    expect(res.status).toBe(502);
    const raw = await res.text();
    expect(JSON.parse(raw)).toMatchObject({
      code: "SPEECH_UPSTREAM_FAILED",
      upstreamStatus: 404,
      detail: "No endpoints found",
    });
    expect(raw).not.toContain("1 250");
  });

  it("відмова апстріму повертає резерв і не світить текст ні в тілі, ні в логах", async () => {
    synthMock.mockRejectedValue(
      new SpeechUpstreamError("ElevenLabs повернув 500", 502, "upstream_error"),
    );
    const port = await startServer();

    const res = await post(port, { text: SECRET_TEXT });

    expect(res.status).toBe(502);
    const raw = await res.text();
    expect(JSON.parse(raw)).toMatchObject({
      code: "SPEECH_UPSTREAM_FAILED",
      outcome: "upstream_error",
    });
    expect(raw).not.toContain("1 250");
    expect(releaseMock).toHaveBeenCalledTimes(1);
    expect(settleMock).not.toHaveBeenCalled();
    expect(JSON.stringify(warnMock.mock.calls)).not.toContain("1 250");
    expect(warnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "speech_upstream_failed",
        chars: SECRET_TEXT.length,
      }),
    );
  });

  it("розрив зʼєднання клієнтом скасовує виклик апстріму і повертає резерв", async () => {
    let upstreamSignal: AbortSignal | undefined;
    synthMock.mockImplementation(
      (_text: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          upstreamSignal = signal;
          signal.addEventListener("abort", () =>
            reject(new SpeechUpstreamError("timeout", 504, "timeout")),
          );
        }),
    );
    const port = await startServer();
    const payload = JSON.stringify({ text: "привіт" });
    const clientReq = http.request({
      host: "127.0.0.1",
      port,
      path: "/api/speech",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload),
      },
    });
    clientReq.on("error", () => {
      /* очікуваний ECONNRESET після destroy() */
    });
    clientReq.end(payload);

    const deadline = Date.now() + 3000;
    while (!upstreamSignal && Date.now() < deadline) await sleep(10);
    expect(upstreamSignal?.aborted).toBe(false);

    clientReq.destroy();
    await sleep(150);

    expect(upstreamSignal?.aborted).toBe(true);
    expect(releaseMock).toHaveBeenCalledTimes(1);
  });
});
