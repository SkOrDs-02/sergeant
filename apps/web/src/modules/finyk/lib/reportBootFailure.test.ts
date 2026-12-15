import { describe, it, expect, beforeEach, vi } from "vitest";

const capture = vi.fn();
vi.mock("../../../core/observability/sentry.js", () => ({
  captureExceptionWhenReady: (...a: unknown[]) => capture(...a),
}));

import {
  reportFinykBootFailure,
  __resetFinykBootFailureReportsForTests,
} from "./reportBootFailure";

beforeEach(() => {
  capture.mockClear();
  __resetFinykBootFailureReportsForTests();
});

describe("reportFinykBootFailure", () => {
  it("шле подію з тегом виду буту й імені помилки", () => {
    const err = new DOMException("busy", "InvalidStateError");
    reportFinykBootFailure("mono-mirror", err);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0]?.[1]).toMatchObject({
      level: "warning",
      tags: {
        "finyk.boot.failed": "mono-mirror",
        "finyk.boot.error_name": "InvalidStateError",
      },
    });
  });

  // Бут повторюється на кожному фокусі: стійкий збій не має засипати Sentry.
  it("одна подія на вид буту за життя сторінки", () => {
    reportFinykBootFailure("sqlite-read", new Error("a"));
    reportFinykBootFailure("sqlite-read", new Error("b"));
    reportFinykBootFailure("mono-mirror", new Error("c"));
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("не-Error загортає в Error", () => {
    reportFinykBootFailure("sqlite-read", "boom");
    expect(capture.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(capture.mock.calls[0]?.[1]).toMatchObject({
      tags: { "finyk.boot.error_name": "unknown" },
    });
  });
});
