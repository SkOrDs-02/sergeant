/**
 * Рішення «людина договорила» за гучністю мікрофона.
 *
 * AI-CONTEXT: до 2026-12-13 запис ішов, доки людина не тапне вдруге
 * (стеля 60 с). На першому живому прогоні на iPhone це прочиталось як
 * «не спрацювало»: текст зʼявлявся лише після ручної зупинки. Тепер запис
 * завершується сам після паузи, а ручний тап лишається запасним шляхом.
 */

/** Нижня межа порога: тихіше за це вважаємо шумом кімнати. */
const FLOOR_RMS = 0.012;
/**
 * Верхня межа порога. Якщо людина заговорила одразу, найтихіший бачений
 * кадр уже є мовою, і без стелі поріг став би вищим за сам голос.
 */
const CEILING_RMS = 0.06;
/** Голос має бути у стільки разів гучніший за виміряний фон. */
const NOISE_RATIO = 2.5;
/** Перші мілісекунди не рахуємо: там тап по кнопці й розгін мікрофона. */
const WARMUP_MS = 300;
/** Стільки гучних кадрів поспіль треба, щоб повірити, що це мова, а не стук. */
const VOICED_FRAMES_TO_TRUST = 2;
/** Пауза після мови, після якої запис завершується. */
export const SILENCE_STOP_MS = 1000;
/**
 * Кадр рахується голосом, лише якщо він не набагато тихіший за найгучніше
 * почуте. На iPhone шум кімнати між словами плаває і сам перелазив через
 * поріг від фону, тож пауза тяглась довше за задуману.
 */
const PEAK_RATIO = 0.2;
/** Пік повільно згасає, щоб один вигук не заглушив решту запису. */
const PEAK_DECAY = 0.99;

export interface SilenceDetector {
  /** Повертає `true`, коли після мови настала достатня пауза. */
  push: (rms: number, now: number) => boolean;
  /** Поточний поріг: кадр гучніший за нього рахується голосом. */
  threshold: () => number;
}

export function createSilenceDetector(
  startedAt: number,
  silenceMs: number = SILENCE_STOP_MS,
): SilenceDetector {
  let noise = Number.POSITIVE_INFINITY;
  let voicedRun = 0;
  let heard = false;
  let lastVoiceAt = 0;
  let peak = 0;

  const threshold = () =>
    Math.min(
      CEILING_RMS,
      Math.max(FLOOR_RMS, Number.isFinite(noise) ? noise * NOISE_RATIO : 0),
    );

  return {
    threshold,
    push(rms, now) {
      // Фон оцінюємо як найтихіший бачений кадр: мова його лише піднімає,
      // тож мінімум тримається на рівні кімнати.
      if (rms < noise) noise = rms;
      if (now - startedAt < WARMUP_MS) return false;
      peak *= PEAK_DECAY;
      if (rms > Math.max(threshold(), peak * PEAK_RATIO)) {
        voicedRun += 1;
        if (voicedRun >= VOICED_FRAMES_TO_TRUST) {
          heard = true;
          lastVoiceAt = now;
          // Пік росте лише з підтвердженої мови: одиночний стук не має
          // заглушити фразу, що йде за ним.
          if (rms > peak) peak = rms;
        }
      } else {
        voicedRun = 0;
      }
      return heard && now - lastVoiceAt >= silenceMs;
    },
  };
}

/** Гучність кадру сходинками 0..3 для індикатора (0 означає тишу). */
export function levelStep(rms: number, threshold: number): 0 | 1 | 2 | 3 {
  if (rms <= threshold) return 0;
  if (rms < threshold * 3) return 1;
  if (rms < threshold * 8) return 2;
  return 3;
}
