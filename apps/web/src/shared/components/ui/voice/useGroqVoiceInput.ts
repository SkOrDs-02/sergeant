import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeApi } from "@shared/api";
import { friendlyApiError } from "@shared/lib/api/friendlyApiError";
import { isIOSStandalonePWA } from "@shared/lib/platform/iosStandalone";
import type { TranscribeModule } from "@sergeant/shared";
import type { AccessDenial } from "@shared/lib/api/accessDenial";
import { accessDenialCopy } from "../../../../core/access/accessDenialCopy";
import { useCanUse } from "../../../../core/access/useCanUse";
import {
  closeMeterContext,
  createMeterContext,
  startMicLevelMeter,
} from "./micLevelMeter";
import { createSilenceDetector, levelStep } from "./silenceDetector";

/* -------------------------------------------------------------------------- *
 *  Groq Whisper — server-side STT через `/api/transcribe`.
 * -------------------------------------------------------------------------- */

const GROQ_MAX_DURATION_MS = 60_000; // hard cap, щоб не палити квоту випадково
const GROQ_MIN_DURATION_MS = 250; // менше — майже завжди мовчання
// Скільки чекаємо подію `stop` від рекордера, перш ніж завершити запис самі.
const STOP_EVENT_GRACE_MS = 1500;
// Мові вистачає 32 кбіт/с. Типовий бітрейт iPhone (AAC) у кілька разів
// більший, і на мобільній мережі це зайві секунди вивантаження.
const GROQ_AUDIO_BITS_PER_SECOND = 32_000;

/**
 * Підбирає `audio/*` MIME-тип, який підтримує MediaRecorder у поточному
 * браузері. Порядок важливий: WebM/Opus — універсал на Chrome/Android,
 * MP4/AAC — єдина опція на iOS Safari ≥ 14.5.
 */
function pickRecorderMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  for (const t of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(t)) return t;
    } catch {
      /* deno/jsdom no-op */
    }
  }
  return "";
}

function isGroqSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  if (!navigator.mediaDevices?.getUserMedia) return false;
  if (typeof MediaRecorder === "undefined") return false;
  if (typeof FormData === "undefined") return false;
  return pickRecorderMimeType() !== null;
}

export interface UseGroqVoiceInputOptions {
  lang?: string | undefined;
  promptHint?: string | undefined;
  /**
   * Модуль-виклик (`?module=`). Для `nutrition`/`fizruk` сервер без згоди на
   * дані про здоровʼя відповідає 403 ДО Groq. Декларативний тег: без нього
   * гейту немає.
   */
  module?: TranscribeModule | undefined;
  onResult?: ((transcript: string) => void) | undefined;
  onError?: ((message: string) => void) | undefined;
  /**
   * Викликається при 503 від `/api/transcribe` (ключ Groq не сконфігурований).
   * Викликача треба переключитися на Web Speech API для решти сесії.
   */
  onProviderUnavailable?: (() => void) | undefined;
  /**
   * Причина, з якої запис НЕ почали (A3, поставка 2). Хто її передає —
   * показує картку `AccessDenialNotice`; хто ні — отримує ту саму
   * причину одним рядком через `onError`, тож жоден наявний виклик не
   * лишається без пояснення.
   */
  onDenied?: ((denial: AccessDenial) => void) | undefined;
}

export interface UseGroqVoiceInputReturn {
  /** Тап уже був, мікрофон ще вмикається (дозвіл, розгін). */
  starting: boolean;
  listening: boolean;
  /** Гучність голосу сходинками 0..3; 0 також коли вимірювати нічим. */
  level: 0 | 1 | 2 | 3;
  /** Запис сам завершиться після паузи (є чим міряти гучність). */
  autoStop: boolean;
  uploading: boolean;
  supported: boolean;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

export function useGroqVoiceInput({
  lang = "uk-UA",
  promptHint,
  module,
  onResult,
  onError,
  onProviderUnavailable,
  onDenied,
}: UseGroqVoiceInputOptions = {}): UseGroqVoiceInputReturn {
  const canUse = useCanUse();
  const [starting, setStarting] = useState(false);
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(0);
  const [autoStop, setAutoStop] = useState(false);
  const startingRef = useRef(false);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const stopMeterRef = useRef<(() => void) | null>(null);
  const disposedRef = useRef(false);
  const cancelStartRef = useRef(false);
  const finalizeRef = useRef<(() => void) | null>(null);
  const [uploading, setUploading] = useState(false);
  const [supported] = useState(() => isGroqSupported());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef<number>(0);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const cleanup = useCallback(() => {
    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    stopMeterRef.current?.();
    stopMeterRef.current = null;
    closeMeterContext(meterCtxRef.current);
    meterCtxRef.current = null;
    setLevel(0);
    setAutoStop(false);
    if (streamRef.current) {
      try {
        for (const t of streamRef.current.getTracks()) t.stop();
      } catch {
        /* noop */
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  const upload = useCallback(
    async (blob: Blob, mimeType: string) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setUploading(true);
      try {
        // Whisper бере 2-літерний ISO-код (`uk-UA` → `uk`).
        const isoLang = lang.split("-")[0]?.trim();
        const query: { language?: string; prompt?: string; module?: string } =
          {};
        if (module) query.module = module;
        if (isoLang) query.language = isoLang;
        if (promptHint && promptHint.trim()) {
          query.prompt = promptHint.trim().slice(0, 1024);
        }
        const result = await transcribeApi.send(
          { audio: blob, mimeType },
          query,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        switch (result.outcome) {
          case "ok": {
            const text = result.data.text.trim();
            if (text) onResult?.(text);
            else onError?.("Не вдалося розпізнати мову. Спробуй ще раз.");
            return;
          }
          case "provider_unavailable":
            // Текст для людини формулює ВИКЛИКАЧ, і це не косметика.
            // Тут стояло «перемикаюсь на браузерне розпізнавання» — на
            // iOS standalone-PWA це була неправда: Web Speech там не
            // працює (WebKit 185448/215884), тож кнопка не перемикалась,
            // а зникала з екрана. Обіцянка в тексті плюс зниклий контрол
            // гірші за просто збій: людина щойно говорила, їй сказали про
            // перемикання, і після цього немає ні кнопки, ні пояснення.
            // Лише викликач знає, чи є куди перемикатись, — тож слово за
            // ним. Фолбек нижче лишається для тих, хто хендлера не дав.
            if (onProviderUnavailable) onProviderUnavailable();
            else onError?.("Голосовий сервер тимчасово недоступний.");
            return;
          case "health_consent_required":
            // Той самий текст-дія, що в чаті (#1250): «Налаштування → Дані
            // та приватність». Сухе «щось пішло не так» тут глухий кут.
            onError?.(friendlyApiError(403, result.message));
            return;
          case "unauthorized":
            onError?.(
              "Сесія завершилась. Увійди знову, щоб користуватись голосом.",
            );
            return;
          case "rate_limited":
            onError?.("Забагато голосових запитів. Спробуй за хвилину.");
            return;
          case "payload_too_large":
            onError?.("Запис задовгий. Зроби коротшим і повтори.");
            return;
          case "unsupported_media_type":
            onError?.("Браузер записав невідомий формат. Оновись і повтори.");
            return;
          case "error":
            onError?.("Не вдалося розпізнати запис. Спробуй ще раз.");
            return;
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if ((err as { name?: string })?.name === "AbortError") return;
        if ((err as { kind?: string })?.kind === "aborted") return;
        onError?.("Не вдалося надіслати аудіо. Перевір інтернет.");
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          if (!disposedRef.current) setUploading(false);
        }
      }
    },
    [lang, promptHint, module, onResult, onError, onProviderUnavailable],
  );

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec) {
      // Тап прийшов, поки мікрофон ще вмикався: скасовуємо запуск.
      if (startingRef.current) cancelStartRef.current = true;
      return;
    }
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {
      /* завершимо нижче самі */
    }
    // AI-CONTEXT: на живому iPhone (2026-12-14, чат) другий тап запис не
    // зупиняв. Тому зупинка не покладається на подію `stop` рекордера:
    // якщо вона не прийшла, запис завершуємо самі з тим, що встигло
    // записатись.
    const finalize = finalizeRef.current;
    if (finalize) setTimeout(finalize, STOP_EVENT_GRACE_MS);
  }, []);

  const start = useCallback(async () => {
    if (recorderRef.current || startingRef.current || uploading) return;

    // AI-DANGER: гейт стоїть ПЕРЕД `getUserMedia`. Інакше браузер питає
    // дозвіл на мікрофон, людина його дає, запис іде — і аж тоді сервер
    // віддає 401. Саме цю послідовність власник описав як «дізнаюсь про
    // заборону надто пізно»; переставити цей блок нижче означає
    // повернути її.
    const denial = canUse("voice-input");
    if (denial) {
      if (onDenied) onDenied(denial);
      else onError?.(accessDenialCopy(denial).short);
      return;
    }

    const mimeType = pickRecorderMimeType();
    if (mimeType === null) {
      onError?.("Браузер не підтримує запис аудіо.");
      return;
    }

    // До першого `await`: Safari запускає AudioContext лише з жесту.
    meterCtxRef.current = createMeterContext();
    startingRef.current = true;
    // Скасування стосується лише цієї спроби, не попередньої.
    cancelStartRef.current = false;
    setStarting(true);
    const endStarting = () => {
      startingRef.current = false;
      setStarting(false);
    };

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const cancelled = disposedRef.current || cancelStartRef.current;
      endStarting();
      cleanup();
      if (cancelled) return;
      const name = (err as { name?: string })?.name || "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        // iOS standalone-PWA не запамʼятовує дозвіл (WebKit 327237) і
        // питає його на кожен запуск: «налаштування браузера» там нічого
        // не дають, допомагає повторний тап і «Дозволити».
        onError?.(
          isIOSStandalonePWA()
            ? "Немає дозволу на мікрофон. Натисни ще раз і вибери «Дозволити»: iPhone питає про це після кожного запуску застосунку."
            : "Немає дозволу на мікрофон. Дай його в налаштуваннях браузера.",
        );
      } else if (name === "NotFoundError") {
        onError?.("Мікрофон не знайдено.");
      } else {
        onError?.("Не вдалося отримати доступ до мікрофона.");
      }
      return;
    }
    if (disposedRef.current || cancelStartRef.current) {
      for (const t of stream.getTracks()) t.stop();
      cancelStartRef.current = false;
      endStarting();
      cleanup();
      return;
    }
    streamRef.current = stream;

    const recorder = new MediaRecorder(stream, {
      audioBitsPerSecond: GROQ_AUDIO_BITS_PER_SECOND,
      ...(mimeType ? { mimeType } : {}),
    });
    recorderRef.current = recorder;
    const isCurrent = () =>
      !disposedRef.current && recorderRef.current === recorder;
    // Масив належить цьому запису: запізніла подія старого рекордера не
    // має потрапити в наступний запис.
    const chunks: BlobPart[] = [];
    startedAtRef.current = Date.now();

    let finalized = false;
    recorder.addEventListener("dataavailable", (e: BlobEvent) => {
      if (!finalized && e.data && e.data.size > 0) chunks.push(e.data);
    });
    // Стан «слухаю» вмикаємо самі одразу після `recorder.start()`, а не з
    // події `start`: вона на iPhone може запізнитись або не прийти, і тоді
    // кнопка лишалась у «вмикаю мікрофон» і не реагувала на другий тап.
    let listeningBegun = false;
    const beginListening = () => {
      if (listeningBegun || !isCurrent()) return;
      listeningBegun = true;
      endStarting();
      setListening(true);
      const detector = createSilenceDetector(Date.now());
      let framesSeen = false;
      stopMeterRef.current = startMicLevelMeter(
        meterCtxRef.current,
        stream,
        (rms, now) => {
          if (!framesSeen) {
            framesSeen = true;
            setAutoStop(true);
          }
          setLevel(levelStep(rms, detector.threshold()));
          if (detector.push(rms, now)) stop();
        },
      );
    };
    const finalize = () => {
      if (finalized || !isCurrent()) return;
      finalized = true;
      finalizeRef.current = null;
      setListening(false);
      const duration = Date.now() - startedAtRef.current;
      const finalMime = recorder.mimeType || mimeType || "audio/webm";
      endStarting();
      cleanup();
      if (duration < GROQ_MIN_DURATION_MS) {
        onError?.("Запис занадто короткий, затисни й говори кілька секунд.");
        return;
      }
      if (chunks.length === 0) {
        onError?.("Мікрофон нічого не записав. Спробуй ще раз.");
        return;
      }
      const blob = new Blob(chunks, { type: finalMime });
      void upload(blob, finalMime);
    };
    finalizeRef.current = finalize;

    recorder.addEventListener("start", beginListening);
    recorder.addEventListener("stop", finalize);
    recorder.addEventListener("error", () => {
      if (finalized || !isCurrent()) return;
      finalized = true;
      finalizeRef.current = null;
      onError?.("Не вдалося записати аудіо. Перевір доступ до мікрофона.");
      endStarting();
      cleanup();
      setListening(false);
    });

    try {
      recorder.start();
      beginListening();
      stopTimerRef.current = setTimeout(() => {
        stop();
      }, GROQ_MAX_DURATION_MS);
    } catch {
      finalized = true;
      finalizeRef.current = null;
      onError?.("Не вдалося почати запис.");
      endStarting();
      cleanup();
      setListening(false);
    }
  }, [uploading, canUse, onDenied, onError, cleanup, upload, stop]);

  const toggle = useCallback(() => {
    // За рефами, не за станом: стан може відставати від рекордера, і тоді
    // другий тап запускав би новий запис замість зупинки.
    if (recorderRef.current || startingRef.current) stop();
    else void start();
  }, [start, stop]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      cancelStartRef.current = true;
      try {
        abortRef.current?.abort();
      } catch {
        /* noop */
      }
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          /* noop */
        }
      }
      cleanup();
    };
  }, [cleanup]);

  return {
    starting,
    listening,
    level,
    autoStop,
    uploading,
    supported,
    start,
    stop,
    toggle,
  };
}
