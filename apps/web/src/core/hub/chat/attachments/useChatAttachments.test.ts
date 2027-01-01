/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { hasDirtyState } from "@shared/lib/ui/dirtyState";
import { useChatAttachments } from "./useChatAttachments";

it("вибраний файл без тексту вважається незбереженим вводом, доки його не прибрали", () => {
  const { result, unmount } = renderHook(() => useChatAttachments());
  expect(hasDirtyState()).toBe(false);

  const pick = () =>
    act(() =>
      result.current.add([new File(["x"], "shot.png", { type: "image/png" })]),
    );
  pick();
  expect(hasDirtyState()).toBe(true);
  act(() => result.current.remove(0));
  expect(hasDirtyState()).toBe(false);

  pick();
  unmount();
  expect(hasDirtyState()).toBe(false);
});
