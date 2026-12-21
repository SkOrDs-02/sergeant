/** @vitest-environment jsdom */
/** Status: Active */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as analytics from "../observability/analytics";
import { consumeEmailSignup, rememberEmailRequest } from "./signupAttribution";

describe("email signup attribution", () => {
  const now = Date.UTC(2026, 11, 21, 12);
  const createdAt = new Date(now - 150).toISOString();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  afterEach(() => {
    consumeEmailSignup(null, false);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it("records a pending reply separately and consumes a confirmed registration once", () => {
    const track = vi
      .spyOn(analytics, "trackEvent")
      .mockImplementation(() => {});
    rememberEmailRequest(now - 300, true);
    expect(track).toHaveBeenCalledExactlyOnceWith("signup_email_pending");
    expect(consumeEmailSignup(createdAt, true)).toBe(true);
    expect(consumeEmailSignup(createdAt, true)).toBe(false);
  });
  it.each([
    null,
    "bad",
    new Date(now - 400).toISOString(),
    new Date(now + 1).toISOString(),
  ])("rejects a missing or unrelated profile %s", (value) => {
    rememberEmailRequest(now - 300, true);
    expect(consumeEmailSignup(value, true)).toBe(false);
  });
  it("requires verification for a pending response and expires abandoned requests", () => {
    rememberEmailRequest(now - 300, true);
    expect(consumeEmailSignup(createdAt, false)).toBe(false);
    rememberEmailRequest(now - 300, true);
    vi.setSystemTime(now + 86_400_000);
    expect(consumeEmailSignup(createdAt, true)).toBe(false);
  });
});
