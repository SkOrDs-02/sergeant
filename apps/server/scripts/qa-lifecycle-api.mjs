// Status: Active. Дочірній процес ізольованого стенда qa-lifecycle.mjs.
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import { maxTimerOverrun, summarizePoolTrace } from "./qa-pool-trace.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Session } from "node:inspector/promises";

assert(process.send && process.env.NODE_ENV === "test");
const db = new URL(process.env.DATABASE_URL);
assert(
  ["localhost", "127.0.0.1", "[::1]"].includes(db.hostname) &&
    db.pathname === "/hub_test",
);
process.on("disconnect", () => process.exit(0));
const { createApp } = await import("../src/app.ts");
const { pool } = await import("../src/db.ts");
const { connectRedis, getRedis } = await import("../src/lib/redis.ts");
if (process.env.REDIS_URL) {
  assert(new URL(process.env.REDIS_URL).hostname === "127.0.0.1");
  connectRedis();
  const client = getRedis();
  assert(client);
  if (client.status !== "ready")
    await once(client, "ready", { signal: AbortSignal.timeout(15000) });
  assert.equal(await client.ping(), "PONG");
}
const tracing = process.argv.includes("--tracePool");
const context = new AsyncLocalStorage();
const app = createApp();
const leases = new WeakMap();
if (tracing) {
  pool.on("release", (_error, client) => {
    const span = leases.get(client);
    if (!span) return;
    span.release = performance.now();
    leases.delete(client);
  });
}
const intervalMs = 10;
let sample, timer;
function traceRequest(req, res) {
  const current = sample;
  if (!current) return app(req, res);
  const start = performance.now();
  const state = { spans: [], finished: false };
  res.once("finish", () => {
    const end = performance.now();
    state.finished = true;
    current.poolTraces.push({
      ...summarizePoolTrace(start, end, state.spans),
      maxTimerOverrunMs: maxTimerOverrun(start, end, current.ticks, intervalMs),
    });
  });
  return context.run(state, () => app(req, res));
}
const server = createServer(tracing ? traceRequest : app).listen(
  0,
  "127.0.0.1",
);
server.keepAliveTimeout = 90000;
await once(server, "listening");
// pool.query отримує з'єднання через callback, явний connect — також через Promise.
const connect = pool.connect.bind(pool);
pool.connect = (callback) => {
  const s = sample;
  if (!s) return callback ? connect(callback) : connect();
  const start = performance.now();
  const state = context.getStore();
  const span =
    state && !state.finished ? { start, end: null, release: null } : null;
  if (span) state.spans.push(span);
  if (tracing) s.started++;
  const record = (client) => {
    const end = performance.now();
    s.waits.push(end - start);
    if (span) {
      span.end = end;
      if (client) leases.set(client, span);
      else span.release = end;
    }
  };
  if (callback)
    return connect((...args) => {
      record(args[1]);
      if (tracing) context.run(state, callback, ...args);
      else callback(...args);
    });
  if (!span) return connect().finally(record);
  return connect().then(
    (client) => {
      record(client);
      return client;
    },
    (error) => {
      record();
      throw error;
    },
  );
};
server.prependListener("request", (_req, res) => {
  const s = sample;
  if (!s) return;
  const start = performance.now();
  s.received++;
  res.once("finish", () => {
    s.times.push(performance.now() - start);
    s.statuses[res.statusCode] = (s.statuses[res.statusCode] ?? 0) + 1;
  });
  res.once("close", () => {
    if (!res.writableFinished) s.closed++;
  });
});
// Локальна сесія V8 без мережевого порту. Не зберігаємо абсолютні шляхи.
const profiler = process.argv.includes("--profile") ? new Session() : null;
if (profiler) {
  profiler.connect();
  await profiler.post("Profiler.enable");
}
function cpuSummary({ nodes }) {
  const hits = new Map();
  let total = 0;
  for (const {
    hitCount,
    callFrame: { url, functionName },
  } of nodes) {
    if (!hitCount) continue;
    const pkg = url.split("/node_modules/").at(-1);
    const label = url.includes("/node_modules/")
      ? pkg
          .split("/")
          .slice(0, pkg.startsWith("@") ? 2 : 1)
          .join("/")
      : url.startsWith("node:")
        ? url
        : url
          ? url.split("/").at(-1)
          : functionName || "anonymous";
    hits.set(label, (hits.get(label) ?? 0) + hitCount);
    total += hitCount;
  }
  return { total, top: [...hits].sort((a, b) => b[1] - a[1]).slice(0, 15) };
}
process.on("message", async (command) => {
  if (command === "evalCount") {
    const info = await getRedis().info("commandstats");
    process.send(Number(info.match(/cmdstat_eval:calls=(\d+)/)?.[1] ?? 0));
    return;
  }
  if (command === "begin") {
    await profiler?.post("Profiler.start");
    sample = {
      received: 0,
      closed: 0,
      statuses: {},
      times: [],
      waits: [],
      ...(tracing
        ? {
            poolTraces: [],
            started: 0,
            ticks: [],
            timerStart: performance.now(),
          }
        : {}),
      maxWaiting: 0,
      start: performance.eventLoopUtilization(),
    };
    timer = setInterval(() => {
      if (tracing) sample.ticks.push(performance.now());
      sample.maxWaiting = Math.max(sample.maxWaiting, pool.waitingCount);
    }, intervalMs);
    process.send("ok");
  } else if (command === "end") {
    clearInterval(timer);
    const { times, waits, start, ticks, timerStart, ...stats } = sample;
    if (tracing) {
      const end = performance.now();
      stats.timerWindow = {
        durationMs: end - timerStart,
        maxTimerOverrunMs: maxTimerOverrun(timerStart, end, ticks, intervalMs),
      };
    }
    sample = undefined;
    const elu = performance.eventLoopUtilization(start).utilization;
    if (profiler)
      stats.cpu = cpuSummary((await profiler.post("Profiler.stop")).profile);
    times.sort((a, b) => a - b);
    waits.sort((a, b) => a - b);
    process.send({
      ...stats,
      times,
      waits,
      elu,
      checkouts: waits.length,
      poolSize: pool.options.max,
      acquireP95ms: waits.length
        ? Number(waits[Math.ceil(waits.length * 0.95) - 1].toFixed(2))
        : null,
      serverP95ms: times.length
        ? Math.round(times[Math.ceil(times.length * 0.95) - 1])
        : null,
    });
  }
});
process.send(server.address().port);
