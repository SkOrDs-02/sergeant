// Status: Active. Дочірній процес ізольованого стенда qa-lifecycle.mjs.
import assert from "node:assert/strict";
import { once } from "node:events";

assert(process.send && process.env.NODE_ENV === "test");
const db = new URL(process.env.DATABASE_URL);
assert(
  ["localhost", "127.0.0.1", "[::1]"].includes(db.hostname) &&
    db.pathname === "/hub_test",
);
process.on("disconnect", () => process.exit(0));
const { createApp } = await import("../src/app.ts");
const { pool } = await import("../src/db.ts");
const server = createApp().listen(0, "127.0.0.1");
server.keepAliveTimeout = 90000;
await once(server, "listening");
let sample, timer;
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
process.on("message", (command) => {
  if (command === "begin") {
    sample = {
      received: 0,
      closed: 0,
      statuses: {},
      times: [],
      maxWaiting: 0,
      start: performance.eventLoopUtilization(),
    };
    timer = setInterval(() => {
      sample.maxWaiting = Math.max(sample.maxWaiting, pool.waitingCount);
    }, 10);
    process.send("ok");
  } else if (command === "end") {
    clearInterval(timer);
    const { times, start, ...stats } = sample;
    sample = undefined;
    const elu = performance.eventLoopUtilization(start).utilization;
    times.sort((a, b) => a - b);
    process.send({
      ...stats,
      elu,
      serverP95ms: times.length
        ? Math.round(times[Math.ceil(times.length * 0.95) - 1])
        : null,
    });
  }
});
process.send(server.address().port);
