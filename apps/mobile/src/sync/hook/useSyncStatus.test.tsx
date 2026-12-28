/** Status: Active. Опитування черги синхронізації й індикатор мережі. */
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from "@testing-library/react-native";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { AccessibilityInfo } from "react-native";

import { SyncStatusIndicator } from "@/core/SyncStatusIndicator";
import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineWriter,
} from "@/core/syncEngine/singleton";
import type { SyncEngineWriterRuntime } from "@/core/syncEngine/syncEngineWriter";

import { useSyncStatus } from "./useSyncStatus";

jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: jest.fn(),
}));

type Counts = Awaited<ReturnType<SyncEngineWriterRuntime["getStatus"]>>;

const emptyCounts = {
  pending: 0,
  rejected: 0,
  dead_letter: 0,
  quarantined: 0,
} satisfies Counts;
const readStatus = jest.fn<Promise<Counts>, []>();
const unsubscribe = jest.fn();
const subscribe = jest.mocked(NetInfo.addEventListener);

async function bootWriter() {
  await bootSyncEngineWriter({
    createRuntime: async () => ({
      start: jest.fn(),
      stop: jest.fn(),
      flushNow: jest.fn(),
      notifyEnqueued: jest.fn(),
      recoverAllDeadLetters: jest.fn(),
      getStatus: readStatus,
    }),
  });
}

function deferredStatus() {
  let resolve!: (value: Counts) => void;
  const result = new Promise<Counts>((finish) => {
    resolve = finish;
  });
  return { result, resolve };
}

function emitNetwork(connected: boolean | null, reachable: boolean | null) {
  const listen = subscribe.mock.calls[0]![0];
  act(() => {
    listen({
      type: "unknown" as NetInfoState["type"],
      details: null,
      isConnected: connected,
      isInternetReachable: reachable,
    } as NetInfoState);
  });
}

async function tick() {
  await act(async () => {
    jest.advanceTimersByTime(5_000);
  });
}

beforeEach(() => {
  jest.useFakeTimers({
    doNotFake: ["nextTick", "setImmediate", "clearImmediate"],
  });
  readStatus.mockReset().mockResolvedValue(emptyCounts);
  unsubscribe.mockClear();
  subscribe.mockReset().mockReturnValue(unsubscribe);
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  __resetSyncEngineWriterForTests();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("picks up counts on the first poll after the writer boots", async () => {
  const { result } = renderHook(() => useSyncStatus());
  expect(result.current).toEqual({
    dirtyCount: 0,
    queuedCount: 0,
    isOnline: true,
  });
  expect(readStatus).not.toHaveBeenCalled();

  readStatus.mockResolvedValue({
    ...emptyCounts,
    pending: 2,
    rejected: 3,
    dead_letter: 4,
  });
  await bootWriter();
  await tick();

  expect(readStatus).toHaveBeenCalledTimes(1);
  expect(result.current).toEqual({
    dirtyCount: 7,
    queuedCount: 2,
    isOnline: true,
  });
});

it("keeps the last counts on read failure and shows offline independently", async () => {
  readStatus
    .mockResolvedValueOnce({ ...emptyCounts, pending: 3 })
    .mockRejectedValueOnce(new Error("SQLite read failed"));
  await bootWriter();
  render(<SyncStatusIndicator />);
  await act(() => Promise.resolve());
  expect(screen.getByLabelText("Синхронізація, 3 зміни у черзі")).toBeTruthy();

  emitNetwork(true, false);
  expect(screen.getByLabelText("Офлайн, 3 зміни у черзі")).toBeTruthy();
  await tick();
  expect(screen.getByLabelText("Офлайн, 3 зміни у черзі")).toBeTruthy();

  emitNetwork(true, true);
  expect(screen.getByLabelText("Синхронізація, 3 зміни у черзі")).toBeTruthy();

  await tick();
  emitNetwork(null, null);
  expect(screen.getByLabelText("Синхронізація активна")).toBeTruthy();
});

it("cleans up polling and the NetInfo listener while a read is still pending", async () => {
  const delayed = deferredStatus();
  readStatus.mockReturnValueOnce(delayed.result);
  await bootWriter();
  const { unmount } = renderHook(() => useSyncStatus());
  expect(readStatus).toHaveBeenCalledTimes(1);
  expect(subscribe).toHaveBeenCalledTimes(1);

  unmount();
  await act(async () => {
    delayed.resolve({ ...emptyCounts, pending: 4 });
  });
  emitNetwork(false, false);
  await tick();

  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(readStatus).toHaveBeenCalledTimes(1);
});

it("does not show a previously captured queue after a later poll reported it empty", async () => {
  const olderRead = deferredStatus();
  readStatus.mockReturnValueOnce(olderRead.result);
  await bootWriter();
  render(<SyncStatusIndicator />);
  await act(() => Promise.resolve());

  await tick();
  expect(readStatus).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText("Синхронізація активна")).toBeTruthy();

  await act(async () => {
    olderRead.resolve({ ...emptyCounts, pending: 8 });
  });

  expect(screen.queryByLabelText("Синхронізація, 8 змін у черзі")).toBeNull();
  expect(screen.getByLabelText("Синхронізація активна")).toBeTruthy();
});

it.each(["pending", "rejected"] as const)(
  "accepts a successful read while a newer poll is %s",
  async (newer) => {
    const olderRead = deferredStatus();
    const newerRead = deferredStatus();
    readStatus.mockReturnValueOnce(olderRead.result);
    if (newer === "rejected") {
      readStatus.mockRejectedValueOnce(new Error("SQLite read failed"));
    } else {
      readStatus.mockReturnValueOnce(newerRead.result);
    }
    await bootWriter();
    const { result } = renderHook(() => useSyncStatus());

    await tick();
    expect(readStatus).toHaveBeenCalledTimes(2);
    await act(async () => {
      olderRead.resolve({ ...emptyCounts, pending: 3 });
    });
    expect(result.current.queuedCount).toBe(3);

    if (newer === "pending") {
      await act(async () => {
        newerRead.resolve({ ...emptyCounts, pending: 1 });
      });
      expect(result.current.queuedCount).toBe(1);
    }
  },
);
