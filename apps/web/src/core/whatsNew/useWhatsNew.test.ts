/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWhatsNew, __resetWhatsNewSessionForTesting } from "./useWhatsNew";
import { RELEASES } from "./releases";
import { WHATS_NEW_LAST_SEEN_KEY } from "./storage";

const trackEventMock = vi.fn();

vi.mock("../observability/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../observability/analytics")>()),
  trackEvent: (...args: unknown[]) => trackEventMock(...args),
}));

const latest = RELEASES[0];
if (!latest) throw new Error("releases.ts must export at least one entry");

const eventsNamed = (name: string) =>
  trackEventMock.mock.calls.filter(([n]) => n === name);

describe("useWhatsNew", () => {
  beforeEach(() => {
    localStorage.clear();
    trackEventMock.mockClear();
    __resetWhatsNewSessionForTesting();
    vi.useFakeTimers({ now: Date.parse(`${latest.date}T10:00:00Z`) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("мовчить, поки вимкнений", () => {
    const { result } = renderHook(() => useWhatsNew({ enabled: false }));
    expect(result.current.release).toBeNull();
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it("пропонує випуск, але сам аркуш не відкриває", () => {
    const { result } = renderHook(() => useWhatsNew({ enabled: true }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.release?.id).toBe(latest.id);
    expect(result.current.open).toBe(false);
  });

  it("рахує показ рядка раз за сесію", () => {
    renderHook(() => useWhatsNew({ enabled: true })).unmount();
    renderHook(() => useWhatsNew({ enabled: true }));
    expect(eventsNamed("whats_new_shown")).toEqual([
      ["whats_new_shown", { id: latest.id, release_date: latest.date }],
    ]);
  });

  it("відкритий випуск ще не прочитаний, закритий зникає назавжди", () => {
    const { result, unmount } = renderHook(() =>
      useWhatsNew({ enabled: true }),
    );
    act(() => result.current.show());
    expect(result.current.open).toBe(true);
    expect(result.current.release?.id).toBe(latest.id);
    expect(localStorage.getItem(WHATS_NEW_LAST_SEEN_KEY)).toBeNull();

    act(() => result.current.onClose());
    expect(result.current.open).toBe(false);
    expect(result.current.release).toBeNull();
    expect(localStorage.getItem(WHATS_NEW_LAST_SEEN_KEY)).toBe(latest.id);
    unmount();

    const again = renderHook(() => useWhatsNew({ enabled: true }));
    expect(again.result.current.release).toBeNull();
    expect(eventsNamed("whats_new_opened")).toHaveLength(1);
    expect(eventsNamed("whats_new_dismissed")).toHaveLength(1);
  });

  it("перехід із рядка теж робить випуск прочитаним", () => {
    const { result } = renderHook(() => useWhatsNew({ enabled: true }));
    act(() => result.current.show());
    act(() => result.current.onFollow("/assistant"));
    expect(result.current.release).toBeNull();
    expect(eventsNamed("whats_new_cta_clicked")).toEqual([
      ["whats_new_cta_clicked", { id: latest.id, href: "/assistant" }],
    ]);
  });
});
