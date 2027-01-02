/** Status: Active. Денний кеш поради коуча й поведінка без памʼяті. */
import { ApiClientProvider } from "@sergeant/api-client/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  renderHook,
  waitFor,
} from "@testing-library/react-native";
import type { PropsWithChildren } from "react";

import { apiClient } from "@/api/apiClient";
import { safeReadLS, safeRemoveLS, safeWriteLS } from "@/lib/storage";
import { useCoachInsight } from "./useCoachInsight";

const cacheKey = "hub_coach_insight_cache_v1";
const beforeMidnight = new Date(2026, 11, 27, 23, 59);
const afterMidnight = new Date(2026, 11, 28, 0, 1);
const previousDayAdvice = { date: "2026-12-27", text: "Порада за неділю" };
const newDayAdvice = { date: "2026-12-28", text: "Порада за понеділок" };
const queryClients: QueryClient[] = [];

function renderCoachInsight() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClients.push(client);
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <ApiClientProvider client={apiClient}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </ApiClientProvider>
    );
  }
  return renderHook(() => useCoachInsight(), { wrapper: Wrapper });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(beforeMidnight);
  safeRemoveLS(cacheKey);
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
  safeRemoveLS(cacheKey);
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("uses today's saved advice without spending a generation request", async () => {
  safeWriteLS(cacheKey, previousDayAdvice);
  const getMemory = jest
    .spyOn(apiClient.coach, "getMemory")
    .mockResolvedValue({});
  const postInsight = jest
    .spyOn(apiClient.coach, "postInsight")
    .mockResolvedValue({ insight: "Зайва порада" });

  const { result } = renderCoachInsight();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });

  expect(result.current.insight).toBe(previousDayAdvice.text);
  expect(result.current.loading).toBe(false);
  expect(getMemory).not.toHaveBeenCalled();
  expect(postInsight).not.toHaveBeenCalled();
});

it("replaces yesterday's advice after local midnight even if memory is unavailable", async () => {
  safeWriteLS(cacheKey, previousDayAdvice);
  const getMemory = jest
    .spyOn(apiClient.coach, "getMemory")
    .mockRejectedValue(new Error("Памʼять недоступна"));
  const postInsight = jest
    .spyOn(apiClient.coach, "postInsight")
    .mockResolvedValue({ insight: newDayAdvice.text });
  const hook = renderCoachInsight();
  expect(hook.result.current.insight).toBe(previousDayAdvice.text);

  jest.setSystemTime(afterMidnight);
  hook.rerender(undefined);
  expect(hook.result.current.insight).toBeNull();
  expect(hook.result.current.loading).toBe(true);

  await waitFor(() => {
    expect(hook.result.current.insight).toBe(newDayAdvice.text);
    expect(safeReadLS(cacheKey)).toEqual(newDayAdvice);
  });
  expect(hook.result.current.error).toBeNull();
  expect(getMemory).toHaveBeenCalledTimes(1);
  expect(postInsight).toHaveBeenCalledTimes(1);
  expect(postInsight).toHaveBeenCalledWith({
    snapshot: expect.objectContaining({ finyk: expect.any(Object) }),
    memory: null,
  });

  hook.unmount();
  const reopened = renderCoachInsight();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });
  expect(reopened.result.current.insight).toBe(newDayAdvice.text);
  expect(getMemory).toHaveBeenCalledTimes(1);
  expect(postInsight).toHaveBeenCalledTimes(1);
});
