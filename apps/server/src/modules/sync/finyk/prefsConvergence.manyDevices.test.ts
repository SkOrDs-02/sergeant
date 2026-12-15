// Збіжність finyk_prefs на 3-5 пристроях і довших сесіях: той самий
// симулятор (`prefsConvergence.sim.ts`), але більше учасників, утричі більше
// кроків і всі збої середовища разом (затримка й втрата ack, тобто повтори
// опів, перезавантаження, відмови сервера). Критерій той самий: 0 розходжень,
// 0 дублів і втрат поправок готівки, 0 хибних приписувань.
import { describe, expect, it } from "vitest";

import { ACTION_SETS, runMode } from "./prefsConvergence.sim.js";

const RUNS = Number(process.env["PREFS_SIM_RUNS"] ?? 120);

describe("збіжність finyk_prefs: 3-5 пристроїв, довгі сесії, усі збої разом", () => {
  it.each([3, 4, 5])(
    "%i пристроїв, усі дії, усі збої",
    (devices) => {
      const r = runMode("all", RUNS, {
        devices,
        steps: 120,
        lateAck: true,
        ackLoss: 0.2,
        reload: true,
        reject: 0.1,
      });
      expect(r).toMatchObject({ diverged: 0, dupAdj: 0, lost: 0, misattr: 0 });
    },
    120_000,
  );

  it.each(Object.keys(ACTION_SETS).filter((m) => m !== "all"))(
    "5 пристроїв, набір дій %s, великий розкид годинників",
    (mode) => {
      const r = runMode(mode, RUNS, {
        devices: 5,
        steps: 120,
        maxSkewMs: 10 * 60_000,
        lateAck: true,
        ackLoss: 0.2,
      });
      expect(r).toMatchObject({ diverged: 0, dupAdj: 0, lost: 0, misattr: 0 });
    },
    120_000,
  );
});
