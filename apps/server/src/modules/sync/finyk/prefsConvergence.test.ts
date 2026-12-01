// Рандомізований тест збіжності finyk_prefs (P1): CI ловить регресію схеми
// «стан клієнта = злитий знімок сервера + власні неспушені дельти». Критерій
// приймання - 0 розходжень; повний прогін (2000+ на режим):
//   PREFS_SIM_RUNS=2000 pnpm --filter @sergeant/server exec vitest run \
//     src/modules/sync/finyk/prefsConvergence.test.ts
import { describe, expect, it } from "vitest";

import { ACTION_SETS, runMode, type SimOpts } from "./prefsConvergence.sim.js";

const RUNS = Number(process.env["PREFS_SIM_RUNS"] ?? 300);

/** Режими середовища: затримка ack, втрата ack, перезавантаження, reject. */
const ENVS: Record<string, Partial<SimOpts>> = {
  base: {},
  lateAck: { lateAck: true },
  ackLoss: { lateAck: true, ackLoss: 0.3 },
  reload: { lateAck: true, reload: true },
  reject: { lateAck: true, reject: 0.15 },
  everything: { lateAck: true, ackLoss: 0.2, reject: 0.1 },
};

describe("збіжність finyk_prefs (рандомізований симулятор)", () => {
  it.each(Object.keys(ACTION_SETS))(
    "набір дій %s: усі пристрої збігаються з сервером, без дублів і втрат поправок",
    (mode) => {
      const r = runMode(mode, RUNS);
      if (process.env["PREFS_SIM_RUNS"]) console.log(JSON.stringify(r));
      expect(r.diverged).toBe(0);
      expect(r.dupAdj).toBe(0);
      expect(r.lost).toBe(0);
      expect(r.misattr).toBe(0);
    },
    120_000,
  );

  it.each(Object.keys(ENVS))(
    "середовище %s (затримка/втрата ack, перезавантаження, reject): 0 розходжень, 0 втрат, 0 хибних приписувань",
    (env) => {
      const r = runMode("all", RUNS, ENVS[env]);
      if (process.env["PREFS_SIM_RUNS"]) console.log(JSON.stringify(r));
      expect(r.diverged).toBe(0);
      expect(r.dupAdj).toBe(0);
      expect(r.lost).toBe(0);
      expect(r.misattr).toBe(0);
    },
    120_000,
  );

  it("негативний контроль: з origin-фільтром для finyk_prefs симулятор бачить розходження", () => {
    const r = runMode("all", 300, { filterOwn: true });
    expect(r.diverged).toBeGreaterThan(0);
  });

  it("негативний контроль: без прибирання рядка черги за маркером симулятор бачить розходження (В1)", () => {
    const r = runMode("scalars", 600, {
      lateAck: true,
      ackLoss: 0.3,
      noWitness: true,
    });
    expect(r.diverged).toBeGreaterThan(0);
  });
});
