// Status: Active. Лише для одноразового локального стенда qa-lifecycle.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

async function subscribe(base, cookie, signal, since = 0) {
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
  const response = await fetch(base + "/api/v2/sync/stream?since=" + since, {
    headers: {
      Cookie: cookie,
      Accept: "text/event-stream",
      "X-Requested-With": "XMLHttpRequest",
    },
    signal,
    redirect: "error",
  });
  assert.equal(response.status, 200);
  const state = { ops: [], ready: false, ended: false };
  const body = response.body.pipeThrough(new TextDecoderStream());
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
        }
      }
    }
  }
  state.done = consume()
    .catch((err) => {
      if (!signal.aborted) state.error = err;
    })
    .finally(() => {
      state.ended = true;
    });
  while (!state.ready) {
    if (state.error) throw state.error;
    assert(!state.ended && !signal.aborted, "SSE closed before caught_up");
    await delay(25);
  }
  return state;
}

export async function probeStreams(origins, user, write) {
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(30000),
  ]);
  try {
    const live = new AbortController();
    const liveSignal = AbortSignal.any([signal, live.signal]);
    const local = await subscribe(user.base, user.a, liveSignal);
    const peerBase = origins.find((base) => base !== user.base) ?? user.base;
    const peer = await subscribe(peerBase, user.a, liveSignal);
    await write();
    await delay(3000);
    const expected = user.ops.map((o) => o.row.id).sort();
    for (const stream of [local, peer]) {
      if (stream.error) throw stream.error;
      assert(!stream.ended, "SSE closed during write");
    }
    assert.deepEqual(local.ops.map((o) => o.row).sort(), expected);
    live.abort();
    await Promise.all([local.done, peer.done]);
    const replay = await subscribe(peerBase, user.a, signal);
    assert.deepEqual(replay.ops, local.ops);
    assert(Number.isSafeInteger(replay.ops[1].id));
    const partial = await subscribe(peerBase, user.a, signal, replay.ops[1].id);
    assert.deepEqual(partial.ops, replay.ops.slice(2));
    return {
      replicas: origins.length,
      windowMs: 3000,
      local: local.ops.length,
      peer: peer.ops.length,
      replay: replay.ops.length,
      partial: partial.ops.length,
      liveOK: JSON.stringify(peer.ops) === JSON.stringify(local.ops),
    };
  } finally {
    controller.abort();
  }
}
