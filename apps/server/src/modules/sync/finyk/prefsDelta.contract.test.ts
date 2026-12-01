// (б) Контракт P1: клієнт, що накладає ЕФЕКТИВНУ дельту із журналу, отримує
// той самий стан, що серверне злиття для тих самих входів (одна функція
// `applyPrefsDelta` зі спільного модуля).
import {
  applyPrefsDeltaToColumns,
  columnsToLike,
  computePrefsDelta,
  emptyPrefsColumns,
  resolvePulledPrefs,
  type PrefsColumns,
} from "@sergeant/finyk-domain/domain/prefsDelta";
import { describe, expect, it } from "vitest";

import {
  deviceTag,
  mergeFinykPrefsDelta,
  stripMeta,
  type FinykPrefsState,
} from "./prefsMerge.js";

function rnd(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomCols(r: () => number): PrefsColumns {
  const pick = <T>(l: T[]): T => l[Math.floor(r() * l.length)]!;
  const sub = (l: string[]) => l.filter(() => r() < 0.5);
  const cash =
    r() < 0.6
      ? {
          initialAmount: Math.floor(r() * 1000),
          createdAt: pick([100, 200]),
          adjustments: sub(["a", "b", "c"]).map((id, i) => ({
            id,
            amount: i,
            at: 300 + i,
          })),
          countAsExpenseTxIds: sub(["w1", "w2"]),
          ...(r() < 0.5 ? { ignoredDepositTxIds: sub(["g1", "g2"]) } : {}),
          preferForManual: r() < 0.5,
          ...(r() < 0.5 ? { flowOptions: { countDeposits: true } } : {}),
          ...(r() < 0.3 ? { futureCash: pick([1, 2]) } : {}),
        }
      : null;
  const rules = sub(["r1", "r2", "r3"]).map((id) => ({
    id,
    kind: "expense",
    merchantKey: id,
    categoryId: pick(["a", "b"]),
    label: id,
    createdAt: "x",
    updatedAt: "y",
  }));
  return {
    prefsJson: JSON.stringify({
      merchantRules: rules,
      ...(cash ? { cashOnHand: cash } : {}),
      ...(r() < 0.3 ? { futureTop: pick([1, 2]) } : {}),
    }),
    monthlyPlanJson: JSON.stringify({ income: Math.floor(r() * 3) }),
    showBalance: r() < 0.5,
    excluded: sub(["t1", "t2", "t3"]),
    dismissed: sub(["s1", "s2"]),
  };
}

function norm(c: PrefsColumns): string {
  const p = JSON.parse(c.prefsJson) as Record<string, unknown>;
  return JSON.stringify({
    p,
    plan: c.monthlyPlanJson,
    b: c.showBalance,
    e: [...c.excluded].sort(),
    d: [...c.dismissed].sort(),
  });
}

describe("(б) клієнт(ефективна дельта) == сервер(злиття)", () => {
  it("на 500 випадкових входах, включно з LWW-відсіюванням", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const r = rnd(seed);
      const start = randomCols(r);
      let server: FinykPrefsState = {
        prefs: JSON.parse(start.prefsJson),
        monthlyPlanJson: start.monthlyPlanJson,
        showBalance: start.showBalance,
        excluded: start.excluded,
        dismissed: start.dismissed,
      };
      let client: PrefsColumns = start;
      for (let i = 0; i < 6; i++) {
        const next = randomCols(r);
        const delta = computePrefsDelta(
          columnsToLike(i % 2 ? emptyPrefsColumns() : start),
          columnsToLike(next),
        );
        const ts = 1000 + Math.floor(r() * 5);
        const res = mergeFinykPrefsDelta(
          server,
          delta,
          ts,
          deviceTag(`d${i % 2}`),
        );
        server = res.state;
        client = applyPrefsDeltaToColumns(client, res.effective);
        const serverCols: PrefsColumns = {
          prefsJson: JSON.stringify(stripMeta(server.prefs)),
          monthlyPlanJson: server.monthlyPlanJson,
          showBalance: server.showBalance,
          excluded: server.excluded,
          dismissed: server.dismissed,
        };
        expect(norm(client)).toBe(norm(serverCols));
      }
    }
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- довільний JSON prefs_json
type Any = any;

describe("(б') незалежний шлях: знімок сервера + pending клієнта == сервер після прийому тих самих опів", () => {
  const asCols = (s: FinykPrefsState): PrefsColumns => ({
    prefsJson: JSON.stringify(stripMeta(s.prefs)),
    monthlyPlanJson: s.monthlyPlanJson,
    showBalance: s.showBalance,
    excluded: s.excluded,
    dismissed: s.dismissed,
  });

  it("для кожного k: знімок після k опів + решта в черзі = стан сервера після всіх опів", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rnd(seed);
      const states: PrefsColumns[] = [emptyPrefsColumns()];
      let adjSeq = 0;
      let createdAt = 100;
      for (let i = 0; i < 6; i++) {
        // Локальна правка попереднього стану (журнал поправок лише росте,
        // ідентичність рахунку не повторюється: як у реальному застосунку).
        const prev = states[states.length - 1]!;
        const p = JSON.parse(prev.prefsJson) as Record<string, Any>;
        p["merchantRules"] = p["merchantRules"] ?? [];
        const next: PrefsColumns = {
          ...prev,
          excluded: [...prev.excluded],
          dismissed: [...prev.dismissed],
        };
        const toggle = (l: string[], id: string) =>
          l.includes(id) ? l.filter((x) => x !== id) : [...l, id];
        const kind = Math.floor(r() * 9);
        if (kind === 0)
          next.excluded = toggle(next.excluded, `t${Math.floor(r() * 3)}`);
        else if (kind === 1)
          next.monthlyPlanJson = JSON.stringify({
            income: Math.floor(r() * 4),
          });
        else if (kind === 2) next.showBalance = !next.showBalance;
        else if (kind === 3) {
          const id = `r${Math.floor(r() * 3)}`;
          p["merchantRules"] = [
            ...p["merchantRules"].filter((x: { id: string }) => x.id !== id),
            {
              id,
              kind: "expense",
              merchantKey: id,
              categoryId: r() < 0.5 ? "a" : "b",
              label: id,
              createdAt: "x",
              updatedAt: "y",
            },
          ];
        } else if (kind === 4 && !p["cashOnHand"]) {
          createdAt += 10;
          p["cashOnHand"] = {
            initialAmount: Math.floor(r() * 1000),
            createdAt,
            adjustments: [],
            countAsExpenseTxIds: [],
            preferForManual: false,
          };
        } else if (kind === 5 && p["cashOnHand"]) delete p["cashOnHand"];
        else if (kind === 6 && p["cashOnHand"])
          p["cashOnHand"].adjustments = [
            ...p["cashOnHand"].adjustments,
            { id: `a${adjSeq++}`, amount: 1, at: 5 },
          ];
        else if (kind === 7 && p["cashOnHand"])
          p["cashOnHand"].initialAmount = Math.floor(r() * 1000);
        else if (kind === 8 && p["cashOnHand"])
          p["cashOnHand"].countAsExpenseTxIds = toggle(
            p["cashOnHand"].countAsExpenseTxIds,
            "w1",
          );
        next.prefsJson = JSON.stringify(p);
        states.push(next);
      }
      // Дельти клієнта: різниця локальних станів (НЕ ефективні дельти сервера).
      const deltas = states
        .slice(1)
        .map((next, i) =>
          computePrefsDelta(columnsToLike(states[i]!), columnsToLike(next)),
        );
      // Сервер приймає оп-и по одному (ts зростає: LWW нічого не відсіює).
      let server: FinykPrefsState = {
        prefs: {},
        monthlyPlanJson: "{}",
        showBalance: true,
        excluded: [],
        dismissed: [],
      };
      const snapshots: PrefsColumns[] = [asCols(server)];
      deltas.forEach((d, i) => {
        server = mergeFinykPrefsDelta(
          server,
          d,
          1000 + i,
          deviceTag("d0"),
        ).state;
        snapshots.push(asCols(server));
      });
      for (let k = 0; k <= deltas.length; k++) {
        const pending = deltas.slice(k).map((d, j) => ({
          key: `k${k + j}`,
          row: { prefs_delta: JSON.parse(JSON.stringify(d)) },
        }));
        const client = resolvePulledPrefs(snapshots[k]!, pending);
        expect(JSON.parse(norm(client))).toEqual(
          JSON.parse(norm(snapshots[deltas.length]!)),
        );
      }
    }
  });
});
