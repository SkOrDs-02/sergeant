/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@shared/api";

// Слід збою вкладень: без нього обрив на телефоні видно лише зі слів людини.

const { recognizeMock, trackMock, captureMock } = vi.hoisted(() => ({
  recognizeMock: vi.fn(),
  trackMock: vi.fn(),
  captureMock: vi.fn(),
}));

vi.mock("@shared/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  chatApi: { recognizeAttachments: recognizeMock },
  meApi: { getPreferences: async () => ({ healthDataConsent: true }) },
}));
vi.mock("../../../observability/analytics", () => ({ trackEvent: trackMock }));
vi.mock("../../../observability/sentry", () => ({
  captureExceptionWhenReady: captureMock,
}));

import { runAttachmentPhase } from "./attachmentPhase";

const run = () =>
  runAttachmentPhase({
    files: [new File(["x"], "shot.png", { type: "image/png" })],
    text: "",
    userMsgId: "u1",
    setMessages: vi.fn(),
    signal: new AbortController().signal,
  });

const failWith = (init: { kind: "network" | "http"; status?: number }) =>
  recognizeMock.mockRejectedValue(
    new ApiError({
      message: "Load failed",
      url: "/api/chat/attachments/recognize",
      ...init,
    }),
  );

beforeEach(() => {
  recognizeMock.mockReset();
  trackMock.mockReset();
  captureMock.mockReset();
});

describe("runAttachmentPhase: слід збою", () => {
  it("обрив іде в аналітику й Sentry з розмірами, без імен файлів", async () => {
    recognizeMock.mockImplementation(async () => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
      throw new ApiError({
        kind: "network",
        message: "Load failed",
        url: "/api/chat/attachments/recognize",
      });
    });
    await run();
    expect(trackMock).toHaveBeenCalledWith("hubchat_error", {
      kind: "network",
    });
    expect(captureMock).toHaveBeenCalledTimes(1);
    expect(captureMock.mock.calls[0]![1]).toMatchObject({
      tags: { "attachments.kind": "network", "attachments.hidden": true },
      extra: { files: 1 },
    });
    expect(JSON.stringify(captureMock.mock.calls[0])).not.toContain("shot.png");
  });

  it("5xx іде в Sentry, а відмова 4xx лише в аналітику", async () => {
    failWith({ kind: "http", status: 502 });
    await run();
    expect(captureMock).toHaveBeenCalledTimes(1);
    failWith({ kind: "http", status: 429 });
    await run();
    expect(captureMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenLastCalledWith("hubchat_error", {
      kind: "http",
      status: 429,
    });
  });
});
