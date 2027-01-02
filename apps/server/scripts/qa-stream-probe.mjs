// Status: Active. Лише для одноразового локального стенда qa-lifecycle.
import { get } from "node:http";
import { setMaxListeners } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

async function subscribe(base, cookie, signal, since = 0) {
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
  const response = await new Promise((resolve, reject) =>
    get(
      base + "/api/v2/sync/stream?since=" + since,
      {
        headers: {
          Cookie: cookie,
          Accept: "text/event-stream",
          "X-Requested-With": "XMLHttpRequest",
        },
        signal,
        agent: false,
      },
      resolve,
    ).on("error", reject),
  );
  assert.equal(response.statusCode, 200);
  const state = { ops: [], ready: false, ended: false };
  const body = response.setEncoding("utf8");
  const stop = () => body.destroy();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  async function consume() {
    let buffer = "";
    for await (const chunk of body) {
      const frames = (buffer + chunk).split(/\r?\n\r?\n/);
      buffer = frames.pop();
      for (const frame of frames) {
        if (/^event: caught_up$/m.test(frame)) state.ready = true;
        if (/^event: op$/m.test(frame)) {
          const data = JSON.parse(frame.match(/^data: (.+)$/m)[1]);
          state.ops.push({ id: data.id, row: data.row.id });
          state.lastOpAt = performance.now();
        }
      }
    }
  }
  state.done = consume()
    .catch((err) => {
      if (!signal.aborted) state.error = err;
    })
    .finally(() => {
      signal.removeEventListener("abort", stop);
      state.ended = true;
    });
  while (!state.ready) {
    if (state.error) throw state.error;
    assert(!state.ended && !signal.aborted, "SSE closed before caught_up");
    await delay(25);
  }
  return state;
}

export async function probeStreams(origins, users, write) {
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(60000),
  ]);
  const live = new AbortController();
  const liveSignal = AbortSignal.any([signal, live.signal]);
  setMaxListeners(users.length * 5 + 10, signal, liveSignal);
  try {
    const pairs = await Promise.all(
      users.map(async (user) => {
        const peerBase =
          origins[(origins.indexOf(user.base) + 1) % origins.length];
        const local = await subscribe(user.base, user.a, liveSignal);
        const peer = await subscribe(peerBase, user.a, liveSignal);
        return { user, peerBase, local, peer };
      }),
    );
    await write();
    await delay(3000);
    for (const { user, local, peer } of pairs) {
      for (const stream of [local, peer]) {
        if (stream.error) throw stream.error;
        assert(!stream.ended, "SSE closed during write");
      }
      assert.deepEqual(
        local.ops.map((o) => o.row).sort(),
        user.ops.map((o) => o.row.id).sort(),
      );
    }
    console.log("SSE live window complete");
    live.abort();
    await Promise.all(
      pairs.flatMap(({ local, peer }) => [local.done, peer.done]),
    );
    await Promise.all(
      pairs.map(async ({ user, peerBase, local }) => {
        const replay = await subscribe(peerBase, user.a, signal);
        assert.deepEqual(replay.ops, local.ops);
        assert(Number.isSafeInteger(replay.ops[1].id));
        const partial = await subscribe(
          peerBase,
          user.a,
          signal,
          replay.ops[1].id,
        );
        assert.deepEqual(partial.ops, replay.ops.slice(2));
      }),
    );
    const stats = (key) => {
      const times = pairs
        .filter((pair) => pair[key].ops.length === pair.user.ops.length)
        .map((pair) => pair[key].lastOpAt - pair.user.writeStart)
        .sort((a, b) => a - b);
      return {
        events: pairs.reduce((n, pair) => n + pair[key].ops.length, 0),
        complete: times.length,
        p95LastMs: times.length
          ? Math.round(times[Math.ceil(times.length * 0.95) - 1])
          : null,
      };
    };
    return {
      replicas: origins.length,
      windowMs: 3000,
      local: stats("local"),
      peer: stats("peer"),
      replay: pairs.reduce((n, p) => n + p.local.ops.length, 0),
      partial: pairs.reduce((n, p) => n + p.local.ops.length - 2, 0),
      liveOK: pairs.every(
        ({ local, peer }) =>
          JSON.stringify(peer.ops) === JSON.stringify(local.ops),
      ),
    };
  } finally {
    controller.abort();
  }
}

// Після перевірки відтворення відкриваємо нові потоки для фази читання.
// Кожен має підтвердити власну історію та залишатися відкритим до кінця піку.
export async function openPeakStreams(origins, users) {
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(120000),
  ]);
  setMaxListeners(users.length * 5 + 10, signal);
  try {
    const streams = await Promise.all(
      users.flatMap((user) => {
        const peer = origins[(origins.indexOf(user.base) + 1) % origins.length];
        return [user.base, peer].map(async (base) => {
          const stream = await subscribe(base, user.a, signal);
          assert.deepEqual(
            stream.ops.map((op) => op.row).sort(),
            user.ops.map((op) => op.row.id).sort(),
          );
          return stream;
        });
      }),
    );
    return {
      count() {
        for (const stream of streams) {
          if (stream.error) throw stream.error;
          assert(!stream.ended && !signal.aborted, "SSE closed during peak");
          assert.equal(stream.ops.length, 4, "unexpected extra SSE events");
        }
        return streams.length;
      },
      async close() {
        controller.abort();
        await Promise.all(streams.map((stream) => stream.done));
      },
    };
  } catch (error) {
    controller.abort();
    throw error;
  }
}
