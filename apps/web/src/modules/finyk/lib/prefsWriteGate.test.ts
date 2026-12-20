/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Відкладена зміна prefs: точковий патч (чат-дія) накладається НА попередню
 * відкладену правку людини, а не замінює її.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  __resetDeferredFinykPrefsForTests,
  deferFinykPrefsChange,
  deferFinykPrefsPatch,
  takeDeferredFinykPrefs,
} from "./prefsWriteGate";

const base = {
  monthlyPlanJson: "{}",
  showBalance: true,
  excludedStatTxIdsJson: "[]",
  dismissedRecurringJson: "[]",
  prefsJson: JSON.stringify({ merchantRules: [] }),
};

afterEach(() => __resetDeferredFinykPrefsForTests());

describe("deferFinykPrefsPatch", () => {
  it("патч плану не затирає відкладений тумблер", () => {
    deferFinykPrefsChange(base, { ...base, showBalance: false });
    deferFinykPrefsPatch(base, { monthlyPlanJson: '{"income":5}' });
    const d = takeDeferredFinykPrefs();
    expect(d?.scalars).toEqual({
      showBalance: false,
      monthlyPlanJson: '{"income":5}',
      planFields: ["income"],
    });
  });

  it("без попередньої відкладеної зміни патч стає відкладеною дельтою", () => {
    deferFinykPrefsPatch(base, { monthlyPlanJson: '{"income":5}' });
    expect(takeDeferredFinykPrefs()?.scalars).toEqual({
      monthlyPlanJson: '{"income":5}',
      planFields: ["income"],
    });
  });
});
