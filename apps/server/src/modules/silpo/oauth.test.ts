import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

const mocks = vi.hoisted(() => ({
  loggerWarn: vi.fn(),
  recordExternalHttp: vi.fn(),
  dbQuery: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@sentry/node", () => ({ captureMessage: mocks.captureMessage }));

vi.mock("../../db.js", () => ({ query: mocks.dbQuery }));

vi.mock("../../obs/logger.js", () => ({
  logger: { warn: mocks.loggerWarn, info: vi.fn(), error: vi.fn() },
}));

vi.mock("../../lib/externalHttp.js", () => ({
  recordExternalHttp: mocks.recordExternalHttp,
}));

vi.mock("../../env/env.js", () => ({
  env: {
    SILPO_MCP_URL: "https://mcp.silpo.ua/mcp",
    SILPO_OAUTH_CLIENT_ID: "test-client-id",
  },
}));

import {
  buildAuthorizationUrl,
  consumeAuthorizationState,
  discoverOAuthMetadata,
  exchangeCode,
  generatePkcePair,
  refreshTokens,
  __silpoOAuthTestHooks,
} from "./oauth.js";
import {
  SilpoOAuthHttpError,
  isDefinitiveRefreshRejection,
} from "./oauthErrors.js";

const METADATA = {
  authorization_endpoint: "https://auth.silpo.ua/authorize",
  token_endpoint: "https://auth.silpo.ua/token",
  registration_endpoint: "https://auth.silpo.ua/register",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchMock(): Mock {
  const mock = vi.fn();
  vi.stubGlobal("fetch", mock);
  return mock as Mock;
}

/** Відповідь token-ендпоінта на пробу живого клієнта: клієнт відомий, грант ні. */
function clientAlive(): Response {
  return jsonResponse({ error: "invalid_grant" }, 400);
}

/** Те саме для клієнта, якого Сільпо забуло. */
function clientForgotten(): Response {
  return jsonResponse(
    { error: "invalid_client", error_description: "Client not found" },
    401,
  );
}

/**
 * In-memory stand-in for the `silpo_oauth_state` and `silpo_oauth_client`
 * tables — routes by SQL substring, honours the TTL filter and the
 * conditional upsert the real statements carry.
 */
function makeStateDb(clock: { now: number }) {
  const rows = new Map<
    string,
    {
      user_id: string;
      code_verifier: string;
      redirect_uri: string;
      created_at: number;
    }
  >();
  const clients = new Map<string, string>();
  const query = (async (text: string, values: unknown[] = []) => {
    if (text.includes("SELECT client_id FROM silpo_oauth_client")) {
      const clientId = clients.get(values[0] as string);
      return clientId
        ? { rows: [{ client_id: clientId }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (text.includes("INSERT INTO silpo_oauth_client")) {
      const [configured, fresh, replaced] = values as [string, string, string];
      const existing = clients.get(configured);
      if (existing !== undefined && existing !== replaced) {
        return { rows: [], rowCount: 0 };
      }
      clients.set(configured, fresh);
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("INSERT INTO silpo_oauth_state")) {
      const [state, userId, verifier, redirectUri] = values as string[];
      rows.set(state!, {
        user_id: userId!,
        code_verifier: verifier!,
        redirect_uri: redirectUri!,
        created_at: clock.now,
      });
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("RETURNING")) {
      const [state, ttlMs] = values as [string, number];
      const row = rows.get(state);
      // Протухлий рядок НЕ повертається (і не згорає) — так само, як у SQL,
      // де TTL стоїть у WHERE.
      if (!row || clock.now - row.created_at > ttlMs) {
        return { rows: [], rowCount: 0 };
      }
      rows.delete(state);
      return { rows: [row], rowCount: 1 };
    }
    if (text.includes("DELETE FROM silpo_oauth_state")) {
      const [ttlMs] = values as [number];
      for (const [key, row] of rows) {
        if (clock.now - row.created_at > ttlMs) rows.delete(key);
      }
      return { rows: [], rowCount: 0 };
    }
    throw new Error(`fake db: unhandled query: ${text}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
  return { query, clients, size: () => rows.size };
}

beforeEach(() => {
  mocks.recordExternalHttp.mockReset();
  mocks.loggerWarn.mockReset();
  mocks.captureMessage.mockReset();
  mocks.dbQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  __silpoOAuthTestHooks().clearMetadataCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generatePkcePair", () => {
  it("derives code_challenge as base64url(SHA-256(code_verifier))", async () => {
    const crypto = await import("node:crypto");
    const { codeVerifier, codeChallenge } = generatePkcePair();

    expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const expected = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(codeChallenge).toBe(expected);
  });

  it("generates a fresh pair on every call", () => {
    const a = generatePkcePair();
    const b = generatePkcePair();
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
  });
});

describe("discoverOAuthMetadata", () => {
  it("fetches and caches the well-known metadata document", async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(jsonResponse(METADATA));

    const first = await discoverOAuthMetadata();
    const second = await discoverOAuthMetadata();

    expect(first).toEqual(METADATA);
    expect(second).toEqual(METADATA);
    expect(mock).toHaveBeenCalledTimes(1); // second call served from cache
    expect(mock).toHaveBeenCalledWith(
      "https://mcp.silpo.ua/.well-known/oauth-authorization-server",
      expect.anything(),
    );
  });
});

describe("buildAuthorizationUrl / consumeAuthorizationState", () => {
  it("builds a PKCE S256 authorize URL and stores state → verifier for one-time consumption", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientAlive());
    const clock = { now: 1_700_000_000_000 };
    const db = makeStateDb(clock);

    const { url, state } = await buildAuthorizationUrl({
      userId: "user-1",
      redirectUri: "https://api.example.com/api/silpo/callback",
      query: db.query,
    });

    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      METADATA.authorization_endpoint,
    );
    expect(parsed.searchParams.get("response_type")).toBe("code");
    expect(parsed.searchParams.get("client_id")).toBe("test-client-id");
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("state")).toBe(state);
    expect(parsed.searchParams.get("code_challenge")).toBeTruthy();

    const consumed = await consumeAuthorizationState(state, db.query);
    expect(consumed).toMatchObject({
      userId: "user-1",
      redirectUri: "https://api.example.com/api/silpo/callback",
    });
    expect(consumed?.codeVerifier).toBeTruthy();

    // One-time use: consuming again returns null.
    expect(await consumeAuthorizationState(state, db.query)).toBeNull();
  });

  it("returns null for an unknown state", async () => {
    const db = makeStateDb({ now: 1_700_000_000_000 });
    expect(
      await consumeAuthorizationState("never-issued", db.query),
    ).toBeNull();
  });

  it("refuses a state older than the TTL", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientAlive());
    const clock = { now: 1_700_000_000_000 };
    const db = makeStateDb(clock);

    const { state } = await buildAuthorizationUrl({
      userId: "user-1",
      redirectUri: "https://api.example.com/api/silpo/callback",
      query: db.query,
    });

    clock.now += 11 * 60 * 1000; // TTL — 10 хвилин
    expect(await consumeAuthorizationState(state, db.query)).toBeNull();
  });

  it("survives a process restart — the state lives in PG, not in memory", async () => {
    // Регресія: доки мапа була в памʼяті процесу, будь-який редеплой у
    // 10-хвилинне вікно авторизації повертав людину в `invalid_state`.
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientAlive());
    const clock = { now: 1_700_000_000_000 };
    const db = makeStateDb(clock);

    const { state } = await buildAuthorizationUrl({
      userId: "user-1",
      redirectUri: "https://api.example.com/api/silpo/callback",
      query: db.query,
    });

    // Новий інстанс модуля = новий процес: увесь in-process стан втрачено.
    vi.resetModules();
    const restarted = await import("./oauth.js");

    const consumed = await restarted.consumeAuthorizationState(state, db.query);
    expect(consumed).toMatchObject({ userId: "user-1" });
  });

  it("sweeps expired rows when a new authorization starts", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockImplementation(async () => clientAlive());
    const clock = { now: 1_700_000_000_000 };
    const db = makeStateDb(clock);

    await buildAuthorizationUrl({
      userId: "user-1",
      redirectUri: "https://api.example.com/api/silpo/callback",
      query: db.query,
    });
    expect(db.size()).toBe(1);

    clock.now += 11 * 60 * 1000;
    await buildAuthorizationUrl({
      userId: "user-1",
      redirectUri: "https://api.example.com/api/silpo/callback",
      query: db.query,
    });

    expect(db.size()).toBe(1); // протухлий підметено, лишився новий
  });
});
describe("забутий client_id (інцидент 2026-12-31)", () => {
  const REDIRECT_URI = "https://api.example.com/api/silpo/callback";
  const connect = (db: ReturnType<typeof makeStateDb>) =>
    buildAuthorizationUrl({
      userId: "user-1",
      redirectUri: REDIRECT_URI,
      query: db.query,
    });
  const clientIdOf = (url: string) =>
    new URL(url).searchParams.get("client_id");

  it("реєструє нового клієнта і веде на сторінку входу вже з ним", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientForgotten())
      .mockResolvedValueOnce(jsonResponse({ client_id: "client-b" }, 201));
    const db = makeStateDb({ now: 1_700_000_000_000 });

    const { url } = await connect(db);

    expect(clientIdOf(url)).toBe("client-b");
    const [registerUrl, init] = mock.mock.calls[2] as [string, RequestInit];
    expect(registerUrl).toBe(METADATA.registration_endpoint);
    expect(JSON.parse(init.body as string)).toMatchObject({
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
    });
    expect(mocks.captureMessage).toHaveBeenCalledTimes(1);
  });

  it("обмін коду й refresh після заміни йдуть з новим client_id", async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(jsonResponse(METADATA));
    mock.mockImplementation(async () => jsonResponse({ access_token: "at" }));
    const db = makeStateDb({ now: 1_700_000_000_000 });
    db.clients.set("test-client-id", "client-b");

    await exchangeCode({
      code: "c",
      codeVerifier: "v",
      redirectUri: REDIRECT_URI,
      query: db.query,
    });
    await refreshTokens("rt-1", db.query);

    const sent = mock.mock.calls
      .slice(1)
      .map(([, init]) =>
        new URLSearchParams((init as RequestInit).body as string).get(
          "client_id",
        ),
      );
    expect(sent).toEqual(["client-b", "client-b"]);
  });

  it("заміну теж можуть забути: реєструє наступного клієнта", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientForgotten())
      .mockResolvedValueOnce(jsonResponse({ client_id: "client-c" }, 201));
    const db = makeStateDb({ now: 1_700_000_000_000 });
    db.clients.set("test-client-id", "client-b");

    expect(clientIdOf((await connect(db)).url)).toBe("client-c");
    expect(db.clients.get("test-client-id")).toBe("client-c");
  });

  it("metadata, проба й реєстрація йдуть із власним User-Agent, не з `node`", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientForgotten())
      .mockResolvedValueOnce(jsonResponse({ client_id: "client-b" }, 201));

    await connect(makeStateDb({ now: 1_700_000_000_000 }));

    expect(mock).toHaveBeenCalledTimes(3);
    for (const [, init] of mock.mock.calls as Array<[string, RequestInit]>) {
      expect(new Headers(init.headers).get("user-agent")).toMatch(
        /^Sergeant\//,
      );
    }
  });

  it("паралельний /connect бере клієнта переможця, а не свого", async () => {
    const mock = fetchMock();
    const db = makeStateDb({ now: 1_700_000_000_000 });
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientForgotten())
      .mockImplementationOnce(async () => {
        db.clients.set("test-client-id", "client-winner");
        return jsonResponse({ client_id: "client-loser" }, 201);
      });

    expect(clientIdOf((await connect(db)).url)).toBe("client-winner");
  });

  it.each([
    ["503", async () => new Response("down", { status: 503 })],
    ["429", async () => jsonResponse({ error: "slow_down" }, 429)],
    [
      "збій мережі",
      async () => {
        throw new Error("network");
      },
    ],
  ])("%s на пробі не міняє клієнта", async (_name, probe) => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockImplementationOnce(probe);
    const db = makeStateDb({ now: 1_700_000_000_000 });

    expect(clientIdOf((await connect(db)).url)).toBe("test-client-id");
    expect(mock).toHaveBeenCalledTimes(2);
    expect(db.clients.size).toBe(0);
  });

  it("реєстрація не вдалась: помилка, а не редірект у глухий кут", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(clientForgotten())
      .mockResolvedValueOnce(new Response("no", { status: 500 }));
    const db = makeStateDb({ now: 1_700_000_000_000 });

    await expect(connect(db)).rejects.toThrow(/DCR failed: HTTP 500/);
    expect(db.size()).toBe(0);
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      "Silpo forgot our OAuth client, re-registration failed",
      expect.objectContaining({ level: "error" }),
    );
  });
});

describe("exchangeCode", () => {
  it("posts the PKCE grant and parses the token response", async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(jsonResponse(METADATA)).mockResolvedValueOnce(
      jsonResponse({
        access_token: "at-1",
        refresh_token: "rt-1",
        expires_in: 3600,
        token_type: "Bearer",
      }),
    );

    const tokens = await exchangeCode({
      code: "auth-code",
      codeVerifier: "verifier-123",
      redirectUri: "https://api.example.com/api/silpo/callback",
    });

    expect(tokens).toMatchObject({
      access_token: "at-1",
      refresh_token: "rt-1",
    });
    const [, tokenInit] = mock.mock.calls[1] as [string, RequestInit];
    const sentBody = new URLSearchParams(tokenInit.body as string);
    expect(sentBody.get("grant_type")).toBe("authorization_code");
    expect(sentBody.get("code_verifier")).toBe("verifier-123");
    expect(sentBody.get("client_id")).toBe("test-client-id");
  });

  it("throws (never silently swallows) on a non-2xx token response", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(new Response("invalid_grant", { status: 400 }));

    await expect(
      exchangeCode({
        code: "bad-code",
        codeVerifier: "verifier-123",
        redirectUri: "https://api.example.com/api/silpo/callback",
      }),
    ).rejects.toThrow(/HTTP 400/);
  });
});

describe("refreshTokens", () => {
  it("posts grant_type=refresh_token", async () => {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(
        jsonResponse({ access_token: "at-2", expires_in: 3600 }),
      );

    const tokens = await refreshTokens("rt-1");

    expect(tokens).toMatchObject({ access_token: "at-2" });
    const [, tokenInit] = mock.mock.calls[1] as [string, RequestInit];
    const sentBody = new URLSearchParams(tokenInit.body as string);
    expect(sentBody.get("grant_type")).toBe("refresh_token");
    expect(sentBody.get("refresh_token")).toBe("rt-1");
  });
});

describe("refreshTokens — типізована помилка token-ендпоінта (rel-23)", () => {
  beforeEach(() => {
    __silpoOAuthTestHooks().clearMetadataCache();
  });

  async function refreshFailure(res: Response): Promise<unknown> {
    const mock = fetchMock();
    mock
      .mockResolvedValueOnce(jsonResponse(METADATA))
      .mockResolvedValueOnce(res);
    return refreshTokens("rt-1").then(
      () => {
        throw new Error("очікували відмову");
      },
      (e: unknown) => e,
    );
  }

  it("400 + {error:'invalid_grant'} → SilpoOAuthHttpError з кодом, остаточна відмова", async () => {
    const err = await refreshFailure(
      jsonResponse({ error: "invalid_grant" }, 400),
    );
    expect(err).toBeInstanceOf(SilpoOAuthHttpError);
    expect(err).toMatchObject({ status: 400, oauthError: "invalid_grant" });
    expect(isDefinitiveRefreshRejection(err)).toBe(true);
  });

  it("503 → статус у помилці, не остаточна відмова", async () => {
    const err = await refreshFailure(new Response("down", { status: 503 }));
    expect(err).toMatchObject({ status: 503, oauthError: null });
    expect(isDefinitiveRefreshRejection(err)).toBe(false);
  });

  it("400 без тіла → остаточна, 400 з іншим кодом → ні", async () => {
    expect(isDefinitiveRefreshRejection(new SilpoOAuthHttpError(400))).toBe(
      true,
    );
    expect(
      isDefinitiveRefreshRejection(
        new SilpoOAuthHttpError(400, "temporarily_unavailable"),
      ),
    ).toBe(false);
    expect(isDefinitiveRefreshRejection(new SilpoOAuthHttpError(429))).toBe(
      false,
    );
    expect(isDefinitiveRefreshRejection(new Error("network"))).toBe(false);
  });
});
