// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSpeech } from "./useSpeech";

const groq = {
  listening: false,
  uploading: false,
  supported: true,
  start: vi.fn(),
  stop: vi.fn(),
  toggle: vi.fn(),
};
const webspeech = {
  listening: false,
  supported: true,
  start: vi.fn(),
  stop: vi.fn(),
  toggle: vi.fn(),
};
let groqOptions: {
  module?: string;
  onProviderUnavailable?: () => void;
} = {};

vi.mock("@shared/components/ui/voice/useGroqVoiceInput", () => ({
  useGroqVoiceInput: (options: typeof groqOptions) => {
    groqOptions = options;
    return groq;
  },
}));
vi.mock("@shared/components/ui/voice/useVoiceInput", () => ({
  useVoiceInput: () => webspeech,
}));

describe("useSpeech", () => {
  beforeEach(() => {
    groq.supported = true;
    groq.uploading = false;
    webspeech.supported = true;
    groq.toggle.mockClear();
    webspeech.toggle.mockClear();
  });

  it("йде через серверне розпізнавання, коли браузер уміє записувати", () => {
    const { result } = renderHook(() => useSpeech(vi.fn()));
    act(() => result.current.toggle());
    expect(groq.toggle).toHaveBeenCalledTimes(1);
    expect(webspeech.toggle).not.toHaveBeenCalled();
    expect(groqOptions.module).toBe("hub");
  });

  // iOS standalone-PWA: Web Speech не працює (`useVoiceInput.supported`
  // там false), запис аудіо працює. Кнопка має лишатись живою.
  it("лишається доступним, коли Web Speech немає, а запис є", () => {
    webspeech.supported = false;
    const { result } = renderHook(() => useSpeech(vi.fn()));
    expect(result.current.supported).toBe(true);
    act(() => result.current.toggle());
    expect(groq.toggle).toHaveBeenCalledTimes(1);
  });

  it("бере Web Speech, коли запису аудіо немає", () => {
    groq.supported = false;
    const { result } = renderHook(() => useSpeech(vi.fn()));
    act(() => result.current.toggle());
    expect(webspeech.toggle).toHaveBeenCalledTimes(1);
    expect(groq.toggle).not.toHaveBeenCalled();
  });

  it("недоступний, коли немає жодного шляху", () => {
    groq.supported = false;
    webspeech.supported = false;
    const { result } = renderHook(() => useSpeech(vi.fn()));
    expect(result.current.supported).toBe(false);
  });

  it("після 503 перемикається на Web Speech, якщо він є", () => {
    const onError = vi.fn();
    const { result } = renderHook(() => useSpeech(vi.fn(), onError));
    act(() => groqOptions.onProviderUnavailable?.());
    expect(onError).toHaveBeenCalledWith(
      "Голосовий сервер недоступний, перемикаюсь на розпізнавання в браузері.",
    );
    act(() => result.current.toggle());
    expect(webspeech.toggle).toHaveBeenCalledTimes(1);
  });

  it("після 503 без Web Speech кнопка не зникає і не обіцяє перемикання", () => {
    webspeech.supported = false;
    const onError = vi.fn();
    const { result } = renderHook(() => useSpeech(vi.fn(), onError));
    act(() => groqOptions.onProviderUnavailable?.());
    expect(onError).toHaveBeenCalledWith(
      "Голосовий ввід зараз недоступний. Спробуй пізніше.",
    );
    expect(result.current.supported).toBe(true);
  });
});
