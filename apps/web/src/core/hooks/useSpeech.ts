import { useCallback, useState } from "react";
import { useGroqVoiceInput } from "@shared/components/ui/voice/useGroqVoiceInput";
import { useVoiceInput } from "@shared/components/ui/voice/useVoiceInput";

export interface UseSpeechResult {
  listening: boolean;
  /** Запис зупинено, аудіо розпізнається на сервері. */
  uploading: boolean;
  toggle: () => void;
  supported: boolean;
}

/**
 * Голос чату: той самий стек, що у `VoiceMicButton`. Серверне розпізнавання
 * (`/api/transcribe`), де браузер уміє записувати аудіо; Web Speech лише як
 * запасний шлях.
 *
 * AI-CONTEXT: до 2026-12-13 чат ходив тільки у Web Speech і не мав гейту
 * iOS standalone-PWA. На iPhone з домашнього екрана `webkitSpeechRecognition`
 * існує, але мовчить (WebKit 185448), тож кнопка мікрофона в чаті була
 * мертвою саме там, де чатом користуються найбільше.
 */
export function useSpeech(
  onResult: (transcript: string) => void,
  onError?: (message: string) => void,
): UseSpeechResult {
  const [forceFallback, setForceFallback] = useState(false);

  const webspeech = useVoiceInput({ onResult, onError });
  const handleProviderUnavailable = useCallback(() => {
    if (webspeech.supported) {
      setForceFallback(true);
      onError?.(
        "Голосовий сервер недоступний, перемикаюсь на розпізнавання в браузері.",
      );
      return;
    }
    onError?.("Голосовий ввід зараз недоступний. Спробуй пізніше.");
  }, [webspeech.supported, onError]);
  const groq = useGroqVoiceInput({
    module: "hub",
    onResult,
    onError,
    onProviderUnavailable: handleProviderUnavailable,
  });

  const useGroq = !forceFallback && groq.supported;
  const active = useGroq ? groq : webspeech;

  return {
    listening: active.listening,
    uploading: useGroq ? groq.uploading : false,
    toggle: active.toggle,
    supported: active.supported,
  };
}
