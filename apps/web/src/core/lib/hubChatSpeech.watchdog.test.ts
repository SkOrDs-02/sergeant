// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { speak } from "./hubChatSpeech";

class FakeUtterance {
  lang = "";
  rate = 1;
  pitch = 1;
  voice: unknown = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

describe("speak: сторож старту озвучення", () => {
  let spoken: FakeUtterance[] = [];
  const cancel = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    spoken = [];
    cancel.mockReset();
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel,
        getVoices: () => [{ lang: "uk-UA", name: "Lesya" }],
        speak: (u: FakeUtterance) => spoken.push(u),
        addEventListener: vi.fn(),
        speaking: true,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("якщо голос так і не зазвучав, знімає озвучення і повідомляє про кінець", () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    speak("Привіт", { onStart, onEnd });
    expect(spoken).toHaveLength(1);

    vi.advanceTimersByTime(3000);

    expect(onStart).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    // Перший cancel чистить чергу перед стартом, другий знімає завислу репліку.
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it("коли голос зазвучав, сторож мовчить, а кінець приходить з onend", () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    speak("Привіт", { onStart, onEnd });
    spoken[0]?.onstart?.();
    vi.advanceTimersByTime(5000);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    spoken[0]?.onend?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
