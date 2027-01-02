import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SYNC_PROTOCOL_QUERY_PARAM,
  SYNC_PROTOCOL_VERSION,
} from "@sergeant/shared";
import { ApiError } from "../ApiError";
import { createHttpClient, type HttpClient } from "../httpClient";
import { createSyncV2Endpoints, SYNC_V2_REQUEST_TIMEOUT_MS } from "./syncV2";
import { isSyncCursorExpiredError } from "./syncV2.snapshot";

it("forwards the origin device ID on pull", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ ops: [] }));
  await createSyncV2Endpoints(createHttpClient({ fetchImpl })).pullV2(12, {
    originDeviceId: "device-1",
    limit: 50,
  });
  const [url, request] = fetchImpl.mock.calls[0] ?? [];
  expect(String(url)).toContain("since=12");
  expect(String(url)).toContain("limit=50");
  expect(new Headers(request?.headers).get("X-Origin-Device-Id")).toBe(
    "device-1",
  );
});

it.each([undefined, null, "expired", { code: "route_retired" }])(
  "does not trigger snapshot recovery for an unrelated 410 response (%j)",
  (body) => {
    expect(
      isSyncCursorExpiredError(
        new ApiError({
          kind: "http",
          status: 410,
          message: "Gone",
          url: "/api/v2/sync/pull",
          body,
        }),
      ),
    ).toBe(false);
  },
);

it("does not treat a local exception as an expired sync cursor", () => {
  expect(isSyncCursorExpiredError(new Error("Client offline"))).toBe(false);
});

describe("pushV2 · версія протоколу (data-48)", () => {
  it("шле версію query-параметром (не заголовком - CORS старого бекенду)", async () => {
    const post = vi.fn(async () => ({}));
    const api = createSyncV2Endpoints({ post } as unknown as HttpClient);

    await api.pushV2([]);
    await api.pushV2([], { originDeviceId: "dev-1" });

    const calls = post.mock.calls as unknown as Array<
      [string, unknown, { query: Record<string, unknown>; headers?: unknown }]
    >;
    expect(calls[0]![2].query).toEqual({
      [SYNC_PROTOCOL_QUERY_PARAM]: SYNC_PROTOCOL_VERSION,
    });
    expect(calls[0]![2].headers).toBeUndefined();
    expect(calls[1]![2].headers).toEqual({ "X-Origin-Device-Id": "dev-1" });
  });
});

describe("pushV2/pullV2 · таймаут запиту (rel-27)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** fetch, що ніколи не відповідає сам: завершується лише через abort. */
  function hangingFetch() {
    return vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    ) as unknown as typeof fetch;
  }

  type Api = ReturnType<typeof createSyncV2Endpoints>;

  it.each([
    ["pushV2", (api: Api) => api.pushV2([])],
    ["pullV2", (api: Api) => api.pullV2(0)],
  ])(
    "%s без відповіді сервера падає ApiError після стелі, а не висить",
    async (_name, call) => {
      vi.useFakeTimers();
      const api = createSyncV2Endpoints(
        createHttpClient({ fetchImpl: hangingFetch() }),
      );

      let settled = false;
      const caught = call(api)
        .catch((e: unknown) => e)
        .finally(() => {
          settled = true;
        });

      await vi.advanceTimersByTimeAsync(SYNC_V2_REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      const err = await caught;
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).kind).toBe("aborted");
    },
  );

  it("стелю можна перевизначити через opts.timeoutMs", async () => {
    const post = vi.fn(async () => ({}));
    const get = vi.fn(async () => ({}));
    const api = createSyncV2Endpoints({ post, get } as unknown as HttpClient);

    await api.pushV2([]);
    await api.pushV2([], { timeoutMs: 5_000 });
    await api.pullV2(0, { timeoutMs: 7_000 });

    const posts = post.mock.calls as unknown as Array<
      [string, unknown, { timeoutMs?: number }]
    >;
    const gets = get.mock.calls as unknown as Array<
      [string, { timeoutMs?: number }]
    >;
    expect(posts[0]![2].timeoutMs).toBe(SYNC_V2_REQUEST_TIMEOUT_MS);
    expect(posts[1]![2].timeoutMs).toBe(5_000);
    expect(gets[0]![1].timeoutMs).toBe(7_000);
  });
});
