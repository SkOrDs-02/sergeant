// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  PWA_ACTION_KEY,
  clearPendingPwaAction,
  readPendingPwaAction,
  rememberPwaAction,
} from "./pwaAction";

describe("PWA pending action", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("returns null for absent and empty records", () => {
    expect(readPendingPwaAction()).toBeNull();
    sessionStorage.setItem(PWA_ACTION_KEY, "");
    localStorage.setItem(PWA_ACTION_KEY, "");
    expect(readPendingPwaAction()).toBeNull();
    clearPendingPwaAction();
    expect(sessionStorage.getItem(PWA_ACTION_KEY)).toBeNull();
    expect(localStorage.getItem(PWA_ACTION_KEY)).toBeNull();
  });

  it("keeps the action in this tab until it is handled", () => {
    rememberPwaAction("add_meal");
    expect(readPendingPwaAction()).toBe("add_meal");
    expect(readPendingPwaAction()).toBe("add_meal");
    expect(localStorage.getItem(PWA_ACTION_KEY)).toBeNull();
    clearPendingPwaAction();
    expect(readPendingPwaAction()).toBeNull();
  });

  it("uses a previously stored action if there is no tab action", () => {
    localStorage.setItem(PWA_ACTION_KEY, "add_habit");
    expect(readPendingPwaAction()).toBe("add_habit");
    clearPendingPwaAction();
    expect(localStorage.getItem(PWA_ACTION_KEY)).toBeNull();
  });
});
