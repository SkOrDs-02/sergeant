/**
 * Читає гучність мікрофона через Web Audio, щоб показати людині, що її
 * чути, і щоб знати, коли вона замовкла.
 */

const FRAME_MS = 100;

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  if (typeof window.AudioContext !== "undefined") return window.AudioContext;
  // Safari до 14.1 знає лише префіксну назву.
  const legacy: unknown = Reflect.get(window, "webkitAudioContext");
  return typeof legacy === "function" ? (legacy as AudioContextCtor) : null;
}

/**
 * Створює контекст. Викликати СИНХРОННО в обробнику тапу, до першого
 * `await`: Safari дозволяє запустити AudioContext лише з жесту, і після
 * очікування дозволу на мікрофон жест уже втрачено.
 */
export function createMeterContext(): AudioContext | null {
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  try {
    const ctx = new Ctor();
    void ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Чекає, доки контекст запуститься, але недовго: де браузер його не
 * дозволив, `resume()` може не завершитись ніколи.
 */
export async function waitForMeterContext(
  ctx: AudioContext | null,
): Promise<void> {
  if (!ctx || ctx.state !== "suspended") return;
  await Promise.race([
    ctx.resume().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 300)),
  ]);
}

export function closeMeterContext(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === "closed") return;
  void ctx.close().catch(() => undefined);
}

/**
 * Запускає вимірювання. Повертає функцію зупинки або `null`, якщо
 * вимірювати нічим: тоді запис працює як раніше, до ручної зупинки.
 */
export function startMicLevelMeter(
  ctx: AudioContext | null,
  stream: MediaStream,
  onFrame: (rms: number, now: number) => void,
): (() => void) | null {
  if (!ctx || ctx.state !== "running") return null;
  let source: MediaStreamAudioSourceNode;
  let analyser: AnalyserNode;
  try {
    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
  } catch {
    return null;
  }
  const buf = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    onFrame(Math.sqrt(sum / buf.length), Date.now());
  }, FRAME_MS);
  return () => {
    clearInterval(timer);
    try {
      source.disconnect();
    } catch {
      /* noop */
    }
  };
}
