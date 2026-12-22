// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// The Better Auth actions layer is irrelevant to AuthContext's source of
// truth — we stub the whole `authClient` module so tests don't hit the
// network and we can assert which action was invoked.
type AuthResult = { data: unknown; error: { message?: string } | null };
const ok = (): AuthResult => ({ data: {}, error: null });
const signInEmail: ReturnType<
  typeof vi.fn<
    (args: { email: string; password: string }) => Promise<AuthResult>
  >
> = vi.fn(async () => ok());
const signInSocial: ReturnType<
  typeof vi.fn<
    (args: { provider: string; callbackURL?: string }) => Promise<AuthResult>
  >
> = vi.fn(async () => ok());
const signUpEmail: ReturnType<
  typeof vi.fn<
    (args: {
      email: string;
      password: string;
      name: string;
    }) => Promise<AuthResult>
  >
  // Реєстрація без межі sec-46 відповідає з токеном сесії; без токена
  // `register` повертає "check-email" (див. AuthContext.extra.test.tsx).
> = vi.fn(async () => ({ data: { token: "session-token" }, error: null }));
const signOut: ReturnType<typeof vi.fn<() => Promise<void>>> = vi.fn(
  async () => undefined,
);
const requestPasswordReset: ReturnType<
  typeof vi.fn<
    (args: { email: string; redirectTo?: string }) => Promise<AuthResult>
  >
> = vi.fn(async () => ok());

vi.mock("./authClient.js", () => ({
  signIn: {
    email: (args: { email: string; password: string }) => signInEmail(args),
    social: (args: { provider: string; callbackURL?: string }) =>
      signInSocial(args),
  },
  signUp: {
    email: (args: { email: string; password: string; name: string }) =>
      signUpEmail(args),
  },
  signOut: () => signOut(),
  requestPasswordReset: (args: { email: string; redirectTo?: string }) =>
    requestPasswordReset(args),
}));

// Capture analytics events fired by AuthContext без реальної transport.
const trackEventMock: ReturnType<
  typeof vi.fn<(name: string, payload?: Record<string, unknown>) => void>
> = vi.fn();

vi.mock("../observability/analytics", async () => {
  const real = await vi.importActual<
    typeof import("../observability/analytics")
  >("../observability/analytics");
  return {
    ...real,
    trackEvent: (name: string, payload?: Record<string, unknown>) =>
      trackEventMock(name, payload),
  };
});

// Mock `useUser` from `@sergeant/api-client/react`. The AuthContext must
// drive off this hook — NOT off `better-auth/react#useSession`. The mock
// keeps `apiQueryKeys` intact so invalidation assertions can compare
// against the real query key tuple.
const useUserMock = vi.fn();

vi.mock("@sergeant/api-client/react", async () => {
  const real = await vi.importActual<
    typeof import("@sergeant/api-client/react")
  >("@sergeant/api-client/react");
  return {
    ...real,
    useUser: (opts?: unknown) => useUserMock(opts),
  };
});

import { AuthProvider, useAuth, translateAuthError } from "./AuthContext";
import { PENDING_SIGN_OUT_KEY } from "./pendingSignOut";
import { CHAT_OWNER_KEY } from "../hub/hubChatOwner";
import {
  __resetSyncSessionSignalForTests,
  observeSyncSession,
  readSyncSessionMissing,
} from "../syncEngine/syncSessionSignal";
import { apiQueryKeys } from "@sergeant/api-client/react";

interface UseUserState {
  /** `useQuery.isPending` — «даних ще немає». Дефолт іде за `isLoading`. */
  isPending?: boolean;
  data?:
    | {
        user: {
          id: string;
          email: string | null;
          name: string | null;
          image: string | null;
          emailVerified: boolean;
          createdAt: string | null;
        };
      }
    | undefined;
  isLoading?: boolean;
  error?: unknown;
}

function setUser(state: UseUserState) {
  useUserMock.mockReturnValue({
    data: state.data,
    isLoading: state.isLoading ?? false,
    // Справжній `useQuery` завжди віддає `isPending` («даних ще немає»), і
    // саме на нього спирається `AuthContext`. Фікстура його не мала, через
    // що вікно «pending, але ще не fetching» тут не моделювалось узагалі.
    isPending: state.isPending ?? state.isLoading ?? false,
    error: state.error ?? null,
  });
}

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(client, "invalidateQueries");
  const clearSpy = vi.spyOn(client, "clear");
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <AuthProvider>{children}</AuthProvider>
      </QueryClientProvider>
    );
  }
  return { Wrapper, client, invalidateSpy, clearSpy };
}

const SAMPLE_USER: {
  id: string;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
  createdAt: string;
} = {
  id: "u-1",
  email: "a@b.c",
  name: "A",
  image: null,
  emailVerified: true,
  createdAt: "2026-01-15T08:30:00.000Z",
};

describe("AuthContext", () => {
  beforeEach(() => {
    signInEmail.mockClear();
    signInSocial.mockClear();
    signUpEmail.mockClear();
    signOut.mockClear();
    requestPasswordReset.mockClear();
    useUserMock.mockReset();
    trackEventMock.mockClear();
    // Тести, де `signOut` падає, лишають маркер `sec-07`; він не має
    // переживати тест (інакше наступний провайдер стартує «розлогіненим»).
    localStorage.removeItem(PENDING_SIGN_OUT_KEY);
    // Штамп власника з попереднього тесту вмикає фоновий teardown втрати
    // сесії (user → anon), і його purge стирає сховище посеред цього тесту.
    localStorage.removeItem(CHAT_OWNER_KEY);
  });

  it("drives `user`/`status` off useUser() — not better-auth/useSession", () => {
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    expect(useUserMock).toHaveBeenCalled();
    expect(result.current.user).toEqual(SAMPLE_USER);
    expect(result.current.status).toBe("authenticated");
    expect(result.current.isLoading).toBe(false);
  });

  it("reports `loading` while useUser() is pending", () => {
    setUser({ data: undefined, isLoading: true });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.status).toBe("loading");
    expect(result.current.user).toBeNull();
  });

  // Регресія з browser-QA 2026-09-02. У React Query v5
  // `isLoading === isPending && isFetching`, тож між монтуванням і стартом
  // fetch-у існує вікно `isLoading === false` при `data === undefined`.
  // Доти `AuthContext` читав саме `isLoading` і в цьому вікні оголошував
  // сесію відсутньою: deep-link на `/?tab=profile` зривало на `/` у 4
  // прогонах із 6, бо bounce-ефект у `useAppEffects` бачив `!user`.
  it("НЕ оголошує сесію відсутньою, поки запит ще pending без fetch-у", () => {
    setUser({ data: undefined, isLoading: false, isPending: true });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    expect(result.current.status).toBe("loading");
    expect(result.current.status).not.toBe("unauthenticated");
  });

  it("reports `unauthenticated` when useUser() has no user", () => {
    setUser({ data: undefined, isLoading: false });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    expect(result.current.status).toBe("unauthenticated");
    expect(result.current.user).toBeNull();
  });

  it("invalidates apiQueryKeys.me.current() after successful login", async () => {
    setUser({ data: undefined });
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const ok = await result.current.login("a@b.c", "pw");
      expect(ok).toBe(true);
    });
    expect(signInEmail).toHaveBeenCalledWith({
      email: "a@b.c",
      password: "pw",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  it("surfaces login error and does NOT invalidate me on failure", async () => {
    setUser({ data: undefined });
    signInEmail.mockResolvedValueOnce({
      data: null,
      error: { message: "Bad credentials" },
    } as unknown as Awaited<ReturnType<typeof signInEmail>>);
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const ok = await result.current.login("a@b.c", "wrong");
      expect(ok).toBe(false);
    });
    expect(result.current.authError).toBe("Bad credentials");
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  it("invalidates apiQueryKeys.me.current() after successful register", async () => {
    setUser({ data: undefined });
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const ok = await result.current.register("a@b.c", "pw", "A");
      expect(ok).toBe(true);
    });
    expect(signUpEmail).toHaveBeenCalledWith({
      email: "a@b.c",
      password: "pw",
      name: "A",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  // WF-60 growth funnel читає `signup_completed` як перехід visit → signup
  // (`ops/n8n-workflows/60-growth-funnel-snapshot.json`). Без цієї події
  // funnel'у-крок зчитується як 0; контракт фіксуємо тут, щоб майбутній
  // refactor реєстрації не зніс інструментацію мовчки.
  it("attributes signup_completed once after the first live email profile", async () => {
    setUser({ data: undefined });
    const { Wrapper } = makeWrapper();
    const { result, rerender } = renderHook(() => useAuth(), {
      wrapper: Wrapper,
    });
    let createdAt = "";
    signUpEmail.mockImplementationOnce(async () => {
      createdAt = new Date().toISOString();
      return { data: { token: "session-token" }, error: null };
    });
    await act(async () => {
      const ok = await result.current.register("a@b.c", "pw", "A");
      expect(ok).toBe(true);
    });
    expect(trackEventMock).not.toHaveBeenCalled();
    setUser({ data: { user: { ...SAMPLE_USER, createdAt } } });
    rerender();
    rerender();
    expect(
      trackEventMock.mock.calls.filter(
        ([event]) => event === "signup_completed",
      ),
    ).toHaveLength(1);
    expect(trackEventMock).toHaveBeenCalledWith("signup_completed", {
      method: "email",
    });
  });

  it("does NOT fire signup_completed when register fails", async () => {
    setUser({ data: undefined });
    signUpEmail.mockResolvedValueOnce({
      data: null,
      error: { message: "User already exists" },
    } as unknown as Awaited<ReturnType<typeof signUpEmail>>);
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const ok = await result.current.register("a@b.c", "pw", "A");
      expect(ok).toBe(false);
    });
    expect(trackEventMock).not.toHaveBeenCalledWith(
      "signup_completed",
      expect.anything(),
    );
  });

  it("clears the whole query cache on logout, even if signOut throws", async () => {
    // Regression for browser-QA finding (a): `invalidateQueries({me})` only
    // marked `me` stale and refetched — the 401 refetch retains the last-good
    // `me` payload, so the UI stayed authenticated until a manual reload.
    // `clear()` drops the cached user (and every authed module query) so the
    // logged-out state surfaces immediately.
    setUser({ data: { user: SAMPLE_USER } });
    signOut.mockRejectedValueOnce(new Error("network down"));
    const { Wrapper, clearSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.logout();
    });
    expect(signOut).toHaveBeenCalled();
    expect(clearSpy).toHaveBeenCalled();
  });

  it("flips to unauthenticated on logout even while useUser() still serves the cached user", async () => {
    // Regression for browser QA 2026-08-05 F-008. `queryClient.clear()` evicts
    // the `me` entry but never notifies the mounted `useUser` observer, so the
    // hook keeps returning the last successful payload — `setUser` below models
    // exactly that. Before the fix `user` stayed populated after logout: the
    // header greeted the signed-out user, Profile rendered their email, and the
    // `/sign-in` redirect bounced back to the hub.
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    expect(result.current.status).toBe("authenticated");

    await act(async () => {
      await result.current.logout();
    });

    expect(result.current.user).toBeNull();
    expect(result.current.status).toBe("unauthenticated");
    expect(result.current.isLoading).toBe(false);
  });

  it("returns to authenticated after logging in again", async () => {
    // The signed-out marker must not outlive the session that set it, otherwise
    // the next login renders a permanently blank profile.
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.status).toBe("unauthenticated");

    await act(async () => {
      const ok = await result.current.login("a@b.c", "pw");
      expect(ok).toBe(true);
    });

    expect(result.current.user).toEqual(SAMPLE_USER);
    expect(result.current.status).toBe("authenticated");
  });

  it("purges app-owned localStorage on logout but preserves foreign keys", async () => {
    // Browser-QA finding (b): logout left the previous user's local-first data
    // (transactions, water log, hub prefs) readable by the next user on a
    // shared device. Logout must remove the app-owned slices but leave
    // third-party origins (PostHog/Sentry) alone.
    localStorage.setItem("finyk_tx_cache", "[{secret tx}]");
    localStorage.setItem("nutrition_water_v1", "{}");
    localStorage.setItem("hub_user_profile_v1", "[]");
    localStorage.setItem("ph_phc_project_posthog", "distinct-id");
    localStorage.setItem("sentry_session", "trace");

    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.logout();
    });

    expect(localStorage.getItem("finyk_tx_cache")).toBeNull();
    expect(localStorage.getItem("nutrition_water_v1")).toBeNull();
    expect(localStorage.getItem("hub_user_profile_v1")).toBeNull();
    // Foreign keys are out of the allowlist — never touched.
    expect(localStorage.getItem("ph_phc_project_posthog")).toBe("distinct-id");
    expect(localStorage.getItem("sentry_session")).toBe("trace");

    localStorage.clear();
  });

  it("does NOT purge the sqlite-wasm kvvfs backing store via the localStorage allowlist — that store is shared across every partition on the device (no per-user filename), so isolation for it lives in wipeSqliteDb()'s row-level DELETE instead of a wholesale key purge (see anonymous-local-first-persistence spec § «Відомий залишковий ризик»)", async () => {
    localStorage.setItem("kvvfs-local-0", "page-blob");

    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.logout();
    });

    expect(localStorage.getItem("kvvfs-local-0")).toBe("page-blob");

    localStorage.clear();
  });

  it("refresh() invalidates apiQueryKeys.me.current()", async () => {
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.refresh();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  it("requestPasswordReset delegates to Better Auth without invalidating me", async () => {
    setUser({ data: undefined });
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const ok = await result.current.requestPasswordReset("a@b.c");
      expect(ok).toBe(true);
    });
    expect(requestPasswordReset).toHaveBeenCalled();
    // Reset doesn't change identity, so me-cache must stay untouched.
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  it("loginWithGoogle delegates to signIn.social with provider=google", async () => {
    setUser({ data: undefined });
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const okResult = await result.current.loginWithGoogle();
      expect(okResult).toBe(true);
    });
    expect(signInSocial).toHaveBeenCalledWith({
      provider: "google",
      callbackURL: "/",
    });
    // Successful social sign-in normally redirects to the provider; the
    // me-cache will be re-fetched after the OAuth callback round-trips,
    // not here. Invalidation explicitly should NOT happen on the kickoff.
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  it("loginWithGoogle surfaces provider errors via authError", async () => {
    setUser({ data: undefined });
    signInSocial.mockResolvedValueOnce({
      data: null,
      error: { message: "Provider not configured" },
    } as unknown as Awaited<ReturnType<typeof signInSocial>>);
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const okResult = await result.current.loginWithGoogle();
      expect(okResult).toBe(false);
    });
    expect(result.current.authError).toBe("Provider not configured");
  });

  it("loginWithApple delegates to signIn.social with provider=apple", async () => {
    setUser({ data: undefined });
    const { Wrapper, invalidateSpy } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const okResult = await result.current.loginWithApple();
      expect(okResult).toBe(true);
    });
    expect(signInSocial).toHaveBeenCalledWith({
      provider: "apple",
      callbackURL: "/",
    });
    // Successful Apple sign-in normally redirects to appleid.apple.com;
    // me-cache invalidation happens after the callback round-trips, not
    // on the kickoff. Same contract as Google.
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: apiQueryKeys.me.current(),
    });
  });

  it("loginWithApple surfaces provider errors via authError", async () => {
    setUser({ data: undefined });
    signInSocial.mockResolvedValueOnce({
      data: null,
      error: { message: "Provider not configured" },
    } as unknown as Awaited<ReturnType<typeof signInSocial>>);
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await act(async () => {
      const okResult = await result.current.loginWithApple();
      expect(okResult).toBe(false);
    });
    expect(result.current.authError).toBe("Provider not configured");
  });

  // WF-60 root cause: `signIn.social` full-page-redirects, so
  // `loginWithGoogle`/`loginWithApple` never resolve on success and can't
  // fire `signup_completed` themselves. `AuthContext` instead stashes the
  // provider in sessionStorage pre-redirect and resolves it once `useUser()`
  // reports the post-callback session, gated on how fresh `createdAt` is.
  it("fires signup_completed with method=google after a fresh OAuth callback", async () => {
    setUser({ data: undefined });
    const { Wrapper } = makeWrapper();

    function Probe() {
      const { user, status, loginWithGoogle } = useAuth();
      return (
        <div>
          <div data-testid="probe">
            {status}:{user?.id ?? ""}
          </div>
          <button onClick={() => void loginWithGoogle()}>go</button>
        </div>
      );
    }

    const { getByText, rerender } = render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await act(async () => {
      getByText("go").click();
    });
    expect(trackEventMock).not.toHaveBeenCalledWith(
      "signup_completed",
      expect.anything(),
    );

    // Simulate the OAuth callback landing: `me` now resolves a brand-new
    // account (createdAt ≈ now).
    setUser({
      data: {
        user: { ...SAMPLE_USER, createdAt: new Date().toISOString() },
      },
    });
    rerender(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(trackEventMock).toHaveBeenCalledWith("signup_completed", {
        method: "google",
      }),
    );
  });

  it("does NOT fire signup_completed when an OAuth session is a repeat login (old createdAt)", async () => {
    setUser({ data: undefined });
    const { Wrapper } = makeWrapper();

    function Probe() {
      const { loginWithGoogle } = useAuth();
      return <button onClick={() => void loginWithGoogle()}>go</button>;
    }

    const { getByText, rerender } = render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await act(async () => {
      getByText("go").click();
    });

    // Callback lands, but this account already existed (old createdAt) —
    // must not be misattributed as a new signup.
    setUser({ data: { user: SAMPLE_USER } });
    rerender(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await waitFor(() => expect(useUserMock).toHaveBeenCalled());
    expect(trackEventMock).not.toHaveBeenCalledWith(
      "signup_completed",
      expect.anything(),
    );
  });

  it("useAuth() throws when used outside AuthProvider", () => {
    setUser({ data: undefined });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useAuth())).toThrow(
      /useAuth must be used within AuthProvider/,
    );
    spy.mockRestore();
  });

  it("reflects useUser() transitions across logout/login (new user profile surfaces)", async () => {
    setUser({ data: { user: { ...SAMPLE_USER, id: "u-1", name: "One" } } });
    const { Wrapper } = makeWrapper();

    function Probe() {
      const { user, status } = useAuth();
      return (
        <div data-testid="probe">
          {status}:{user?.id ?? ""}:{user?.name ?? ""}
        </div>
      );
    }

    const { getByTestId, rerender } = render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(getByTestId("probe").textContent).toBe("authenticated:u-1:One"),
    );

    // Simulate logout: useUser() now returns no user.
    setUser({ data: undefined });
    rerender(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(getByTestId("probe").textContent).toBe("unauthenticated::"),
    );

    // Simulate a new sign-in: useUser() now returns a different user.
    setUser({
      data: { user: { ...SAMPLE_USER, id: "u-2", name: "Two" } },
    });
    rerender(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(getByTestId("probe").textContent).toBe("authenticated:u-2:Two"),
    );
  });
});

describe("translateAuthError", () => {
  it("мережеві помилки браузера мапляться на людський текст, а не «Failed to fetch»", () => {
    const human = "Не вдалось підключитися. Перевір зʼєднання.";
    for (const raw of [
      "Failed to fetch",
      "Load failed",
      "NetworkError when attempting to fetch resource.",
    ]) {
      expect(translateAuthError(raw, "x")).toBe(human);
      expect(translateAuthError({ message: raw, status: 0 }, "x")).toBe(human);
    }
  });

  it("повертає fallback для null/undefined/порожнього вхідного значення", () => {
    expect(translateAuthError(null, "Помилка входу")).toBe("Помилка входу");
    expect(translateAuthError(undefined, "Помилка входу")).toBe(
      "Помилка входу",
    );
    expect(translateAuthError("", "Помилка входу")).toBe("Помилка входу");
  });

  it("мапить Better Auth INVALID_EMAIL_OR_PASSWORD у одне повідомлення про неправильні credentials", () => {
    // Регресія: до фіксу `/invalid email/i` фальш-метчив підрядок
    // `"Invalid email"` усередині `"Invalid email or password"` → юзер з
    // неправильним паролем бачив «Неправильний формат email.» (хоча email був
    // OK). Тепер мапимо за `code`, тож точне повідомлення стабільне.
    expect(
      translateAuthError(
        {
          code: "INVALID_EMAIL_OR_PASSWORD",
          message: "Invalid email or password",
          status: 401,
        },
        "Помилка входу",
      ),
    ).toBe("Неправильний email або пароль.");
  });

  it("мапить рядок `Invalid email or password` без коду через message-fallback", () => {
    // Старі/інші auth-сервери, що не передають `code`, мають коректно
    // лягати у composite-патерн `/invalid email or password/i` ДО
    // вузької гілки `/^invalid email\\b/i`.
    expect(
      translateAuthError("Invalid email or password", "Помилка входу"),
    ).toBe("Неправильний email або пароль.");
  });

  it("429 з конкретним часом очікування від сервера показує текст сервера", () => {
    expect(
      translateAuthError(
        {
          status: 429,
          code: "RATE_LIMIT_USER",
          error: "Забагато запитів. Спробуй через 15 хвилин.",
        },
        "fallback",
      ),
    ).toBe("Забагато запитів. Спробуй через 15 хвилин.");
  });

  it("мапить 429 (status або code=RATE_LIMIT) у людське повідомлення", () => {
    // Це root cause скріна `Помилка входу` — наш rate-limiter і
    // errorHandler не пишуть `message`, лише `error`, тож Better Auth
    // client раніше ловив `result.error.message === undefined`.
    expect(
      translateAuthError(
        { status: 429, error: "Забагато запитів." },
        "Помилка входу",
      ),
    ).toMatch(/^Забагато спроб/);
    expect(
      translateAuthError(
        { code: "RATE_LIMIT", error: "Too many requests" },
        "Помилка входу",
      ),
    ).toMatch(/^Забагато спроб/);
  });

  it("мапить 5xx у generic «Сервер тимчасово недоступний»", () => {
    expect(
      translateAuthError(
        { status: 500, error: "Server error" },
        "Помилка входу",
      ),
    ).toMatch(/^Сервер тимчасово недоступний/);
    expect(translateAuthError({ code: "INTERNAL" }, "Помилка входу")).toMatch(
      /^Сервер тимчасово недоступний/,
    );
  });

  it("читає `error`-поле, коли `message` відсутній (наш серверний contract)", () => {
    // Express errorHandler і rate-limiter історично пишуть `error`. Без
    // цієї гілки 4xx-AppError-и без коду фолбекали б у дефолтний рядок.
    expect(
      translateAuthError(
        { error: "Custom backend message", status: 400 },
        "Помилка входу",
      ),
    ).toBe("Custom backend message");
  });

  it("мапить USER_ALREADY_EXISTS у дружнє повідомлення про існуючий акаунт", () => {
    expect(
      translateAuthError(
        { code: "USER_ALREADY_EXISTS", message: "User already exists." },
        "Помилка реєстрації",
      ),
    ).toMatch(/вже зареєстровано/);
  });

  it("мапить EMAIL_NOT_VERIFIED і PASSWORD_TOO_SHORT за кодом", () => {
    expect(
      translateAuthError({ code: "EMAIL_NOT_VERIFIED" }, "Помилка входу"),
    ).toMatch(/Email ще не підтверджено/);
    expect(
      translateAuthError({ code: "PASSWORD_TOO_SHORT" }, "Помилка реєстрації"),
    ).toBe("Пароль занадто короткий.");
  });

  it("повертає невідомий `message` як є (щоб не приховувати майбутні коди)", () => {
    expect(
      translateAuthError({ message: "Some new server error" }, "Помилка входу"),
    ).toBe("Some new server error");
  });
});

describe("AuthContext: вихід, не підтверджений сервером (sec-07)", () => {
  beforeEach(() => {
    signInEmail.mockClear();
    signInSocial.mockClear();
    signOut.mockReset();
    signOut.mockImplementation(async () => undefined);
    useUserMock.mockReset();
    localStorage.removeItem(PENDING_SIGN_OUT_KEY);
  });

  const marker = () => localStorage.getItem(PENDING_SIGN_OUT_KEY);

  it("signOut() кинув виняток (офлайн): після logout маркер записано", async () => {
    setUser({ data: { user: SAMPLE_USER } });
    signOut.mockRejectedValueOnce(new Error("Failed to fetch"));
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    await act(async () => {
      await result.current.logout();
    });

    expect(marker()).not.toBeNull();
    expect(result.current.status).toBe("unauthenticated");
  });

  it("signOut() повернув {error} (5xx): маркер записано, бо це не виняток", async () => {
    setUser({ data: { user: SAMPLE_USER } });
    signOut.mockResolvedValueOnce({
      data: null,
      error: { status: 503 },
    } as never);
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    await act(async () => {
      await result.current.logout();
    });

    expect(marker()).not.toBeNull();
  });

  it("успішний signOut() лишає маркер знятим; 401 від сервера теж підтверджує вихід", async () => {
    setUser({ data: { user: SAMPLE_USER } });
    const first = makeWrapper();
    const a = renderHook(() => useAuth(), { wrapper: first.Wrapper });
    await act(async () => {
      await a.result.current.logout();
    });
    expect(marker()).toBeNull();
    a.unmount();

    signOut.mockResolvedValueOnce({
      data: null,
      error: { status: 401 },
    } as never);
    const second = makeWrapper();
    const b = renderHook(() => useAuth(), { wrapper: second.Wrapper });
    await act(async () => {
      await b.result.current.logout();
    });
    expect(marker()).toBeNull();
  });

  it("новий провайдер з маркером і /me=200: status unauthenticated, sign-out повторено, після успіху маркер знято", async () => {
    localStorage.setItem(PENDING_SIGN_OUT_KEY, "1");
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    // Відповідь /me (можливо зі SW-кешу) не слухаємо ні на мить.
    expect(result.current.user).toBeNull();
    expect(result.current.status).toBe("unauthenticated");

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(marker()).toBeNull());
    // Прапор живе до наступного входу: застарілий `me` не оживає.
    expect(result.current.status).toBe("unauthenticated");
  });

  it("поки повтор не вдався, маркер стоїть і status unauthenticated; на `online` повтор іде знову", async () => {
    localStorage.setItem(PENDING_SIGN_OUT_KEY, "1");
    setUser({ data: { user: SAMPLE_USER } });
    signOut.mockRejectedValueOnce(new Error("Failed to fetch"));
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(marker()).not.toBeNull();
    expect(result.current.status).toBe("unauthenticated");

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(marker()).toBeNull());
  });

  it("без маркера sign-out на старті не викликається", async () => {
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    expect(result.current.status).toBe("authenticated");
    await act(async () => {
      await Promise.resolve();
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("успішний login знімає маркер: повтор не розлогінить нову сесію", async () => {
    localStorage.setItem(PENDING_SIGN_OUT_KEY, "1");
    setUser({ data: { user: SAMPLE_USER } });
    // Повтор на старті не вдається, тож маркер лишається до входу.
    signOut.mockRejectedValue(new Error("Failed to fetch"));
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(result.current.status).toBe("unauthenticated");

    await act(async () => {
      const ok = await result.current.login("a@b.c", "pw");
      expect(ok).toBe(true);
    });

    expect(marker()).toBeNull();
    expect(result.current.status).toBe("authenticated");

    // Мережа повернулась: маркера нема, тож повтору нічого робити.
    signOut.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(signOut).not.toHaveBeenCalled();
    expect(result.current.status).toBe("authenticated");
  });

  it("невдалий login маркер не чіпає", async () => {
    localStorage.setItem(PENDING_SIGN_OUT_KEY, "1");
    setUser({ data: { user: SAMPLE_USER } });
    signOut.mockRejectedValue(new Error("Failed to fetch"));
    signInEmail.mockResolvedValueOnce({
      data: null,
      error: { message: "bad" },
    });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });

    await act(async () => {
      expect(await result.current.login("a@b.c", "nope")).toBe(false);
    });

    expect(marker()).not.toBeNull();
    expect(result.current.status).toBe("unauthenticated");
  });

  it("соціальний вхід (редирект запущено) теж знімає маркер", async () => {
    localStorage.setItem(PENDING_SIGN_OUT_KEY, "1");
    setUser({ data: { user: SAMPLE_USER } });
    signOut.mockRejectedValue(new Error("Failed to fetch"));
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));

    await act(async () => {
      expect(await result.current.loginWithGoogle()).toBe(true);
    });

    expect(marker()).toBeNull();
  });
});

describe("AuthContext: сигнал «сесії немає» і вхід (sec-18)", () => {
  beforeEach(() => {
    signInEmail.mockClear();
    signUpEmail.mockClear();
    useUserMock.mockReset();
    localStorage.removeItem(PENDING_SIGN_OUT_KEY);
    __resetSyncSessionSignalForTests();
  });

  it("login після анонімного періоду скидає застаріле «сесії немає»", async () => {
    setUser({ data: undefined });
    const { Wrapper } = makeWrapper();
    const { result, rerender } = renderHook(() => useAuth(), {
      wrapper: Wrapper,
    });
    expect(result.current.status).toBe("unauthenticated");

    // Тік writer-а на анонімному пристрої: get-session -> data: null.
    act(() => {
      observeSyncSession({ data: null, error: null });
    });
    expect(readSyncSessionMissing()).toBe(true);

    await act(async () => {
      expect(await result.current.login("a@b.c", "pw")).toBe(true);
    });
    // `invalidateMe` перезапитав `/me`: тепер там користувач (без reload).
    setUser({ data: { user: SAMPLE_USER } });
    rerender();

    expect(result.current.status).toBe("authenticated");
    expect(readSyncSessionMissing()).toBe(false);
  });

  it("register після анонімного періоду теж скидає сигнал", async () => {
    setUser({ data: undefined });
    const { Wrapper } = makeWrapper();
    const { result, rerender } = renderHook(() => useAuth(), {
      wrapper: Wrapper,
    });
    act(() => {
      observeSyncSession({ data: null, error: null });
    });

    await act(async () => {
      await result.current.register("a@b.c", "pw", "A");
    });
    setUser({ data: { user: SAMPLE_USER } });
    rerender();

    expect(result.current.status).toBe("authenticated");
    expect(readSyncSessionMissing()).toBe(false);
  });

  it("холодний старт з уже авторизованим статусом спостереження не стирає", async () => {
    setUser({ data: { user: SAMPLE_USER } });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAuth(), { wrapper: Wrapper });
    expect(result.current.status).toBe("authenticated");

    act(() => {
      observeSyncSession({ data: null, error: null });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(readSyncSessionMissing()).toBe(true);
  });
});
