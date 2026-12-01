/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Симулятор збіжності `finyk_prefs` (P1): 2-3 пристрої, сервер і журнал із
 * origin-фільтром на СПРАВЖНІХ функціях: серверне злиття `mergeFinykPrefsDelta`,
 * клієнтські `computePrefsDelta` / `resolvePulledPrefs` зі спільного модуля.
 * Критерій: після повної синхронізації всі пристрої мають стан сервера.
 *
 * Схема, яку він перевіряє: сервер повертає КОЖЕН запис `finyk_prefs` (і
 * автору теж; виняток із origin-фільтра), у записі лежить повний злитий знімок;
 * клієнт на pull бере знімок і кладе поверх власні ще не відправлені дельти.
 *
 * Не тест сам по собі: його викликає `prefsConvergence.test.ts`.
 */
import {
  columnsToLike,
  computePrefsDelta,
  emptyPrefsColumns,
  readCash,
  resolvePulledPrefs,
  type FinykPrefsDelta,
  type PrefsColumns,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import {
  deviceTag,
  mergeFinykPrefsDelta,
  stripMeta,
  type FinykPrefsState,
} from "./prefsMerge.js";

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Op {
  delta: FinykPrefsDelta;
  ts: number;
  key: string;
  /** `pending` - ще не прийнято; `rejected` - сервер відхилив (термінально). */
  status: "pending" | "rejected";
}
interface LogEntry {
  id: number;
  origin: string;
  key: string;
  full: PrefsColumns;
}
interface Device {
  name: string;
  /** Довговічний знімок сервера, з якого узято видимий стан (модель `kv_store`). */
  base: { seq: number; cols: PrefsColumns } | null;
  /** Видимий стан = base + pending. */
  cols: PrefsColumns | null;
  outbox: Op[];
  cursor: number;
  skew: number;
  adjSeq: number;
  /** Результати push, чий ack ще не оброблено (оп уже на сервері, але в черзі). */
  inflight:
    { key: string; status: "applied" | "duplicate" | "rejected" }[] | null;
}

function serverToCols(s: FinykPrefsState): PrefsColumns {
  return {
    prefsJson: JSON.stringify(stripMeta(s.prefs)),
    monthlyPlanJson: s.monthlyPlanJson,
    showBalance: s.showBalance,
    excluded: s.excluded,
    dismissed: s.dismissed,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- симулятор оперує довільним JSON prefs_json
type Any = Record<string, any>;

export function normalize(c: PrefsColumns | null): string {
  const x = c ?? emptyPrefsColumns();
  const p: Any = JSON.parse(x.prefsJson || "{}");
  const rules = ((p["merchantRules"] ?? []) as Any[])
    .map((r) => `${r["id"]}:${r["categoryId"]}:${r["updatedAt"]}`)
    .sort();
  const cash = p["cashOnHand"]
    ? {
        i: p["cashOnHand"].initialAmount,
        c: p["cashOnHand"].createdAt,
        a: [...(p["cashOnHand"].adjustments as Any[])]
          .map((a) => a["id"])
          .sort(),
        x: [...(p["cashOnHand"].countAsExpenseTxIds as string[])].sort(),
        g: [
          ...((p["cashOnHand"].ignoredDepositTxIds ?? []) as string[]),
        ].sort(),
        f: p["cashOnHand"].preferForManual,
        o: p["cashOnHand"].flowOptions ?? null,
      }
    : null;
  return JSON.stringify({
    rules,
    cash,
    plan: x.monthlyPlanJson,
    bal: x.showBalance,
    ex: [...x.excluded].sort(),
    dm: [...x.dismissed].sort(),
  });
}

export interface SimOpts {
  devices: number;
  steps: number;
  maxSkewMs: number;
  actions?: string[] | undefined;
  /** Ack обробляється пізніше за push: оп уже на сервері, але ще в черзі. */
  lateAck?: boolean;
  /** Імовірність втрати відповіді push (оп прийнято, ack не прийшов; ретрай = duplicate). */
  ackLoss?: number;
  /** Іноді пристрій перезавантажується (губиться пам'ять процесу, довговічні знімок і черга лишаються). */
  reload?: boolean;
  /** Імовірність, що сервер відхилить оп (термінальний reject). */
  reject?: number;
  /** Негативний контроль: повернути origin-фільтр (власний запис автору не віддається). */
  filterOwn?: boolean;
  /** Негативний контроль: не прибирати рядок черги за маркером власного рядка. */
  noWitness?: boolean;
}

export const ALL_ACTIONS = [
  "ruleUpsert",
  "ruleRemove",
  "exToggle",
  "dmToggle",
  "cashCreate",
  "cashClear",
  "cashRecreate",
  "cashAdj",
  "cashAdj",
  "cashAdj",
  "cashAmount",
  "cashCount",
  "cashIgnored",
  "cashPrefer",
  "cashFlowOption",
  "plan",
  "bal",
  "extra",
];

export const ACTION_SETS: Record<string, string[] | undefined> = {
  all: undefined,
  rules: ["ruleUpsert", "ruleRemove"],
  sets: ["exToggle", "dmToggle"],
  cash: [
    "cashCreate",
    "cashClear",
    "cashRecreate",
    "cashAdj",
    "cashAmount",
    "cashCount",
    "cashIgnored",
    "cashPrefer",
    "cashFlowOption",
  ],
  adjOnly: ["cashAdj"],
  scalars: ["plan", "bal"],
};

interface AdjRecord {
  id: string;
  localCreatedAt: number;
}

export function runSim(seed: number, o: SimOpts) {
  const rnd = mulberry(seed);
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
  let now = 1_000_000_000;
  const st: { server: FinykPrefsState | null } = { server: null };
  const log: LogEntry[] = [];
  const keys = new Map<string, "applied" | "rejected">();
  const devs: Device[] = [];
  const adjs: AdjRecord[] = [];
  for (let i = 0; i < o.devices; i++)
    devs.push({
      name: "D" + i,
      base: null,
      cols: null,
      outbox: [],
      cursor: 0,
      skew: Math.round((rnd() * 2 - 1) * o.maxSkewMs),
      adjSeq: 0,
      inflight: null,
    });
  const actions = o.actions ?? ALL_ACTIONS;

  /** Видимий стан = знімок + pending-дельти (так само, як `applyPullFinykPrefs`). */
  function recompute(d: Device) {
    if (!d.base) return;
    d.cols = resolvePulledPrefs(
      d.base.cols,
      d.outbox
        .filter((op) => op.status === "pending")
        .map((op) => ({ key: op.key, row: { prefs_delta: op.delta } })),
    );
  }

  function edit(d: Device, action: string) {
    const prev = d.cols ?? emptyPrefsColumns();
    const p: Any = JSON.parse(prev.prefsJson);
    p["merchantRules"] = p["merchantRules"] ?? [];
    const next: PrefsColumns = {
      ...prev,
      excluded: [...prev.excluded],
      dismissed: [...prev.dismissed],
    };
    const ts = now + d.skew;
    const iso = new Date(ts).toISOString();
    const toggle = (list: string[], id: string) =>
      list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    const fresh = () => ({
      initialAmount: Math.floor(rnd() * 100000),
      createdAt: ts,
      adjustments: [],
      countAsExpenseTxIds: [],
      preferForManual: false,
    });
    switch (action) {
      case "ruleUpsert": {
        const id = pick(["r1", "r2", "r3"]);
        const i = (p["merchantRules"] as Any[]).findIndex(
          (r) => r["id"] === id,
        );
        const r = {
          id,
          kind: "expense",
          merchantKey: "m_" + id,
          categoryId: pick(["food", "cafe", "taxi", "fun"]),
          label: "L" + id,
          createdAt: i >= 0 ? p["merchantRules"][i].createdAt : iso,
          updatedAt: iso,
        };
        if (i >= 0) p["merchantRules"][i] = r;
        else p["merchantRules"].push(r);
        break;
      }
      case "ruleRemove": {
        if (!p["merchantRules"].length) return;
        const r = pick(p["merchantRules"] as Any[]);
        p["merchantRules"] = (p["merchantRules"] as Any[]).filter(
          (x) => x["id"] !== r["id"],
        );
        break;
      }
      case "exToggle":
        next.excluded = toggle(next.excluded, pick(["t1", "t2", "t3"]));
        break;
      case "dmToggle":
        next.dismissed = toggle(next.dismissed, pick(["s1", "s2"]));
        break;
      case "cashCreate":
        if (p["cashOnHand"]) return;
        p["cashOnHand"] = fresh();
        break;
      case "cashRecreate":
        if (!p["cashOnHand"]) return;
        p["cashOnHand"] = fresh();
        break;
      case "cashClear":
        if (!p["cashOnHand"]) return;
        delete p["cashOnHand"];
        break;
      case "cashAmount":
        if (!p["cashOnHand"]) return;
        p["cashOnHand"].initialAmount = Math.floor(rnd() * 100000);
        break;
      case "cashAdj": {
        if (!p["cashOnHand"]) return;
        const id = `${d.name}-a${d.adjSeq++}`;
        p["cashOnHand"].adjustments = [
          ...p["cashOnHand"].adjustments,
          { id, amount: Math.floor(rnd() * 2000) - 1000, at: ts },
        ];
        adjs.push({ id, localCreatedAt: p["cashOnHand"].createdAt });
        break;
      }
      case "cashCount":
        if (!p["cashOnHand"]) return;
        p["cashOnHand"].countAsExpenseTxIds = toggle(
          p["cashOnHand"].countAsExpenseTxIds,
          pick(["w1", "w2"]),
        );
        break;
      case "cashIgnored": {
        if (!p["cashOnHand"]) return;
        const list = toggle(
          p["cashOnHand"].ignoredDepositTxIds ?? [],
          pick(["g1", "g2"]),
        );
        if (list.length) p["cashOnHand"].ignoredDepositTxIds = list;
        else delete p["cashOnHand"].ignoredDepositTxIds;
        break;
      }
      case "cashFlowOption": {
        if (!p["cashOnHand"]) return;
        const key = pick(["countDeposits", "countPartialReversals"]);
        const fo: Any = { ...(p["cashOnHand"].flowOptions ?? {}) };
        if (fo[key]) delete fo[key];
        else fo[key] = true;
        if (Object.keys(fo).length) p["cashOnHand"].flowOptions = fo;
        else delete p["cashOnHand"].flowOptions;
        break;
      }
      case "cashPrefer":
        if (!p["cashOnHand"]) return;
        p["cashOnHand"].preferForManual = !p["cashOnHand"].preferForManual;
        break;
      case "plan":
        next.monthlyPlanJson = JSON.stringify({
          income: Math.floor(rnd() * 5) * 1000,
        });
        break;
      case "bal":
        next.showBalance = !next.showBalance;
        break;
      case "extra":
        p["futureField"] = Math.floor(rnd() * 3);
        break;
    }
    next.prefsJson = JSON.stringify(p);
    const delta = computePrefsDelta(columnsToLike(prev), columnsToLike(next));
    d.cols = next;
    d.outbox.push({
      delta,
      ts,
      key: `${d.name}-${ts}-${rnd()}`,
      status: "pending",
    });
  }

  /** Сервер приймає оп (або вважає дублем, або відхиляє); ack ще НЕ оброблено. */
  function push(d: Device) {
    if (d.inflight) return;
    const batch = d.outbox.filter((op) => op.status === "pending");
    const results: NonNullable<Device["inflight"]> = [];
    let lastMs = -Infinity;
    for (const op of batch) {
      if (op.ts > now + 120_000) break; // retry: годинник наперед поза допуском
      const known = keys.get(op.key);
      if (known) {
        results.push({
          key: op.key,
          status: known === "applied" ? "duplicate" : "rejected",
        });
        continue;
      }
      // Без знімка на пристрої перерахунку від нього ще нема чого робити (відомий
      // залишок): reject-и моделюємо після першого знімка.
      if (faults && o.reject && d.base && rnd() < o.reject) {
        keys.set(op.key, "rejected");
        // Відхилений оп втрачено за визначенням: його поправки не рахуємо втратою.
        const own = new Set([
          ...(op.delta.cash?.adjustmentsAdd ?? []).map((a) => a.id),
          ...(op.delta.cash?.create?.adjustments ?? []).map((a) => a.id),
        ]);
        for (let i = adjs.length - 1; i >= 0; i--)
          if (own.has(adjs[i]!.id)) adjs.splice(i, 1);
        results.push({ key: op.key, status: "rejected" });
        continue;
      }
      const ts =
        op.ts <= now ? op.ts : Math.min(op.ts, Math.max(now, lastMs + 1));
      lastMs = Math.max(lastMs, ts);
      const base: FinykPrefsState = st.server ?? {
        prefs: {},
        monthlyPlanJson: "{}",
        showBalance: true,
        excluded: [],
        dismissed: [],
      };
      const { state } = mergeFinykPrefsDelta(
        base,
        op.delta,
        ts,
        deviceTag(d.name),
      );
      st.server = state;
      keys.set(op.key, "applied");
      log.push({
        id: log.length + 1,
        origin: d.name,
        key: op.key,
        full: serverToCols(state),
      });
      results.push({ key: op.key, status: "applied" });
    }
    if (faults && o.ackLoss && rnd() < o.ackLoss) return; // відповідь загублено, ретрай піде duplicate
    d.inflight = results;
    if (!o.lateAck || rnd() < 0.3) ack(d);
  }

  function ack(d: Device) {
    if (!d.inflight) return;
    let rejected = false;
    for (const r of d.inflight) {
      const i = d.outbox.findIndex((op) => op.key === r.key);
      if (i < 0) continue;
      if (r.status === "rejected") {
        d.outbox[i]!.status = "rejected";
        rejected = true;
      } else d.outbox.splice(i, 1);
    }
    d.inflight = null;
    // Reject: оп виходить з pending, стан перераховується від знімка.
    if (rejected) recompute(d);
  }

  function pull(d: Device) {
    for (const e of log) {
      if (e.id <= d.cursor) continue;
      d.cursor = e.id;
      if (o.filterOwn && e.origin === d.name) continue;
      // Власний рядок із маркером = доказ прийняття: оп з черги геть.
      if (!o.noWitness) {
        const i = d.outbox.findIndex((op) => op.key === e.key);
        if (i >= 0) d.outbox.splice(i, 1);
      }
      if (d.base && e.id < d.base.seq) continue;
      d.base = { seq: e.id, cols: e.full };
      recompute(d);
    }
  }

  function reload(d: Device) {
    // Пам'ять процесу губиться (inflight), довговічні знімок і черга лишаються.
    d.inflight = null;
    recompute(d);
  }

  let faults = true;
  const pulledOnce = new Set<string>();
  for (let s = 0; s < o.steps; s++) {
    now += Math.floor(rnd() * 30_000) + 1;
    const d = pick(devs);
    const r = rnd();
    if (r < 0.4) {
      // гейт першого pull: пристрій редагує лише після нього
      if (!pulledOnce.has(d.name)) {
        pull(d);
        pulledOnce.add(d.name);
      }
      edit(d, pick(actions));
    } else if (r < 0.6) push(d);
    else if (r < 0.7) ack(d);
    else if (r < 0.9 || !o.reload) {
      pull(d);
      pulledOnce.add(d.name);
    } else reload(d);
  }
  // Фінал: без збоїв (інакше «4 втрати ack поспіль» дали б хибне розходження).
  faults = false;
  for (let round = 0; round < 4; round++) {
    now += 10 * 60_000;
    for (const d of devs) {
      ack(d);
      push(d);
      ack(d);
    }
    for (const d of devs) pull(d);
  }
  const server = st.server;
  const srv = normalize(server ? serverToCols(server) : null);
  const diverged = devs
    .filter((d) => normalize(d.cols) !== srv)
    .map((d) => d.name);
  const cash = server ? readCash((server.prefs as Any)["cashOnHand"]) : null;
  const ids = (cash?.adjustments ?? []).map((a) => a.id);
  const dupAdj = ids.length !== new Set(ids).size;
  let lost = 0;
  let misattr = 0;
  for (const a of adjs) {
    const present = ids.includes(a.id);
    if (cash && cash.createdAt === a.localCreatedAt && !present) lost++;
    if (cash && present && cash.createdAt !== a.localCreatedAt) misattr++;
  }
  return { diverged, srv, dupAdj, lost, misattr };
}

export function runMode(
  mode: string,
  runs: number,
  opts: Partial<SimOpts> = {},
) {
  let bad = 0;
  let dup = 0;
  let lost = 0;
  let mis = 0;
  let first: number | null = null;
  for (let seed = 1; seed <= runs; seed++) {
    const r = runSim(seed, {
      devices: 2 + (seed % 2),
      steps: 40,
      maxSkewMs: 3 * 60_000,
      actions: ACTION_SETS[mode],
      ...opts,
    });
    if (r.diverged.length) {
      bad++;
      if (first === null) first = seed;
    }
    if (r.dupAdj) dup++;
    if (r.lost) lost++;
    if (r.misattr) mis++;
  }
  return {
    mode,
    runs,
    diverged: bad,
    dupAdj: dup,
    lost,
    misattr: mis,
    firstSeed: first,
  };
}
