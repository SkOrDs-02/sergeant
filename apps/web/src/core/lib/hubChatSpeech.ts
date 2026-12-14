export const VOICE_KEYWORDS = /голосом|вголос|скажи|озвуч|прочитай/i;

/** Знімає markdown-розмітку і службові маркери: те саме чує і TTS, і жива область скрінрідера. */
export function cleanTextForSpeech(text: string): string {
  return (
    text
      // `✓` (U+2713) — статус-маркер tool-call-ів у транскрипті чату;
      // TTS його не диктує. Раніше тут стояла emoji `✅`, яку 2026-08-21
      // замінено на типографічний символ (див. `useChatSend`).
      .replace(/[✓✔✅]/g, "")
      .replace(/\[.*?\]/g, "")
      .replace(/id:\S+/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[_*#~`|]/g, "")
      .replace(/\s{2,}/g, " ")
      .trim()
  );
}

function getUkVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => v.lang === "uk-UA") ||
    voices.find((v) => v.lang.startsWith("uk")) ||
    voices.find((v) => v.lang.startsWith("ru")) ||
    null
  );
}

// iOS Safari блокує speechSynthesis.speak() якщо виклик не з user gesture.
// Цей трюк "розблоковує" аудіо: пустий utterance з обробника кліку.
export function unlockTTS(): void {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  const utter = new SpeechSynthesisUtterance("");
  utter.volume = 0;
  utter.lang = "uk-UA";
  window.speechSynthesis.speak(utter);
}

/** Скільки чекаємо, що озвучення справді почнеться. */
const SPEAK_START_TIMEOUT_MS = 3000;

export interface SpeakHandlers {
  /** Голос справді зазвучав. */
  onStart?: () => void;
  /** Озвучення закінчилось, зірвалось або так і не почалось. */
  onEnd?: () => void;
}

/**
 * Озвучує текст. Стан «говорю» вмикай з `onStart`, а не одразу після
 * виклику.
 *
 * AI-CONTEXT: на iPhone `speak()` без жесту користувача мовчки нічого не
 * програє, а `speechSynthesis.speaking` при цьому лишається `true`. Чат
 * вважав, що відповідь озвучується, і тримав жовту кнопку «зупинити» на
 * місці мікрофона вже після відповіді (живий прогін 2026-12-14). Тому
 * тут сторож: не почалось за три секунди, значить не почнеться.
 */
export function speak(text: string, handlers: SpeakHandlers = {}): void {
  if (typeof window === "undefined" || !window.speechSynthesis) {
    handlers.onEnd?.();
    return;
  }
  const clean = cleanTextForSpeech(text);
  if (!clean) {
    handlers.onEnd?.();
    return;
  }

  window.speechSynthesis.cancel();

  let started = false;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(watchdog);
    handlers.onEnd?.();
  };
  const watchdog = setTimeout(() => {
    if (started) return;
    window.speechSynthesis.cancel();
    end();
  }, SPEAK_START_TIMEOUT_MS);

  let spoken = false;
  const doSpeak = () => {
    if (spoken || ended) return;
    spoken = true;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "uk-UA";
    utter.rate = 1.0;
    utter.pitch = 1;
    const voice = getUkVoice();
    if (voice) utter.voice = voice;
    utter.onstart = () => {
      started = true;
      clearTimeout(watchdog);
      handlers.onStart?.();
    };
    utter.onend = end;
    utter.onerror = end;
    window.speechSynthesis.speak(utter);
  };

  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    doSpeak();
  } else {
    window.speechSynthesis.addEventListener("voiceschanged", doSpeak, {
      once: true,
    });
    setTimeout(doSpeak, 500);
  }
}

export function stopSpeaking(): void {
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}
