import {
  SPEECH_PROVIDER_IDS,
  type SpeechProviderId,
} from "@sergeant/api-client";
import { speechApi } from "@shared/api";
import {
  HUB_PREF_CLOUD_VOICE,
  HUB_PREF_CLOUD_VOICE_PROVIDER,
  readHubPref,
} from "../settings/hubPrefs";
import {
  cleanTextForSpeech,
  speak,
  stopSpeaking,
  unlockTTS,
  type SpeakHandlers,
} from "./hubChatSpeech";

/**
 * Озвучка відповіді чату голосом ElevenLabs через `POST /api/speech`, із
 * голосом пристрою як запасним шляхом. Спека:
 * `docs/work/specs/hubchat-voice-reply-elevenlabs.md`.
 *
 * AI-CONTEXT: до сервера ходимо лише після того, як людина підтвердила
 * попередження про те, що текст відповіді піде в сторонній сервіс
 * (`HUB_PREF_CLOUD_VOICE`, аркуш при вмиканні озвучки). Без
 * підтвердження і на будь-яку відмову сервера звучить голос пристрою.
 */

/** Скільки чекаємо, що завантажене аудіо справді заграє (як у `speak`). */
const PLAY_START_TIMEOUT_MS = 3000;

/**
 * Коротка тиша у WAV (8 кГц, моно, 16 біт): нею «розблоковуємо» елемент у
 * жесті. Blob, а не `data:`: CSP застосунку дозволяє медіа лише з `'self'`
 * і `blob:`.
 */
function silentWavUrl(): string {
  if (silentUrl) return silentUrl;
  const samples = 400;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples * 2, true);
  silentUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  return silentUrl;
}

export interface ReplySpeechHandlers extends SpeakHandlers {
  /** Денний запас озвучки вичерпано; кличеться не частіше ніж раз на день. */
  onCapHit?: () => void;
}

/**
 * Заміри на час порівняння провайдерів: хто говорив і скільки минуло від
 * запиту до першого звуку. Слухач один (чат показує тост); кличеться лише
 * коли провайдера вибрано явно в налаштуваннях.
 */
export interface ReplySpeechTiming {
  provider: SpeechProviderId;
  msToSound: number;
}
let timingListener: ((timing: ReplySpeechTiming) => void) | null = null;

/**
 * Теж на час порівняння: явно вибраний провайдер відмовив, і замість нього
 * говорить голос пристрою. Причина коротка, з відповіді сервера.
 */
export interface ReplySpeechFailure {
  provider: SpeechProviderId;
  reason: string;
}
let failureListener: ((failure: ReplySpeechFailure) => void) | null = null;

export function setReplySpeechFailureListener(
  listener: ((failure: ReplySpeechFailure) => void) | null,
): void {
  failureListener = listener;
}

export function setReplySpeechTimingListener(
  listener: ((timing: ReplySpeechTiming) => void) | null,
): void {
  timingListener = listener;
}

/** Провайдер, якого людина вибрала для порівняння; `undefined` це типовий. */
export function chosenCloudVoiceProvider(): SpeechProviderId | undefined {
  const raw = readHubPref<string>(HUB_PREF_CLOUD_VOICE_PROVIDER, "");
  return SPEECH_PROVIDER_IDS.find((id) => id === raw);
}

let sharedAudio: HTMLAudioElement | null = null;
let silentUrl: string | null = null;
/** Скасовує поточну спробу: запит, відтворення або очікування старту. */
let cancelCurrent: (() => void) | null = null;
let capHitDay: string | null = null;

export function isCloudVoiceEnabled(): boolean {
  return readHubPref<boolean>(HUB_PREF_CLOUD_VOICE, false);
}

function getAudio(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  if (!sharedAudio) sharedAudio = new Audio();
  return sharedAudio;
}

/**
 * Кликати з обробника жесту. iPhone дозволяє пізніше відтворення без жесту
 * лише на елементі, який уже грав у жесті.
 */
export function unlockCloudAudio(): void {
  if (!isCloudVoiceEnabled()) return;
  const audio = getAudio();
  if (!audio || !audio.paused) return;
  audio.src = silentWavUrl();
  void audio.play().catch(() => {
    /* без жесту або без звуку: спрацює запасний шлях */
  });
}

/**
 * Розблоковує обидва шляхи озвучки перед відповіддю, яка прийде без жесту.
 *
 * AI-DANGER: не кликати перед стартом запису на iPhone, див. коментар у
 * `ChatInput.toggleMic`.
 */
export function unlockReplySpeech(): void {
  unlockTTS();
  unlockCloudAudio();
}

export function isReplySpeaking(): boolean {
  if (sharedAudio && !sharedAudio.paused && !sharedAudio.ended) return true;
  return typeof window !== "undefined" && !!window.speechSynthesis?.speaking;
}

export function stopReplySpeech(): void {
  cancelCurrent?.();
  stopSpeaking();
}

function reportCapHit(handlers: ReplySpeechHandlers): void {
  const today = new Date().toDateString();
  if (capHitDay === today) return;
  capHitDay = today;
  handlers.onCapHit?.();
}

/**
 * Озвучує відповідь. Стан «говорю» вмикай з `onStart`: до нього аудіо ще
 * завантажується або не почалось.
 */
export function speakReply(
  text: string,
  handlers: ReplySpeechHandlers = {},
): void {
  stopReplySpeech();

  const audio = isCloudVoiceEnabled() ? getAudio() : null;
  const clean = audio ? cleanTextForSpeech(text) : "";
  if (!audio || !clean) {
    speak(text, handlers);
    return;
  }

  const abort = new AbortController();
  let settled = false;
  let objectUrl: string | null = null;
  let watchdog: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    clearTimeout(watchdog);
    audio.onplaying = null;
    audio.onended = null;
    audio.onerror = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    if (cancelCurrent === cancel) cancelCurrent = null;
  };
  /** Кінець без запасного шляху: відтворилось до кінця або людина зупинила. */
  const finish = () => {
    if (settled) return;
    settled = true;
    cleanup();
    handlers.onEnd?.();
  };
  /** Хмарний голос не вийшов: те саме каже голос пристрою. */
  const fallback = () => {
    if (settled) return;
    settled = true;
    audio.pause();
    cleanup();
    speak(text, handlers);
  };
  const cancel = () => {
    abort.abort();
    audio.pause();
    finish();
  };
  cancelCurrent = cancel;

  const provider = chosenCloudVoiceProvider();
  const requestedAt = performance.now();

  speechApi
    .synthesize(provider ? { text: clean, provider } : { text: clean }, {
      signal: abort.signal,
    })
    .then((result) => {
      if (settled) return;
      if (result.outcome !== "ok") {
        if (result.outcome === "cap_hit") reportCapHit(handlers);
        else if (provider) {
          failureListener?.({
            provider,
            reason: result.reason ?? String(result.status),
          });
        }
        fallback();
        return;
      }
      objectUrl = URL.createObjectURL(result.audio);
      audio.onplaying = () => {
        clearTimeout(watchdog);
        if (provider) {
          timingListener?.({
            provider,
            msToSound: Math.round(performance.now() - requestedAt),
          });
        }
        handlers.onStart?.();
      };
      audio.onended = finish;
      audio.onerror = fallback;
      audio.src = objectUrl;
      watchdog = setTimeout(fallback, PLAY_START_TIMEOUT_MS);
      audio.play().catch(fallback);
    })
    .catch(fallback);
}

/** Лише для тестів: скидає стан модуля між кейсами. */
export function __resetReplySpeechForTests(): void {
  cancelCurrent = null;
  sharedAudio = null;
  silentUrl = null;
  capHitDay = null;
  timingListener = null;
  failureListener = null;
}
