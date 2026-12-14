import { describe, it, expect } from "vitest";
import {
  createSilenceDetector,
  levelStep,
  SILENCE_STOP_MS,
} from "./silenceDetector";

const FRAME = 100;

function feed(
  d: ReturnType<typeof createSilenceDetector>,
  from: number,
  frames: number[],
): { stoppedAt: number | null; end: number } {
  let now = from;
  for (const rms of frames) {
    now += FRAME;
    if (d.push(rms, now)) return { stoppedAt: now, end: now };
  }
  return { stoppedAt: null, end: now };
}

describe("createSilenceDetector", () => {
  it("не зупиняє запис, поки людина ще не заговорила", () => {
    const d = createSilenceDetector(0);
    expect(feed(d, 0, Array(100).fill(0.004)).stoppedAt).toBeNull();
  });

  it("зупиняє після паузи, що йде за мовою", () => {
    const d = createSilenceDetector(0);
    const quiet = Array(5).fill(0.004);
    const speech = Array(10).fill(0.08);
    const pause = Array(30).fill(0.004);
    const { stoppedAt } = feed(d, 0, [...quiet, ...speech, ...pause]);
    const speechEnd = (quiet.length + speech.length) * FRAME;
    expect(stoppedAt).toBe(speechEnd + SILENCE_STOP_MS);
  });

  it("не вважає мовою короткий стук", () => {
    const d = createSilenceDetector(0);
    const frames = [...Array(5).fill(0.004), 0.3, ...Array(40).fill(0.004)];
    expect(feed(d, 0, frames).stoppedAt).toBeNull();
  });

  it("коротка пауза між словами запис не обриває", () => {
    const d = createSilenceDetector(0);
    const frames = [
      ...Array(5).fill(0.004),
      ...Array(5).fill(0.08),
      ...Array(8).fill(0.004),
      ...Array(5).fill(0.08),
    ];
    expect(feed(d, 0, frames).stoppedAt).toBeNull();
  });

  it("шум між словами, тихіший за голос, паузу не подовжує", () => {
    const d = createSilenceDetector(0);
    const quiet = Array(5).fill(0.004);
    const speech = Array(10).fill(0.2);
    // Фон після мови плаває вище за поріг від найтихішого кадру.
    const hum = Array(30).fill(0.03);
    const { stoppedAt } = feed(d, 0, [...quiet, ...speech, ...hum]);
    expect(stoppedAt).toBe(
      (quiet.length + speech.length) * FRAME + SILENCE_STOP_MS,
    );
  });

  it("стук перед фразою не заглушує саму фразу", () => {
    const d = createSilenceDetector(0);
    const quiet = Array(5).fill(0.004);
    const speech = Array(10).fill(0.08);
    const pause = Array(30).fill(0.004);
    const { stoppedAt } = feed(d, 0, [...quiet, 0.3, ...speech, ...pause]);
    expect(stoppedAt).toBe(
      (quiet.length + 1 + speech.length) * FRAME + SILENCE_STOP_MS,
    );
  });

  it("тихіша мова після гучної фрази запис не обриває", () => {
    const d = createSilenceDetector(0);
    const frames = [
      ...Array(5).fill(0.004),
      ...Array(5).fill(0.3),
      ...Array(40).fill(0.08),
    ];
    expect(feed(d, 0, frames).stoppedAt).toBeNull();
  });

  it("у шумній кімнаті поріг піднімається над фоном", () => {
    const d = createSilenceDetector(0);
    feed(d, 0, Array(10).fill(0.02));
    expect(d.threshold()).toBeCloseTo(0.05);
  });

  it("мова з першої ж миті не задирає поріг вище за голос", () => {
    const d = createSilenceDetector(0);
    const speech = Array(10).fill(0.2);
    const pause = Array(30).fill(0);
    const { stoppedAt } = feed(d, 0, [...speech, ...pause]);
    expect(stoppedAt).toBe(speech.length * FRAME + SILENCE_STOP_MS);
  });
});

describe("levelStep", () => {
  it("ділить гучність на сходинки відносно порога", () => {
    expect(levelStep(0.01, 0.012)).toBe(0);
    expect(levelStep(0.02, 0.012)).toBe(1);
    expect(levelStep(0.05, 0.012)).toBe(2);
    expect(levelStep(0.2, 0.012)).toBe(3);
  });
});
