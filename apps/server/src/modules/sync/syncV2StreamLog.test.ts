// Status: Active. Групування та завершення читачів журналу SSE.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { followStreamLog } from "./syncV2StreamLog.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("../../db.js", () => ({ default: { query } }));
vi.mock("./syncV2Pull.js", () => ({ selectPullPage: vi.fn() }));
const hit = { slot: 1, id: "44", oversized: false };
const reader = { expired: vi.fn(), userId: "one", device: null, since: 43 };

beforeEach(() => {
  vi.useFakeTimers();
  query.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

it("після помилки БД повторює старий курсор, після доставки просувається", async () => {
  const send = vi.fn();
  query
    .mockRejectedValueOnce(new Error("db"))
    .mockResolvedValueOnce({ rows: [hit] })
    .mockResolvedValue({ rows: [] });
  const stop = followStreamLog({ ...reader, send });
  try {
    await vi.advanceTimersByTimeAsync(2100);
    expect(send).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.map((call) => call[1][1])).toEqual([
      [43],
      [43],
      [44],
    ]);
  } finally {
    stop();
  }
  await vi.advanceTimersByTimeAsync(5000);
  expect(query).toHaveBeenCalledTimes(3);
});
it("під час запиту не стартує наступний і не передає результат новому потоку", async () => {
  const send = vi.fn(),
    replacement = vi.fn();
  let release!: () => void;
  query
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ rows: [hit] });
        }),
    )
    .mockResolvedValue({ rows: [] });
  const stop = followStreamLog({ ...reader, send });
  await vi.advanceTimersByTimeAsync(4000);
  stop();
  const stopNext = followStreamLog({
    ...reader,
    userId: "other",
    send: replacement,
  });
  try {
    expect(query).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1100);
    expect(send).not.toHaveBeenCalled();
    expect(replacement).not.toHaveBeenCalled();
    expect(query.mock.calls[1]?.[1][0]).toEqual(["other"]);
  } finally {
    stopNext();
  }
});
it("ділить 251 потік на дві групи й адресує локальні номери слотів", async () => {
  query.mockResolvedValue({ rows: [hit] });
  const delivered: number[] = [];
  const stops = Array.from({ length: 251 }, (_, i) =>
    followStreamLog({
      ...reader,
      userId: String(i),
      send: () => {
        delivered.push(i);
      },
    }),
  );
  try {
    await vi.advanceTimersByTimeAsync(1000);
    expect(delivered).toEqual([0, 250]);
    expect(query.mock.calls.map((c) => c[1][0].length)).toEqual([250, 1]);
  } finally {
    for (const stop of stops) stop();
  }
});
