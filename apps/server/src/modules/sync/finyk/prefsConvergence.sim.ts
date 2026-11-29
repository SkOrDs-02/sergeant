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
  resolvePulledPrefs,
  type FinykPrefsDelta,
  type PendingPrefsOp,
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
}
interface LogEntry {
  id: number;
  origin: string;
  key: string;
  full: PrefsColumns;
}
interface Device {
  name: string;
  cols: PrefsColumns | null;
  outbox: Op[];
  cursor: number;
  skew: number;
  adjSeq: number;
  accepted: Set<string>;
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
  /** Кожен оп відправляється разом із відставанням ack (оп ще в черзі після прийому). */
  lateAck?: boolean;
  /** Негативний контроль: повернути origin-фільтр (власний запис автору не віддається). */
  filterOwn?: boolean;
}

export const ALL_ACTIONS = [
  "ruleUpsert",
  "ruleRemove",
  "exToggle",
  "dmToggle",
  "cashCreate",
  "cashClear",
  "cashAdj",
  "cashAdj",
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
    "cashAdj",
    "cashCount",
    "cashIgnored",
    "cashPrefer",
    "cashFlowOption",
  ],
  adjOnly: ["cashAdj"],
  scalars: ["plan", "bal"],
};

export function runSim(seed: number, o: SimOpts) {
  const rnd = mulberry(seed);
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
  let now = 1_000_000_000;
  const st: { server: FinykPrefsState | null } = { server: null };
  const log: LogEntry[] = [];
  const devs: Device[] = [];
  for (let i = 0; i < o.devices; i++)
    devs.push({
      name: "D" + i,
      cols: null,
      outbox: [],
      cursor: 0,
      skew: Math.round((rnd() * 2 - 1) * o.maxSkewMs),
      adjSeq: 0,
      accepted: new Set(),
    });
  const actions = o.actions ?? ALL_ACTIONS;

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
        p["cashOnHand"] = {
          initialAmount: Math.floor(rnd() * 100000),
          createdAt: ts,
          adjustments: [],
          countAsExpenseTxIds: [],
          preferForManual: false,
        };
        break;
      case "cashClear":
        if (!p["cashOnHand"]) return;
        delete p["cashOnHand"];
        break;
      case "cashAdj": {
        if (!p["cashOnHand"]) return;
        const id = `${d.name}-a${d.adjSeq++}`;
        p["cashOnHand"].adjustments = [
          ...p["cashOnHand"].adjustments,
          { id, amount: Math.floor(rnd() * 2000) - 1000, at: ts },
        ];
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
    d.outbox.push({ delta, ts, key: `${d.name}-${ts}-${rnd()}` });
  }

  function push(d: Device) {
    let lastMs = -Infinity;
    while (d.outbox.length) {
      const op = d.outbox[0]!;
      if (op.ts > now + 120_000) break; // retry: годинник наперед поза допуском
      const ts =
        op.ts <= now ? op.ts : Math.min(op.ts, Math.max(now, lastMs + 1));
      lastMs = Math.max(lastMs, ts);
      d.outbox.shift();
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
      log.push({
        id: log.length + 1,
        origin: d.name,
        key: op.key,
        full: serverToCols(state),
      });
    }
  }

  function pull(d: Device) {
    for (const e of log) {
      if (e.id <= d.cursor) continue;
      d.cursor = e.id;
      if (o.filterOwn && e.origin === d.name) continue;
      // Виняток із origin-фільтра для finyk_prefs: власний запис повертається.
      d.accepted.add(e.key);
      const pending: PendingPrefsOp[] = d.outbox.map((op) => ({
        key: op.key,
        row: { prefs_delta: op.delta },
      }));
      d.cols = resolvePulledPrefs(e.full, pending, d.accepted);
    }
  }

  const pulledOnce = new Set<string>();
  for (let s = 0; s < o.steps; s++) {
    now += Math.floor(rnd() * 30_000) + 1;
    const d = pick(devs);
    const r = rnd();
    if (r < 0.5) {
      // гейт першого pull: пристрій редагує лише після нього
      if (!pulledOnce.has(d.name)) {
        pull(d);
        pulledOnce.add(d.name);
      }
      edit(d, pick(actions));
    } else if (r < 0.75) push(d);
    else {
      pull(d);
      pulledOnce.add(d.name);
    }
  }
  for (let round = 0; round < 4; round++) {
    now += 10 * 60_000;
    for (const d of devs) push(d);
    for (const d of devs) pull(d);
  }
  const server = st.server;
  const srv = normalize(server ? serverToCols(server) : null);
  const diverged = devs
    .filter((d) => normalize(d.cols) !== srv)
    .map((d) => d.name);
  const cashAdj = server
    ? (server.prefs as Any)["cashOnHand"]?.adjustments
    : null;
  const dupAdj = cashAdj
    ? cashAdj.length !== new Set((cashAdj as Any[]).map((a) => a["id"])).size
    : false;
  return { diverged, srv, dupAdj };
}

export function runMode(mode: string, runs: number, filterOwn = false) {
  let bad = 0;
  let dup = 0;
  let first: number | null = null;
  for (let seed = 1; seed <= runs; seed++) {
    const r = runSim(seed, {
      devices: 2 + (seed % 2),
      steps: 30,
      maxSkewMs: 3 * 60_000,
      actions: ACTION_SETS[mode],
      filterOwn,
    });
    if (r.diverged.length) {
      bad++;
      if (first === null) first = seed;
    }
    if (r.dupAdj) dup++;
  }
  return { mode, runs, diverged: bad, dupAdj: dup, firstSeed: first };
}
