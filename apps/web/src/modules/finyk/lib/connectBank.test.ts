// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HUB_OPEN_MODULE_EVENT,
  type HubOpenModuleDetail,
} from "@shared/lib/modules/hubNav";
import { requestConnectBank } from "./connectBank";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("requestConnectBank", () => {
  it("шле дію connect_bank у finyk і лишає поточну сторінку", () => {
    window.history.replaceState(null, "", "/finyk/transactions?date=today");
    const handler = vi.fn();
    window.addEventListener(HUB_OPEN_MODULE_EVENT, handler);
    requestConnectBank();
    window.removeEventListener(HUB_OPEN_MODULE_EVENT, handler);

    expect(handler).toHaveBeenCalledTimes(1);
    const detail = (
      handler.mock.calls[0]![0] as CustomEvent<HubOpenModuleDetail>
    ).detail;
    expect(detail).toMatchObject({
      module: "finyk",
      action: "connect_bank",
      hash: "transactions",
    });
  });
});
