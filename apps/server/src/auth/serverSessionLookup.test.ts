import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import { serverSessionLookupQuery } from "./serverSessionLookup.js";

/**
 * Прод 2026-12-29: вхід згорів рівно через 7 днів після входу 2026-12-22, хоча
 * застосунком користувались щодня. Серверний lookup (`/api/v1/me` на старті)
 * подовжував рядок у БД, а `Set-Cookie` із нової дати браузеру не віддавав,
 * тож `/get-session` далі бачив «свіжу» сесію і куку теж не чіпав.
 *
 * Проти справжнього `betterAuth()` (memory-адаптер, без Postgres).
 */
const ORIGIN = "http://localhost:3000";
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_S = 60 * 60 * 24 * 7;
const TOKEN_COOKIE = "better-auth.session_token";

function makeAuth() {
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
  } as Record<string, unknown[]>;
  const auth = betterAuth({
    database: memoryAdapter(db),
    secret: "x".repeat(48),
    baseURL: ORIGIN,
    basePath: "/api/auth",
    emailAndPassword: { enabled: true },
    // Ті самі строки, що в `auth.ts`.
    session: {
      expiresIn: WEEK_S,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 60 * 5 },
    },
  });
  return { auth, db };
}

type TestAuth = ReturnType<typeof makeAuth>["auth"];

/** Кука сесії з відповіді разом із її `Max-Age`, або `null`. */
function sessionCookie(res: Response): { pair: string; maxAge: number } | null {
  for (const line of res.headers.getSetCookie()) {
    if (!line.startsWith(`${TOKEN_COOKIE}=`)) continue;
    const maxAge = Number(/max-age=(\d+)/i.exec(line)?.[1] ?? Number.NaN);
    return { pair: line.split(";")[0] ?? "", maxAge };
  }
  return null;
}

async function signUp(auth: TestAuth): Promise<string> {
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({
        email: "daily@example.com",
        password: "correct-horse-battery",
        name: "Daily",
      }),
    }),
  );
  const cookie = sessionCookie(res);
  if (!cookie) throw new Error("sign-up did not set a session cookie");
  return cookie.pair;
}

const getSessionOverHttp = (auth: TestAuth, cookie: string) =>
  auth.handler(
    new Request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie } }),
  );

describe("serverSessionLookupQuery", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T00:04:42Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("серверний lookup не з'їдає подовження: кука оновлюється на /get-session", async () => {
    const { auth } = makeAuth();
    const cookie = await signUp(auth);

    vi.setSystemTime(Date.now() + 2 * DAY_MS);
    const looked = await auth.api.getSession({
      headers: new Headers({ cookie }),
      query: serverSessionLookupQuery(),
    });
    expect(looked?.user.email).toBe("daily@example.com");

    const refreshed = sessionCookie(await getSessionOverHttp(auth, cookie));
    expect(refreshed?.maxAge).toBe(WEEK_S);
  });

  it("щоденне користування тримає вхід довше за 7 днів", async () => {
    const { auth } = makeAuth();
    let cookie = await signUp(auth);
    let cookieDiesAt = Date.now() + WEEK_S * 1000;

    for (let day = 1; day <= 20; day++) {
      vi.setSystemTime(Date.now() + DAY_MS + 60_000);
      // Браузер викидає куку за її власним строком, а не за рядком у БД.
      expect(Date.now(), `день ${day}`).toBeLessThan(cookieDiesAt);
      const me = await auth.api.getSession({
        headers: new Headers({ cookie }),
        query: serverSessionLookupQuery(),
      });
      expect(me, `день ${day}`).not.toBeNull();
      const next = sessionCookie(await getSessionOverHttp(auth, cookie));
      if (next) {
        cookie = next.pair;
        cookieDiesAt = Date.now() + next.maxAge * 1000;
      }
    }
  });

  it("не подовжує рядок у БД і зберігає disableCookieCache", async () => {
    const { auth, db } = makeAuth();
    const cookie = await signUp(auth);
    const row = db["session"]?.[0] as { expiresAt: Date };
    const before = row.expiresAt.getTime();

    vi.setSystemTime(Date.now() + 3 * DAY_MS);
    await auth.api.getSession({
      headers: new Headers({ cookie }),
      query: serverSessionLookupQuery({ disableCookieCache: true }),
    });

    const after = db["session"]?.[0] as { expiresAt: Date };
    expect(after.expiresAt.getTime()).toBe(before);
    expect(serverSessionLookupQuery({ disableCookieCache: true })).toEqual({
      disableRefresh: true,
      disableCookieCache: true,
    });
  });
});
