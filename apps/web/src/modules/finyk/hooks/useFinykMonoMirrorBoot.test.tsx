// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const useLocalUserIdMock = vi.fn();
const bootMock = vi.fn();
const notifyMock = vi.fn();

// `useLocalUserId`, НЕ `useAuth`: хук перевели на спільний резолвер
// (2026-08-08). На `useAuth().user?.id` бут мірора не стартував під демо
// (auth там обходиться, `user === null`), і демо-місток банківських
// транзакцій у `monoMirrorBoot.ts` був недосяжним кодом — 23 засіяні
// транзакції лежали в LS, а мірор лишався порожнім.
vi.mock("../../../core/auth/useLocalUserId", () => ({
  useLocalUserId: () => useLocalUserIdMock(),
}));
vi.mock("../lib/monoMirrorBoot", () => ({
  bootFinykMonoMirror: (...a: unknown[]) => bootMock(...a),
}));
vi.mock("../lib/monoMirrorGate", () => ({
  notifyFinykMonoMirrorRefresh: () => notifyMock(),
}));

import { useFinykMonoMirrorBoot } from "./useFinykMonoMirrorBoot";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useFinykMonoMirrorBoot", () => {
  it("does not boot while the resolver has no id (pre-auth window)", () => {
    useLocalUserIdMock.mockReturnValue(null);
    renderHook(() => useFinykMonoMirrorBoot());
    expect(bootMock).not.toHaveBeenCalled();
  });

  it("boots once and notifies the gate when activated", async () => {
    useLocalUserIdMock.mockReturnValue("u1");
    bootMock.mockResolvedValue(true);
    const { rerender } = renderHook(() => useFinykMonoMirrorBoot());
    await waitFor(() => expect(bootMock).toHaveBeenCalledWith("u1"));
    await waitFor(() => expect(notifyMock).toHaveBeenCalled());
    rerender();
    expect(bootMock).toHaveBeenCalledTimes(1);
  });

  it("does not notify when boot returns false", async () => {
    useLocalUserIdMock.mockReturnValue("u2");
    bootMock.mockResolvedValue(false);
    renderHook(() => useFinykMonoMirrorBoot());
    await waitFor(() => expect(bootMock).toHaveBeenCalledWith("u2"));
    expect(notifyMock).not.toHaveBeenCalled();
  });

  // Регресійний пін фіксу 2026-08-08: під демо резолвер віддає
  // `demo-local`, і бут МУСИТЬ стартувати саме з ним. Якби хук знову
  // повернувся на `useAuth().user?.id`, цей тест зламався б першим —
  // `user` у демо `null`, бут не викликається, і транзакції демо
  // мовчки зникають із Аналітики.
  it("бутиться під демо через синтетичний demo-local id", async () => {
    useLocalUserIdMock.mockReturnValue("demo-local");
    bootMock.mockResolvedValue(true);
    renderHook(() => useFinykMonoMirrorBoot());
    await waitFor(() => expect(bootMock).toHaveBeenCalledWith("demo-local"));
  });
  // Фідбек власника 2026-12-14: збій буту на хабі (iPhone, зайнята база)
  // лишав кеш холодним до перезапуску, і знімок хаба не переписувався.
  it("повторює невдалий бут, коли вкладка знову у фокусі, і лише до успіху", async () => {
    useLocalUserIdMock.mockReturnValue("u3");
    bootMock.mockResolvedValueOnce(false).mockResolvedValue(true);
    renderHook(() => useFinykMonoMirrorBoot());
    await waitFor(() => expect(bootMock).toHaveBeenCalledTimes(1));
    expect(notifyMock).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(notifyMock).toHaveBeenCalledTimes(1));
    expect(bootMock).toHaveBeenCalledTimes(2);

    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(bootMock).toHaveBeenCalledTimes(2);
  });

  it("відхилений бут теж повторюється на фокусі", async () => {
    useLocalUserIdMock.mockReturnValue("u4");
    bootMock
      .mockRejectedValueOnce(new Error("pool busy"))
      .mockResolvedValue(true);
    renderHook(() => useFinykMonoMirrorBoot());
    await waitFor(() => expect(bootMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(notifyMock).toHaveBeenCalledTimes(1));
  });
  // Ефект прибрався посеред буту (StrictMode, зміна userId), а бут потім
  // вдався: його прапорець уже стоїть, наступні спроби дадуть `false`,
  // тож сповіщення мусить прийти з цієї ж активації.
  it("сповіщає про активацію, навіть якщо ефект прибрався посеред буту", async () => {
    useLocalUserIdMock.mockReturnValue("u5");
    let resolve!: (v: boolean) => void;
    bootMock.mockReturnValueOnce(
      new Promise<boolean>((r) => {
        resolve = r;
      }),
    );
    const { unmount } = renderHook(() => useFinykMonoMirrorBoot());
    await waitFor(() => expect(bootMock).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => {
      resolve(true);
      await Promise.resolve();
    });
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });
});
