/** Status: Active. Цілі навігації мобільного глобального пошуку. */
import { act, cleanup, renderHook } from "@testing-library/react-native";

import { hrefForHit } from "./hubSearchNav";
import { clearRecentQueries, getRecentQueries } from "./hubSearchRecents";
import { searchActions } from "./searchActions";
import { searchAssistantTools, searchSettings } from "./searchSettings";
import { useSearchEngine } from "./useSearchEngine";

const mockPush = jest.fn();
const mockSend = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock("@sergeant/api-client/react", () => ({
  useApiClient: () => ({ chat: { send: mockSend } }),
}));

it("routes all four quick actions to their module tabs", () => {
  const routes = searchActions([]).map((hit) => [hit.id, hrefForHit(hit)]);

  expect(routes).toEqual([
    ["action_add_expense", "/(tabs)/finyk"],
    ["action_start_workout", "/(tabs)/fizruk"],
    ["action_add_habit", "/(tabs)/routine"],
    ["action_add_meal", "/(tabs)/nutrition"],
  ]);
});

it("routes a reminder settings hit to the mobile settings screen", () => {
  const hit = searchSettings(["нагадування"]).find(
    (result) => result.id === "settings_notifications",
  );

  expect(hit?.target).toEqual({ kind: "settings", sectionId: "notifications" });
  expect(hit && hrefForHit(hit)).toBe("/settings");
});

it("routes a capability hit to the assistant catalogue", () => {
  const hit = searchAssistantTools(["витрату"]).find(
    (result) => result.id === "assistant_create_transaction",
  );

  expect(hit?.target).toMatchObject({
    kind: "assistant",
    capability: { id: "create_transaction" },
  });
  expect(hit && hrefForHit(hit)).toBe("/assistant");
});

it("asks the inline AI with the selected query and keeps search open", async () => {
  jest.useFakeTimers();
  mockPush.mockClear();
  mockSend.mockResolvedValue({ text: "Порада для ранку" });
  clearRecentQueries();
  const onClose = jest.fn();

  try {
    const { result } = renderHook(() =>
      useSearchEngine({ onClose, autoFocus: false }),
    );
    act(() => {
      result.current.setQuery("  порада про ранок  ");
    });
    await act(async () => {
      jest.advanceTimersByTime(150);
    });
    const hit = result.current.results.find(
      (entry) => entry.target.kind === "ai-handoff",
    );
    if (!hit) throw new Error("Пошук не запропонував запит до AI");

    await act(async () => {
      result.current.openHit(hit);
    });

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledWith(
      {
        context: "",
        messages: [{ role: "user", content: "порада про ранок" }],
      },
      { signal: expect.any(AbortSignal) },
    );
    expect(result.current.inlineAi.state).toMatchObject({
      status: "success",
      answer: "Порада для ранку",
    });
    expect(getRecentQueries()).toEqual(["порада про ранок"]);
    expect(mockPush).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    cleanup();
    clearRecentQueries();
    jest.useRealTimers();
  }
});
