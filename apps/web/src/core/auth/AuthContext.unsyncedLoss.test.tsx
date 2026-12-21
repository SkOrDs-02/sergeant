// @vitest-environment jsdom
/**
 * Аудит 2026-10-01, `data-19`: підтвердження втрати незасинхронізованого —
 * обов'язкова частина самого `logout()`, а не опція, яку викликач мусить
 * передати. Раніше палітра команд і `PendingDeletionScreen` викликали
 * `logout()` без гака `confirmUnsyncedLoss` і стирали чергу мовчки.
 *
 * Тут справжній `AuthProvider` + справжній (ліниво завантажений) діалог;
 * мокається лише лічильник черги (`flushBeforeLogout`), мережа й SQLite.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { flushMock, signOutMock, wipeMock, inspectMock, discardMock } =
  vi.hoisted(() => ({
    flushMock: vi.fn(),
    inspectMock: vi.fn(),
    discardMock: vi.fn(async (_leftovers: unknown) => true),
    signOutMock: vi.fn(async () => undefined),
    wipeMock: vi.fn(async () => undefined),
  }));

vi.mock("./authClient.js", () => ({
  signIn: { email: vi.fn(), social: vi.fn() },
  signUp: { email: vi.fn() },
  signOut: () => signOutMock(),
  requestPasswordReset: vi.fn(),
}));
vi.mock("../syncEngine/flushBeforeLogout", () => ({
  flushPendingSyncOpsBeforeLogout: () => flushMock(),
}));
// `data-46`: лічильник `countLogoutLoss` справжній, підмінено лише доступ до
// анонімної партиції (його покриває `anonymousLeftoversOnLogout.sqlite.test.ts`).
vi.mock("../durability/anonymousLeftoversOnLogout", async () => {
  const real = await vi.importActual<
    typeof import("../durability/anonymousLeftoversOnLogout")
  >("../durability/anonymousLeftoversOnLogout");
  return {
    ...real,
    inspectAnonymousLeftoversOnLogout: () => inspectMock(),
    discardAnonymousLeftoversOnLogout: (l: unknown) => discardMock(l),
  };
});
vi.mock("../db/sqlite", async () => {
  const real =
    await vi.importActual<typeof import("../db/sqlite")>("../db/sqlite");
  return { ...real, wipeSqliteDb: wipeMock, setSqliteUser: vi.fn() };
});
vi.mock("@sergeant/api-client/react", async () => {
  const real = await vi.importActual<
    typeof import("@sergeant/api-client/react")
  >("@sergeant/api-client/react");
  return {
    ...real,
    useUser: () => ({
      data: {
        user: {
          id: "u-1",
          email: "a@b.c",
          name: "A",
          image: null,
          emailVerified: true,
          createdAt: "2026-01-15T08:30:00.000Z",
        },
      },
      isLoading: false,
      isPending: false,
      error: null,
    }),
  };
});

import { AuthProvider, useAuth } from "./AuthContext";

type AuthContextValue = ReturnType<typeof useAuth>;

const holder: { current: AuthContextValue | null } = { current: null };
/** Поточне значення контексту (оновлюється ефектом після кожного рендера). */
const auth = new Proxy({} as AuthContextValue, {
  get: (_t, key: keyof AuthContextValue) => holder.current![key],
});

function Probe() {
  const ctx = useAuth();
  useEffect(() => {
    holder.current = ctx;
  });
  return null;
}

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}

function mountProvider() {
  render(
    <Wrapper>
      <Probe />
    </Wrapper>,
  );
}

beforeEach(() => {
  flushMock.mockReset();
  flushMock.mockResolvedValue({ pending: 0, unknown: false });
  signOutMock.mockClear();
  wipeMock.mockClear();
  inspectMock.mockReset();
  inspectMock.mockResolvedValue(null);
  discardMock.mockClear();
});

describe("logout() — обов'язкове підтвердження втрати незасинхронізованого", () => {
  it("виходить без жодного діалогу, коли нічого не втрачається", async () => {
    mountProvider();

    let done: boolean | undefined;
    await act(async () => {
      done = await auth.logout();
    });

    expect(done).toBe(true);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(wipeMock).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });

  it("питає САМ — без жодного гака від викликача — і нічого не стирає, доки людина мовчить", async () => {
    flushMock.mockResolvedValue({ pending: 3, unknown: false });
    mountProvider();

    let pendingLogout!: Promise<boolean>;
    await act(async () => {
      pendingLogout = auth.logout();
    });

    const dialog = await screen.findByRole("alertdialog", {
      name: "Є незбережені записи",
    });
    expect(dialog).toHaveTextContent(/3 записи ще не збережено на сервері\./);
    // Поки відповіді немає — сесія жива, нічого не стерто.
    expect(signOutMock).not.toHaveBeenCalled();
    expect(wipeMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Залишитись" }));
    await act(async () => {
      await pendingLogout;
    });
  });

  it("«Залишитись»: logout() повертає false, сесія жива, SQLite не стирається", async () => {
    flushMock.mockResolvedValue({ pending: 1, unknown: false });
    mountProvider();

    let pendingLogout!: Promise<boolean>;
    await act(async () => {
      pendingLogout = auth.logout();
    });
    await screen.findByRole("alertdialog", { name: "Є незбережені записи" });
    fireEvent.click(screen.getByRole("button", { name: "Залишитись" }));

    let done: boolean | undefined;
    await act(async () => {
      done = await pendingLogout;
    });

    expect(done).toBe(false);
    expect(signOutMock).not.toHaveBeenCalled();
    expect(wipeMock).not.toHaveBeenCalled();
    expect(auth.status).toBe("authenticated");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("«Все одно вийти»: стирає і повертає true", async () => {
    flushMock.mockResolvedValue({ pending: 5, unknown: false });
    mountProvider();

    let pendingLogout!: Promise<boolean>;
    await act(async () => {
      pendingLogout = auth.logout();
    });
    await screen.findByRole("alertdialog", { name: "Є незбережені записи" });
    fireEvent.click(screen.getByRole("button", { name: "Все одно вийти" }));

    let done: boolean | undefined;
    await act(async () => {
      done = await pendingLogout;
    });

    expect(done).toBe(true);
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(wipeMock).toHaveBeenCalledTimes(1);
  });

  it("невідомий стан черги вимагає згоди, після відмови можна перевірити знову", async () => {
    flushMock
      .mockResolvedValueOnce({ pending: 0, unknown: true })
      .mockResolvedValue({ pending: 0, unknown: false });
    mountProvider();
    let pending!: Promise<boolean>;
    await act(async () => {
      pending = auth.logout();
    });
    const warning = await screen.findByRole("alertdialog", {
      name: "Не вдалося перевірити синхронізацію",
    });
    expect(warning).not.toHaveTextContent("0 записів");
    expect(wipeMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Залишитись" }));
    await act(async () => {
      expect(await pending).toBe(false);
    });
    expect(signOutMock).not.toHaveBeenCalled();
    await act(async () => {
      expect(await auth.logout()).toBe(true);
    });
    expect(flushMock).toHaveBeenCalledTimes(2);
    expect(wipeMock).toHaveBeenCalledTimes(1);
  });

  it("skipUnsyncedLossPrompt не чіпає чергу й не питає (сесію вже відкликано / акаунт видалено)", async () => {
    flushMock.mockResolvedValue({ pending: 9, unknown: false });
    mountProvider();

    let done: boolean | undefined;
    await act(async () => {
      done = await auth.logout({ skipUnsyncedLossPrompt: true });
    });

    expect(done).toBe(true);
    expect(flushMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(wipeMock).toHaveBeenCalledTimes(1);
  });

  it("другий паралельний вихід, поки діалог відкритий, не стирає нічого і не відкриває другий діалог", async () => {
    flushMock.mockResolvedValue({ pending: 2, unknown: false });
    mountProvider();

    let first!: Promise<boolean>;
    await act(async () => {
      first = auth.logout();
    });
    await screen.findByRole("alertdialog", { name: "Є незбережені записи" });

    let second: boolean | undefined;
    await act(async () => {
      second = await auth.logout();
    });
    expect(second).toBe(false);
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(wipeMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Залишитись" }));
    await act(async () => {
      await first;
    });
  });
});

describe("logout() — анонімні рядки незавершеного переносу (data-46)", () => {
  const leftovers = { userId: "u-1", rows: 2, queuedCopies: 0 };

  it("рахує їх у тому ж діалозі з підказкою про повтор переносу; «Залишитись» нічого не стирає", async () => {
    inspectMock.mockResolvedValue(leftovers);
    mountProvider();

    let pendingLogout!: Promise<boolean>;
    await act(async () => {
      pendingLogout = auth.logout();
    });
    const dialog = await screen.findByRole("alertdialog", {
      name: "Є незбережені записи",
    });
    expect(dialog).toHaveTextContent(/2 записи ще не збережено на сервері\./);
    expect(dialog).toHaveTextContent(/повтори перенесення/);
    fireEvent.click(screen.getByRole("button", { name: "Залишитись" }));

    let done: boolean | undefined;
    await act(async () => {
      done = await pendingLogout;
    });
    expect(done).toBe(false);
    expect(wipeMock).not.toHaveBeenCalled();
    expect(discardMock).not.toHaveBeenCalled();
  });

  it("«Все одно вийти»: стирає анонімні рядки й claim після партиції A", async () => {
    inspectMock.mockResolvedValue(leftovers);
    flushMock.mockResolvedValue({ pending: 1, unknown: false });
    mountProvider();

    let pendingLogout!: Promise<boolean>;
    await act(async () => {
      pendingLogout = auth.logout();
    });
    const dialog = await screen.findByRole("alertdialog", {
      name: "Є незбережені записи",
    });
    expect(dialog).toHaveTextContent(/3 записи/);
    fireEvent.click(screen.getByRole("button", { name: "Все одно вийти" }));
    await act(async () => {
      await pendingLogout;
    });

    expect(discardMock).toHaveBeenCalledWith(leftovers);
    expect(wipeMock.mock.invocationCallOrder[0]).toBeLessThan(
      discardMock.mock.invocationCallOrder[0]!,
    );
  });

  it("лише claim без рядків: стирає без діалогу", async () => {
    const claimOnly = { userId: "u-1", rows: 0, queuedCopies: 0 };
    inspectMock.mockResolvedValue(claimOnly);
    mountProvider();

    let done: boolean | undefined;
    await act(async () => {
      done = await auth.logout();
    });
    expect(done).toBe(true);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(discardMock).toHaveBeenCalledWith(claimOnly);
  });

  it("skipUnsyncedLossPrompt: без flush і діалогу, але залишки стирає", async () => {
    inspectMock.mockResolvedValue(leftovers);
    mountProvider();

    await act(async () => {
      await auth.logout({ skipUnsyncedLossPrompt: true });
    });
    expect(flushMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(discardMock).toHaveBeenCalledWith(leftovers);
  });
});
