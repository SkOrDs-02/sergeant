// @vitest-environment jsdom
/**
 * Mirrors `apps/web/src/modules/finyk/hooks/useFinykSqliteReadBoot.test.tsx`.
 * Fizruk's variant additionally falls back to a synthetic demo user id
 * when demo mode is active and there's no authenticated user (QA D-002)
 * — covered separately below.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const useAuthMock = vi.fn();
const bootMock = vi.fn();
const notifyMock = vi.fn();
const pendingMock = vi.fn(() => false);

vi.mock("../../../core/auth/AuthContext", () => ({
  useAuth: () => useAuthMock(),
}));
vi.mock("../lib/sqliteReadBoot", () => ({
  bootFizrukSqliteReadPath: (...a: unknown[]) => bootMock(...a),
}));
vi.mock("../lib/sqliteReadGate", () => ({
  notifyFizrukSqliteCacheRefresh: () => notifyMock(),
  hasPendingFizrukWrites: () => pendingMock(),
}));

import { logger } from "@shared/lib";
import {
  useFizrukSqliteReadBoot,
  hasFizrukReadBootSettled,
  isFizrukReadBootInFlight,
} from "./useFizrukSqliteReadBoot";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useFizrukSqliteReadBoot", () => {
  it("не показує збій читання, поки черга затримує перше оновлення", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u1" } });
    bootMock.mockResolvedValueOnce(true);
    pendingMock.mockReturnValue(true);
    try {
      renderHook(() => useFizrukSqliteReadBoot());
      await waitFor(() => expect(isFizrukReadBootInFlight()).toBe(false));
      expect(hasFizrukReadBootSettled()).toBe(false);
    } finally {
      pendingMock.mockReturnValue(false);
    }
    expect(hasFizrukReadBootSettled()).toBe(true);
  });
  it("чекає на другу спробу, якщо перша завершилась без даних", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u1" } });
    let finish!: (value: boolean) => void;
    const second = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    bootMock.mockResolvedValueOnce(false).mockReturnValueOnce(second);
    renderHook(() => useFizrukSqliteReadBoot());
    renderHook(() => useFizrukSqliteReadBoot());
    await waitFor(() => expect(notifyMock).toHaveBeenCalled());
    expect(isFizrukReadBootInFlight()).toBe(true);
    expect(hasFizrukReadBootSettled()).toBe(false);
    finish(false);
    await waitFor(() => expect(hasFizrukReadBootSettled()).toBe(true));
    expect(isFizrukReadBootInFlight()).toBe(false);
  });

  it("сповіщає журнал про повторне читання до його завершення", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u1" } });
    bootMock.mockResolvedValueOnce(false);
    const first = renderHook(() => useFizrukSqliteReadBoot());
    await waitFor(() => expect(hasFizrukReadBootSettled()).toBe(true));
    first.unmount();
    notifyMock.mockClear();
    let finish!: (value: boolean) => void;
    bootMock.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    renderHook(() => useFizrukSqliteReadBoot());
    try {
      expect(notifyMock).toHaveBeenCalledTimes(1);
      expect(hasFizrukReadBootSettled()).toBe(false);
    } finally {
      finish(false);
      await waitFor(() => expect(hasFizrukReadBootSettled()).toBe(true));
    }
  });

  it("does not boot while the session is still resolving", () => {
    useAuthMock.mockReturnValue({ user: null, status: "loading" });
    renderHook(() => useFizrukSqliteReadBoot());
    expect(bootMock).not.toHaveBeenCalled();
  });

  it("boots once and notifies the cache gate when the path activates", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u1" } });
    bootMock.mockResolvedValue(true);

    const { rerender } = renderHook(() => useFizrukSqliteReadBoot());
    await waitFor(() => {
      expect(bootMock).toHaveBeenCalledWith("u1");
    });
    await waitFor(() => {
      expect(notifyMock).toHaveBeenCalled();
    });

    // Re-render must not re-boot (ref-guarded).
    rerender();
    expect(bootMock).toHaveBeenCalledTimes(1);
  });

  // Контракт ІНВЕРТОВАНО 2026-09-14, і це навмисно. Тест раніше вимагав
  // «не повідомляти, коли бут повернув false» — тобто мовчати саме тоді,
  // коли щось пішло не так. Поки на сигнал підписувались лише споживачі
  // кешу, мовчання було правильним: оновлювати нічого. Але скелетон
  // дашборда Фізрука тепер тримається на «бут у польоті», і без сигналу
  // про невдачу людина лишалась би дивитись на нього до перезавантаження
  // (знахідка PR-Z9, домір 2026-09-14). Ціна інверсії — один зайвий
  // ре-рендер споживачів на порожньому кеші.
  it("повідомляє НАВІТЬ коли бут повернув false — інакше скелетон вічний", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u2" } });
    bootMock.mockResolvedValue(false);

    renderHook(() => useFizrukSqliteReadBoot());
    await waitFor(() => {
      expect(bootMock).toHaveBeenCalledWith("u2");
    });
    await waitFor(() => {
      expect(notifyMock).toHaveBeenCalled();
    });
  });

  it("політ завершується і при провалі бута", async () => {
    // Парний до попереднього і важливіший за нього: саме цей прапорець
    // гасить скелетон. Якби `settle()` стояв у `.then()` замість
    // `.finally()`, відхилення промісу лишило б його піднятим назавжди.
    useAuthMock.mockReturnValue({ user: { id: "u3" } });
    bootMock.mockRejectedValue(new Error("sqlite недоступний"));
    // Стежимо за `logger.warn`, а не за `console.warn`: логер у проді йде
    // в breadcrumb і консолі не торкається взагалі, тож перевірка через
    // консоль пінила б лише dev-гілку транспорту.
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    renderHook(() => useFizrukSqliteReadBoot());
    await waitFor(() => {
      expect(isFizrukReadBootInFlight()).toBe(false);
    });

    // І відхилення має бути ОПРАЦЬОВАНЕ, а не просто пережите: `.finally`
    // його не гасить, тож без `catch` браузер отримував би
    // `unhandledrejection` (і подію в Sentry) на кожному провалі бута.
    // Цей рядок падав би, хоч прапорець і скидався правильно.
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
