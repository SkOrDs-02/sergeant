/**
 * Status: Active. Ізольований цикл користувача, без зовнішніх ключів і URL.
 * З apps/server: node --import tsx scripts/qa-lifecycle.mjs 1000
 * Другий аргумент задає ширину піку. --cold відкриває нові TCP-з'єднання.
 * --streamProbe для 2–50 користувачів вмикає SSE лише на стенді (ADR-0065).
 * Для порівняння з одним процесом додати --replicas 2 --poolSize 5.
 * --streamLog з --streamProbe читає спільний журнал PostgreSQL (ADR-0108).
 * В обох режимах --streamProbe пауза 3 с до прогріву й 150 мс перед кожним піком.
 * --openStreams тримає по два потоки на акаунт упродовж усіх піків.
 * Код 1 після очищення, якщо за 3 с інший потік не отримав усі події.
 * --tracePool додає до кожної репліки тривалості очікувань за запитами без ідентифікаторів.
 * --cookies передає всі непорожні cookie другого входу. Потрібен локальний Docker.
 */
import { openPeakStreams, probeStreams } from "./qa-stream-probe.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { Agent, get } from "node:http";
import { fork } from "node:child_process";
import { strict as assert } from "node:assert";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const {
  positionals,
  values: {
    openStreams,
    streamLog,
    streamProbe,
    cold,
    cookies,
    poolSize,
    profile,
    tracePool,
    replicas,
    repeat,
    redis,
    holdBack,
  },
} = parseArgs({
  allowPositionals: true,
  options: {
    openStreams: { type: "boolean", default: false },
    streamLog: { type: "boolean", default: false },
    streamProbe: { type: "boolean", default: false },
    cold: { type: "boolean", default: false },
    cookies: { type: "boolean", default: false },
    poolSize: { type: "string" },
    tracePool: { type: "boolean", default: false },
    profile: { type: "boolean", default: false },
    replicas: { type: "string", default: "1" },
    repeat: { type: "string", default: "1" },
    redis: { type: "boolean", default: false },
    holdBack: { type: "boolean", default: false },
  },
});
assert(
  positionals.length <= 2,
  "Expected [count] [peak] [--cold] [--cookies] [--poolSize N] [--replicas N] [--repeat N] [--profile] [--tracePool] [--redis] [--holdBack] [--streamProbe] [--streamLog] [--openStreams]",
);
if (poolSize !== undefined)
  assert(/^(?:[1-9]|[1-5][0-9]|60)$/.test(poolSize), "poolSize must be 1..60");
const count = Number(positionals[0] ?? 5);
assert(
  /^[1-4]$/.test(replicas) && Number(replicas) <= count,
  "replicas must be 1..4 and <= count",
);
assert(/^[1-5]$/.test(repeat), "repeat must be 1..5");
if (replicas !== "1")
  assert(
    poolSize && Number(poolSize) * Number(replicas) <= 60,
    "Specify --poolSize per replica, total <= 60",
  );
const peak = Number(positionals[1] ?? count);
const peaks = [];
let streams, peakConnections;
if (openStreams) assert(streamProbe, "openStreams requires streamProbe");
if (streamLog) assert(streamProbe, "streamLog requires streamProbe");
if (streamProbe)
  assert(count >= 2 && count <= 50, "streamProbe needs 2..50 users");
const deferred = { users: 0, retries: 0 };
for (const n of [count, peak])
  assert(Number.isInteger(n) && n > 0 && n <= count && count <= 1000);
for (const key of Object.keys(process.env)) {
  if (
    !/^(path|home|userprofile|systemroot|windir|comspec|pathext|appdata|localappdata|temp|tmp|programdata|programfiles|os)$/i.test(
      key,
    )
  )
    delete process.env[key];
}
Object.assign(process.env, {
  NODE_ENV: "test",
  ...(streamLog ? { SYNC_V2_STREAM_LOG: "true" } : {}),
  ...(streamProbe ? { SYNC_V2_STREAM_ENABLED: "true" } : {}),
  LOG_LEVEL: "fatal",
  ...(poolSize === undefined ? {} : { PG_POOL_SIZE: poolSize }),
  BETTER_AUTH_SECRET: randomBytes(40).toString("hex"),
  BETTER_AUTH_URL: "http://localhost:3000",
});
process.env.DOCKER_HOST =
  process.platform === "win32"
    ? "npipe:////./pipe/docker_engine"
    : "unix:///var/run/docker.sock";
const { bootIntegrationHarness, shutdownIntegrationHarness } =
  await import("../src/test/createIntegrationApp.ts");
const users = Array.from({ length: count }, (_, i) => ({
  i,
  email: "qa.mass." + i + "@example.com",
  password: randomBytes(24).toString("hex"),
}));
let stage;
let redisContainer;
const servers = [];
let timerControl;
// Для p95 об’єднуємо вихідні виміри, а не перцентилі різних процесів.
function aggregate(reports) {
  const replicas = reports.map(
    ({ times: _times, waits: _waits, ...stats }) => stats,
  );
  if (replicas.length === 1) return replicas[0];
  function p95(field) {
    const values = reports.flatMap((r) => r[field]).sort((a, b) => a - b);
    return values.length
      ? Number(values[Math.ceil(values.length * 0.95) - 1].toFixed(2))
      : null;
  }
  const statuses = {};
  for (const r of replicas)
    for (const [code, n] of Object.entries(r.statuses))
      statuses[code] = (statuses[code] ?? 0) + n;
  const sum = (key) => replicas.reduce((total, r) => total + r[key], 0);
  return {
    replicas,
    received: sum("received"),
    closed: sum("closed"),
    statuses,
    checkouts: sum("checkouts"),
    poolSize: sum("poolSize"),
    serverP95ms: p95("times"),
    acquireP95ms: p95("waits"),
  };
}
function responseFromApi(server, command) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => fail(Error("API IPC timeout")), 90000);
    function cleanup() {
      clearTimeout(timeout);
      server.off("message", done);
      server.off("exit", fail);
      server.off("error", fail);
    }
    function done(value) {
      cleanup();
      resolve(value);
    }
    function fail(error) {
      cleanup();
      reject(error instanceof Error ? error : Error("API exited " + error));
    }
    server.once("message", done);
    server.once("exit", fail);
    server.once("error", fail);
    if (command) server.send(command);
  });
}
const times = {},
  completed = {},
  burstFailures = {};
// Відкриваємо з'єднання поступово. Пік вимірює обробку HTTP, а не чергу TCP.
function connectedPull(u, path, headers, expectReuse) {
  return new Promise((resolve, reject) => {
    const request = get(
      u.base + path,
      { agent: u.agent, headers, signal: AbortSignal.timeout(60000) },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (part) => {
          body += part;
        });
        response.on("error", reject);
        response.on("end", () => {
          if (expectReuse !== request.reusedSocket)
            return reject(Error("unexpected socket reuse state"));
          resolve({
            status: response.statusCode,
            json: async () => JSON.parse(body),
          });
        });
      },
    );
    request.on("error", reject);
  });
}
async function call(
  u,
  name,
  path,
  body,
  cookie,
  device = "a",
  method = body ? "POST" : "GET",
  statuses = [200],
) {
  const headers = {
    "X-Requested-With": "XMLHttpRequest",
    "x-origin-device-id": device + "-" + u.i,
    // createApp довіряє локальному проксі. Окрема синтетична адреса на персону.
    "X-Forwarded-For":
      "10.19." + Math.floor(u.i / 250) + "." + (1 + (u.i % 250)),
  };
  if (cookie) headers.Cookie = cookie;
  if (body) headers["Content-Type"] = "application/json";
  const start = performance.now();
  const res = u.agent
    ? await connectedPull(u, path, headers, !cold && name !== "warm")
    : await fetch(u.base + path, {
        method,
        headers,
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      });
  const data = await res.json();
  (times[name] ??= []).push(performance.now() - start);
  if (!statuses.includes(res.status))
    throw Error(
      name +
        " HTTP " +
        res.status +
        " " +
        String(data?.code ?? data?.error?.code ?? "").slice(0, 48),
    );
  if (name === "signup" || name === "login") {
    assert(data.user?.email === u.email, name + " identity");
    if (u.id) assert(data.user.id === u.id, "login identity");
    u.id = data.user.id;
    const session = res.headers
      .getSetCookie()
      .map((s) => s.split(";")[0])
      .find((s) => s.split("=")[0].endsWith("session_token"));
    assert(session, name + " session");
    if (cookies && name === "login")
      return res.headers
        .getSetCookie()
        .map((s) => s.split(";")[0])
        .filter((s) => !s.endsWith("="))
        .join("; ");
    return session;
  }
  return data;
}
async function phase(label, width, fn) {
  stage = label;
  let index = 0,
    failed;
  completed[label] = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, count) }, async () => {
      while (!failed && index < count) {
        const u = users[index++];
        try {
          if ((await fn(u)) === false) continue;
          if (++completed[label] % 100 === 0)
            console.log(label, completed[label]);
        } catch (e) {
          failed ??= e;
        }
      }
    }),
  );
  if (failed) throw failed;
  console.log(label, "succeeded", completed[label], "/", count);
}
function makeOps(u) {
  const ts = new Date().toISOString();
  return Object.entries({
    routine_entries: { name: "QA " + u.i, completed_at: ts },
    fizruk_measurements: { measured_at: ts, weight_kg: 60 + (u.i % 40) },
    nutrition_meals: {
      eaten_at: ts,
      meal_type: "lunch",
      name: "QA " + u.i,
      kcal: 300 + (u.i % 99),
      protein_g: 12.5,
    },
    finyk_budgets: { data_json: { categoryId: "food", limit: 1000 + u.i } },
  }).map(([table, row]) => ({
    table,
    op: "insert",
    client_ts: ts,
    idempotency_key: randomUUID(),
    row: { id: randomUUID(), user_id: u.id, ...row },
  }));
}
async function pull(u, name) {
  const r = await call(
    u,
    name,
    "/api/v2/sync/pull?since=0&limit=500",
    undefined,
    u.b,
    "b",
  );
  assert(Array.isArray(r.ops), "pull shape");
  for (const o of r.ops)
    assert(!o.row?.user_id || o.row.user_id === u.id, "foreign owner");
  for (const item of u.ops) {
    const rows = r.ops.filter((o) => o.table === item.table);
    assert(
      rows.length === 1 && rows[0].row.id === item.row.id,
      "wrong or duplicate " + item.table + " count=" + rows.length,
    );
    const row = rows[0].row;
    for (const key of ["name", "weight_kg", "kcal", "data_json"]) {
      if (Object.hasOwn(item.row, key))
        assert.deepEqual(
          row[key],
          item.row[key],
          "value " + item.table + " " + key,
        );
    }
  }
}
async function run() {
  const { pool, connectionUri } = await bootIntegrationHarness({
    app: false,
    statementStats: true,
  });
  assert(
    ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(connectionUri).hostname,
    ),
    "Docker must be local",
  );
  assert(
    await pool
      .query('SELECT count(*) AS n FROM "user"')
      .then((r) => Number(r.rows[0].n) === 0),
    "expected empty database",
  );
  await pool.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  if (redis) {
    const { GenericContainer } = await import("testcontainers");
    const password = randomBytes(32).toString("hex");
    redisContainer = await new GenericContainer("redis:7-alpine")
      .withCommand(["redis-server", "--requirepass", password, "--save", ""])
      .withExposedPorts(6379)
      .start();
    assert(["localhost", "127.0.0.1"].includes(redisContainer.getHost()));
    process.env.REDIS_URL = `redis://:${password}@127.0.0.1:${redisContainer.getMappedPort(6379)}`;
  }
  const origins = [];
  for (let i = 0; i < Number(replicas); i++) {
    const server = fork(new URL("./qa-lifecycle-api.mjs", import.meta.url), [
      ...(profile ? ["--profile"] : []),
      ...(tracePool ? ["--tracePool"] : []),
    ]);
    servers.push(server);
    const port = await responseFromApi(server);
    assert(Number.isInteger(port) && port > 0 && port <= 65535);
    origins.push("http://127.0.0.1:" + port);
  }
  for (const u of users) u.base = origins[u.i % origins.length];
  await phase("register", 4, async (u) => {
    u.a = await call(u, "signup", "/api/auth/sign-up/email", {
      email: u.email,
      password: u.password,
      name: "QA " + u.i,
    });
    const me = await call(u, "me", "/api/me", undefined, u.a);
    assert(me.user?.id === u.id, "identity");
  });
  assert(new Set(users.map((u) => u.id)).size === count, "unique ids");
  const write = () =>
    phase("write", 8, async (u) => {
      u.ops = makeOps(u);
      if (streamProbe) u.writeStart = performance.now();
      for (const name of ["push", "retry"]) {
        const data = await call(
          u,
          name,
          "/api/v2/sync/push",
          { ops: u.ops },
          u.a,
        );
        assert(
          data.accepted === 4,
          name +
            " " +
            JSON.stringify(
              data.results?.map((r) => [r.status, r.reason, r.code]),
            ),
        );
      }
    });
  if (streamProbe) {
    stage = "streamProbe";
    streams = { streamLog, ...(await probeStreams(origins, users, write)) };
    console.log("SSE", JSON.stringify(streams));
  } else await write();
  await phase("secondDevice", 4, async (u) => {
    u.b = await call(u, "login", "/api/auth/sign-in/email", {
      email: u.email,
      password: u.password,
    });
    assert(u.a !== u.b, "independent sessions");
    await pull(u, "pull");
  });
  if (openStreams) {
    stage = "openStreams";
    peakConnections = await openPeakStreams(origins, users);
  }
  // Обидва режими SSE мають однакові паузи перед вимірюваннями.
  if (streamProbe) {
    await pool.query("SELECT pg_stat_statements_reset()");
    await delay(3000);
    streams.idle3s = (
      await pool.query(
        `SELECT coalesce(sum(calls),0)::int AS polls,
          round(coalesce(sum(total_exec_time),0)::numeric,2)::float8 AS "totalMs"
        FROM pg_stat_statements
        WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
          AND query ILIKE '%sync_op_log%'
          AND query ILIKE '%WITH ORDINALITY%'
          AND query NOT ILIKE '%pg_stat_statements%'`,
      )
    ).rows[0];
    console.log(
      "active streams",
      peakConnections?.count() ?? 0,
      JSON.stringify(streams.idle3s),
    );
  }
  if (tracePool) {
    timerControl = fork(new URL("./qa-timer-control.mjs", import.meta.url));
    assert.equal(await responseFromApi(timerControl), "ready");
  }
  const widths = [50, 200]
    .filter((n) => n < peak)
    .concat(Array(Number(repeat)).fill(peak));
  let round = 0;
  for (const width of widths) {
    const connected = width === peak;
    if (connected) round++;
    const suffix = round > 1 ? "_" + round : "";
    if (connected) {
      for (const u of users)
        u.agent = new Agent({ keepAlive: true, maxSockets: 1 });
      if (!cold)
        await phase("warm" + suffix, 25, async (u) => {
          await pull(u, "warm");
        });
    }
    // Зсуваємо початок піків відносно секундного опитування журналу.
    if (streamProbe && connected) await delay(150);
    const retry = [];
    await pool.query("SELECT pg_stat_statements_reset()");
    const evalStart = redis
      ? await responseFromApi(servers[0], "evalCount")
      : 0;
    // Контрольне вікно охоплює обидва процеси API разом із керівними IPC.
    if (timerControl) await responseFromApi(timerControl, "begin");
    await Promise.all(
      servers.map((server) => responseFromApi(server, "begin")),
    );
    const label = "peak" + width + suffix;
    const begin = performance.now();
    await phase(label, width, async (u) => {
      try {
        await pull(u, label);
      } catch (e) {
        if (e.name === "AssertionError") throw e;
        const reason =
          label +
          " " +
          (e.cause?.code ?? e.code ?? e.name) +
          " " +
          String(e.message).slice(0, 80);
        burstFailures[reason] = (burstFailures[reason] ?? 0) + 1;
        retry.push(u);
        return false;
      }
    });
    const elapsedMs = Math.round(performance.now() - begin);
    const reports = await Promise.all(
      servers.map((server) => responseFromApi(server, "end")),
    );
    const stats = aggregate(reports);
    if (timerControl)
      stats.timerControl = await responseFromApi(timerControl, "end");
    if (peakConnections) stats.openStreams = peakConnections.count();
    if (redis) {
      stats.redisEvalCalls =
        (await responseFromApi(servers[0], "evalCount")) - evalStart;
      assert(stats.redisEvalCalls > 0, "Redis limiter inactive");
    }
    // З контейнера виходять тільки агрегати, без текстів запитів і параметрів.
    stats.sql = (
      await pool.query(`
      SELECT CASE
        WHEN query ILIKE '%sync_op_log%' AND query ILIKE '%WITH ORDINALITY%' THEN 'stream-poll'
        WHEN query ILIKE '%sync_op_log%' THEN 'sync'
        WHEN query ILIKE 'DELETE FROM rate_limit_buckets%' THEN 'rate-cleanup'
        WHEN query ILIKE '%rate_limit_buckets%' THEN 'rate'
        WHEN query ILIKE '%sync_audit_log%' THEN 'audit'
        WHEN query ILIKE 'SELECT deletion_requested_at FROM %' THEN 'guard'
        WHEN query ILIKE '%deletion_requested_at%' AND query ILIKE '%session%' THEN 'session-user'
        WHEN query ILIKE '%deletion_requested_at%' THEN 'user-projection'
        ELSE 'other' END AS category,
        sum(calls)::int AS calls,
        round(sum(total_exec_time)::numeric,2)::float8 AS "totalMs",
        round(max(max_exec_time)::numeric,2)::float8 AS "maxMs"
      FROM pg_stat_statements
      WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND query NOT ILIKE '%pg_stat_statements%'
      GROUP BY 1 ORDER BY 1
    `)
    ).rows;
    if (connected)
      for (const u of users) {
        u.agent.destroy();
        delete u.agent;
      }
    peaks.push({
      label,
      width,
      mode: connected ? (cold ? "cold" : "warm") : "pool",
      attempted: count,
      succeeded: completed[label],
      ...stats,
      elapsedMs,
    });
    console.log("peak report", JSON.stringify(peaks.at(-1)));
    for (const u of retry) await pull(u, "recovery");
  }
  await peakConnections?.close();
  peakConnections = undefined;
  await phase("update", 8, async (u) => {
    const item = u.ops.find((o) => o.table === "finyk_budgets");
    const edit = {
      ...item,
      op: "update",
      row: {
        ...item.row,
        data_json: { categoryId: "food", limit: 2500 + u.i },
      },
      client_ts: new Date().toISOString(),
      idempotency_key: randomUUID(),
    };
    // У контрольному прогоні фіксуємо xmin до запису першого бюджету.
    const blocker = holdBack && u.i === 0 ? await pool.connect() : null;
    let sync;
    try {
      if (blocker) {
        await blocker.query("BEGIN");
        await blocker.query("SELECT pg_current_xact_id()");
      }
      const result = await call(
        u,
        "edit",
        "/api/v2/sync/push",
        { ops: [edit] },
        u.b,
        "b",
      );
      assert(result.accepted === 1, "edit failed");
      sync = await call(
        u,
        "returnSync",
        "/api/v2/sync/pull?since=0&limit=500",
        undefined,
        u.a,
      );
      if (blocker) {
        assert.equal(sync.held_back, true, "watermark did not defer budget");
        assert(
          !sync.ops.some(
            (o) =>
              o.table === item.table && o.row?.data_json?.limit === 2500 + u.i,
          ),
          "budget visible before watermark",
        );
      }
    } finally {
      if (blocker) {
        try {
          await blocker.query("ROLLBACK");
        } finally {
          blocker.release();
        }
      }
    }
    // Як і syncEngineReader, не вважаємо сторінку з held_back завершеною.
    // Повторюємо лише явно відкладене читання, поза вимірами піка.
    if (sync.held_back === true) deferred.users++;
    for (const ms of [50, 100, 200, 400, 800]) {
      if (sync.held_back !== true) break;
      deferred.retries++;
      await delay(ms);
      sync = await call(
        u,
        "returnSyncDeferred",
        "/api/v2/sync/pull?since=0&limit=500",
        undefined,
        u.a,
      );
    }
    assert(sync.held_back !== true, "reverse sync still held back");
    const budget = sync.ops.filter((o) => o.table === item.table).at(-1);
    assert(
      budget?.row?.id === edit.row.id &&
        budget.row.data_json.limit === 2500 + u.i,
      "reverse sync: budget missing or wrong without held_back",
    );
  });
  await phase("delete", 4, async (u) => {
    const del = await call(
      u,
      "delete",
      "/api/me",
      { password: u.password },
      u.b,
      "b",
      "DELETE",
    );
    assert(del.ok && del.scheduledPurgeAt, "deletion scheduled");
    await call(u, "revoked", "/api/me", undefined, u.a, "a", "GET", [401, 403]);
  });
  const dbCount = async (sql) => Number((await pool.query(sql)).rows[0].n);
  assert(
    (await dbCount("SELECT count(*) n FROM session")) === 0,
    "sessions not revoked",
  );
  const { purgeUserData } = await import("../src/modules/me/dataRights.ts");
  assert((await purgeUserData(pool, users[0].id)) === null, "premature purge");
  // Імітуємо сплив вікна лише для створених тут ID в одноразовій БД.
  const aged = await pool.query(
    "UPDATE \"user\" SET deletion_requested_at=now()-interval '31 days' WHERE id=ANY($1) AND deletion_requested_at IS NOT NULL",
    [users.map((u) => u.id)],
  );
  assert(aged.rowCount === count, "pending count");
  await phase("purge", 4, async (u) => {
    assert((await purgeUserData(pool, u.id))?.ok, "purge failed");
  });
  for (const table of [
    "user",
    "account",
    "session",
    "sync_op_log",
    "routine_entries",
    "nutrition_meals",
    "fizruk_measurements",
    "finyk_budgets",
  ]) {
    assert(
      (await dbCount('SELECT count(*) n FROM "' + table + '"')) === 0,
      "remaining " + table,
    );
  }
  assert(
    (await dbCount(
      "SELECT count(*) n FROM (SELECT user_id FROM gdpr_cleanup_queue GROUP BY user_id HAVING count(*)=4 AND count(DISTINCT service)=4) q",
    )) === count,
    "external queue",
  );
  console.log("verified", count, "users removed, external queue isolated");
}
let code = 0;
try {
  await run();
} catch (e) {
  code = 1;
  console.error(
    "FAILED",
    stage,
    e.name,
    String(e.message).slice(0, 160),
    e.cause?.code,
  );
} finally {
  await peakConnections?.close();
  for (const u of users) u.agent?.destroy();
  if (timerControl?.connected) timerControl.disconnect();
  for (const server of servers) if (server.connected) server.disconnect();
  try {
    await redisContainer?.stop();
  } finally {
    await shutdownIntegrationHarness();
  }
  const metrics = {};
  for (const [name, values] of Object.entries(times)) {
    values.sort((a, b) => a - b);
    metrics[name] = {
      requests: values.length,
      p50ms: Math.round(values[Math.ceil(values.length * 0.5) - 1]),
      p99ms: Math.round(values[Math.ceil(values.length * 0.99) - 1]),
      p95ms: Math.round(values[Math.ceil(values.length * 0.95) - 1]),
      maxMs: Math.round(values.at(-1)),
    };
  }
  if (Object.keys(burstFailures).length || (streamProbe && !streams?.liveOK))
    code = 1;
  process.stdout.write(
    JSON.stringify({
      count,
      peak,
      cookies,
      redis,
      holdBack,
      deferred,
      streams,
      peaks,
      completed,
      metrics,
      burstFailures,
      code,
    }) + "\n",
    () => process.exit(code),
  );
}
