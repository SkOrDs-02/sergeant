/** Status: Active */
import { AppState, type AppStateStatus } from "react-native";

import { bootSyncOnForeground } from "./bootOnForeground";
import { bootSyncEngineReader, bootSyncEngineWriter } from "./singleton";

jest.mock("./singleton", () => ({
  bootSyncEngineReader: jest.fn().mockResolvedValue(null),
  bootSyncEngineWriter: jest.fn().mockResolvedValue(null),
}));

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

it("повторює невдалий запуск синхронізації лише після повернення в застосунок", async () => {
  let listener: ((state: AppStateStatus) => void) | undefined;
  const remove = jest.fn(() => {
    listener = undefined;
  });
  const subscribe = jest
    .spyOn(AppState, "addEventListener")
    .mockImplementation((_event, callback) => {
      listener = callback;
      return { remove };
    });

  const captureException = jest.fn();
  const detach = bootSyncOnForeground(captureException);
  try {
    await Promise.resolve();
    expect(bootSyncEngineWriter).toHaveBeenCalledWith({ captureException });
    expect(bootSyncEngineReader).toHaveBeenCalledWith({ captureException });

    listener?.("inactive");
    listener?.("background");
    expect(bootSyncEngineWriter).toHaveBeenCalledTimes(1);
    expect(bootSyncEngineReader).toHaveBeenCalledTimes(1);

    listener?.("active");
    expect(bootSyncEngineWriter).toHaveBeenCalledTimes(2);
    expect(bootSyncEngineReader).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenCalledWith("change", expect.any(Function));
  } finally {
    detach();
  }
  expect(remove).toHaveBeenCalledTimes(1);
  listener?.("active");
  expect(bootSyncEngineWriter).toHaveBeenCalledTimes(2);
  expect(bootSyncEngineReader).toHaveBeenCalledTimes(2);
});
