/** Status: Active. Перевірка запитів ручної й автоматичної генерації. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiClientProvider } from "@sergeant/api-client/react";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";

import { apiClient } from "@/api/apiClient";
import { useWeeklyDigest } from "./useWeeklyDigest";

jest.mock("./weeklyDigestStorage", () => ({
  loadDigest: () => null,
  saveDigest: jest.fn(),
}));

jest.mock("./weeklyDigestAggregates", () => ({
  buildWeeklyDigestPayload: () => ({ weekRange: "07.12–13.12" }),
  getWeekRange: () => "07.12–13.12",
}));

afterEach(() => jest.restoreAllMocks());

it("uses the supplied auto week and only sends ifAbsent for auto generation", async () => {
  const generate = jest.spyOn(apiClient.weeklyDigest, "generate");
  generate.mockResolvedValue({
    report: {
      finyk: null,
      fizruk: null,
      nutrition: null,
      routine: null,
      overallRecommendations: [],
    },
    generatedAt: "2026-12-21T10:00:00.000Z",
  });
  jest.spyOn(apiClient.coach, "postMemory").mockResolvedValue({ ok: true });

  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity } },
  });
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <ApiClientProvider client={apiClient}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </ApiClientProvider>
    );
  }

  const { result, unmount } = renderHook(() => useWeeklyDigest(), {
    wrapper: Wrapper,
  });
  try {
    const { weekKey } = result.current;
    await act(async () => {
      await result.current.generate();
      await result.current.generate({ autoWeekKey: "2026-12-14" });
    });
    expect(generate.mock.calls).toEqual([
      [{ weekKey, weekRange: "07.12–13.12" }],
      [{ weekKey: "2026-12-14", weekRange: "07.12–13.12", ifAbsent: true }],
    ]);
  } finally {
    unmount();
    client.clear();
  }
});
