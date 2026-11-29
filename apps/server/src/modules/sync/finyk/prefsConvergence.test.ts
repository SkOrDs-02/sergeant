// Рандомізований тест збіжності finyk_prefs (P1): CI ловить регресію схеми
// «стан клієнта = злитий знімок сервера + власні неспушені дельти». Критерій
// приймання - 0 розходжень; повний прогін (2000+ на режим):
//   PREFS_SIM_RUNS=2000 pnpm --filter @sergeant/server exec vitest run \
//     src/modules/sync/finyk/prefsConvergence.test.ts
import { describe, expect, it } from "vitest";

import { ACTION_SETS, runMode } from "./prefsConvergence.sim.js";

const RUNS = Number(process.env["PREFS_SIM_RUNS"] ?? 300);

describe("збіжність finyk_prefs (рандомізований симулятор)", () => {
  it.each(Object.keys(ACTION_SETS))(
    "режим %s: усі пристрої збігаються з сервером, поправки без дублів",
    (mode) => {
      const r = runMode(mode, RUNS);
      if (process.env["PREFS_SIM_RUNS"]) console.log(JSON.stringify(r));
      expect(r.diverged).toBe(0);
      expect(r.dupAdj).toBe(0);
    },
    120_000,
  );

  it("негативний контроль: з origin-фільтром для finyk_prefs симулятор бачить розходження", () => {
    const r = runMode("all", 300, true);
    expect(r.diverged).toBeGreaterThan(0);
  });
});
