// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@sergeant/api-client";

import { cancelAiRequest } from "../lib/aiRequestControl";
import { isAbortError, useAiRequestSlot } from "./useAiRequestSlot";

describe("useAiRequestSlot — скасування обриває мережу", () => {
  it("cancel абортить signal живого запиту і гасить busy", () => {
    const onBusy = vi.fn();
    const { result } = renderHook(() => useAiRequestSlot("dayPlan", onBusy));
    let token = 0;
    act(() => {
      token = result.current.begin();
    });
    const signal = result.current.signal();
    expect(signal?.aborted).toBe(false);

    act(() => cancelAiRequest("dayPlan"));

    expect(signal?.aborted).toBe(true);
    expect(result.current.isCurrent(token)).toBe(false);
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it("release не абортить сигнал завершеного запиту, а новий запит має свій", () => {
    const { result } = renderHook(() => useAiRequestSlot("photo", vi.fn()));
    let t1 = 0;
    act(() => {
      t1 = result.current.begin();
    });
    const s1 = result.current.signal();
    act(() => result.current.release(t1));
    act(() => {
      result.current.begin();
    });
    const s2 = result.current.signal();
    expect(s2).not.toBe(s1);
    expect(s1?.aborted).toBe(false);
  });
});

describe("isAbortError", () => {
  it("розпізнає ApiError aborted і DOMException AbortError, але не решту", () => {
    expect(
      isAbortError(new ApiError({ kind: "aborted", message: "x", url: "/a" })),
    ).toBe(true);
    expect(isAbortError(new DOMException("x", "AbortError"))).toBe(true);
    expect(
      isAbortError(new ApiError({ kind: "network", message: "x", url: "/a" })),
    ).toBe(false);
    expect(isAbortError(new Error("x"))).toBe(false);
  });
});
