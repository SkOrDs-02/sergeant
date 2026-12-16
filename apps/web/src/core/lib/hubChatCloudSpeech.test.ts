// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { synthesizeMock, speakMock, stopSpeakingMock, unlockTTSMock, prefs } =
  vi.hoisted(() => ({
    synthesizeMock: vi.fn(),
    speakMock: vi.fn(),
    stopSpeakingMock: vi.fn(),
    unlockTTSMock: vi.fn(),
    prefs: { cloudVoice: false, cloudVoiceProvider: "" },
  }));

vi.mock("@shared/api", () => ({
  speechApi: { synthesize: synthesizeMock },
}));
vi.mock("./hubChatSpeech", () => ({
  cleanTextForSpeech: (t: string) => t.replace(/\*/g, "").trim(),
  speak: speakMock,
  stopSpeaking: stopSpeakingMock,
  unlockTTS: unlockTTSMock,
}));
vi.mock("../settings/hubPrefs", () => ({
  HUB_PREF_CLOUD_VOICE: "cloudVoice",
  HUB_PREF_CLOUD_VOICE_PROVIDER: "cloudVoiceProvider",
  readHubPref: (key: string) =>
    key === "cloudVoice" ? prefs.cloudVoice : prefs.cloudVoiceProvider,
}));

import {
  __resetReplySpeechForTests,
  isReplySpeaking,
  setReplySpeechFailureListener,
  setReplySpeechTimingListener,
  speakReply,
  stopReplySpeech,
  unlockCloudAudio,
  unlockReplySpeech,
} from "./hubChatCloudSpeech";

/** Керований замінник `HTMLAudioElement`: jsdom нічого не грає. */
class FakeAudio {
  static last: FakeAudio | null = null;
  static playImpl: (a: FakeAudio) => Promise<void> = async () => {};
  src = "";
  paused = true;
  ended = false;
  onplaying: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(() => {
    this.paused = false;
    return FakeAudio.playImpl(this);
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
  constructor() {
    FakeAudio.last = this;
  }
}

const okBlob = { outcome: "ok", audio: new Blob([new Uint8Array([1, 2])]) };
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  __resetReplySpeechForTests();
  FakeAudio.last = null;
  FakeAudio.playImpl = async () => {};
  vi.stubGlobal("Audio", FakeAudio);
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  synthesizeMock.mockReset();
  speakMock.mockReset();
  stopSpeakingMock.mockReset();
  unlockTTSMock.mockReset();
  prefs.cloudVoice = true;
  prefs.cloudVoiceProvider = "";
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("speakReply", () => {
  it("без увімкненого природного голосу до сервера не ходить і кличе speak()", () => {
    prefs.cloudVoice = false;
    const handlers = { onStart: vi.fn() };

    speakReply("Привіт", handlers);

    expect(synthesizeMock).not.toHaveBeenCalled();
    expect(speakMock).toHaveBeenCalledWith("Привіт", handlers);
  });

  it("грає аудіо з сервера: onStart з події playing, onEnd після кінця", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    const onStart = vi.fn();
    const onEnd = vi.fn();

    speakReply("**Привіт**", { onStart, onEnd });
    await flush();

    expect(synthesizeMock).toHaveBeenCalledWith(
      { text: "Привіт" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    const audio = FakeAudio.last!;
    expect(audio.src).toBe("blob:test");
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();

    audio.onplaying?.();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(isReplySpeaking()).toBe(true);

    audio.ended = true;
    audio.onended?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
    expect(speakMock).not.toHaveBeenCalled();
  });

  it.each([
    ["unavailable", { outcome: "unavailable", status: 503 }],
    ["cap_hit", { outcome: "cap_hit", status: 402 }],
  ])("відмова сервера (%s) веде в голос пристрою", async (_n, result) => {
    synthesizeMock.mockResolvedValue(result);
    const handlers = { onStart: vi.fn(), onEnd: vi.fn(), onCapHit: vi.fn() };

    speakReply("Привіт", handlers);
    await flush();

    expect(speakMock).toHaveBeenCalledWith("Привіт", handlers);
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });

  it("про вичерпану стелю каже один раз на день", async () => {
    synthesizeMock.mockResolvedValue({ outcome: "cap_hit", status: 402 });
    const onCapHit = vi.fn();

    speakReply("Раз", { onCapHit });
    await flush();
    speakReply("Два", { onCapHit });
    await flush();

    expect(onCapHit).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledTimes(2);
  });

  it("мережева помилка веде в голос пристрою", async () => {
    synthesizeMock.mockRejectedValue(new Error("offline"));
    speakReply("Привіт");
    await flush();
    expect(speakMock).toHaveBeenCalledTimes(1);
  });

  it("відмова play() (iPhone без жесту) веде в голос пристрою", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    FakeAudio.playImpl = async () => {
      throw new DOMException("NotAllowedError");
    };
    speakReply("Привіт");
    await flush();
    expect(speakMock).toHaveBeenCalledTimes(1);
  });

  it("сторож: аудіо не заграло за 3 с, звучить голос пристрою", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    speakReply("Привіт");
    await flush();
    expect(speakMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3000);

    expect(speakMock).toHaveBeenCalledTimes(1);
    expect(FakeAudio.last!.pause).toHaveBeenCalled();
  });

  it("зупинка під час відтворення знімає стан і не вмикає запасний голос", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    const onEnd = vi.fn();
    speakReply("Привіт", { onEnd });
    await flush();
    FakeAudio.last!.onplaying?.();

    stopReplySpeech();

    expect(FakeAudio.last!.pause).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(isReplySpeaking()).toBe(false);
    expect(speakMock).not.toHaveBeenCalled();
    expect(stopSpeakingMock).toHaveBeenCalled();
  });

  it("зупинка до відповіді сервера скасовує запит, аудіо не грає", async () => {
    let signal: AbortSignal | undefined;
    let resolve: (v: unknown) => void = () => {};
    synthesizeMock.mockImplementation((_b, opts: { signal: AbortSignal }) => {
      signal = opts.signal;
      return new Promise((r) => {
        resolve = r;
      });
    });
    speakReply("Привіт");

    stopReplySpeech();
    resolve(okBlob);
    await flush();

    expect(signal?.aborted).toBe(true);
    expect(FakeAudio.last!.play).not.toHaveBeenCalled();
    expect(speakMock).not.toHaveBeenCalled();
  });
});

describe("довга відповідь частинами", () => {
  const first = "Перше речення достатньо довге, щоб закрити першу частину.";
  const second =
    "Друге речення теж не коротке і йде окремим запитом до сервера.";
  const long = `${first} ${second}`;

  it("числа йдуть на сервер словами", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    speakReply("Вага 72,4 кг");
    await flush();
    expect(synthesizeMock.mock.calls[0]![0]).toEqual({
      text: "Вага 72 цілих 4 десятих кілограма",
    });
  });

  it("другу частину просить наперед і грає після першої, onStart і onEnd по разу", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    const onStart = vi.fn();
    const onEnd = vi.fn();

    speakReply(long, { onStart, onEnd });
    await flush();

    expect(synthesizeMock.mock.calls.map((call) => call[0])).toEqual([
      { text: first },
      { text: second },
    ]);
    const audio = FakeAudio.last!;
    expect(audio.play).toHaveBeenCalledTimes(1);
    audio.onplaying?.();

    audio.onended?.();
    await flush();
    expect(onEnd).not.toHaveBeenCalled();
    expect(isReplySpeaking()).toBe(true);
    expect(audio.play).toHaveBeenCalledTimes(2);
    audio.onplaying?.();
    audio.ended = true;
    audio.onended?.();

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(isReplySpeaking()).toBe(false);
    expect(speakMock).not.toHaveBeenCalled();
  });

  it("відмова на другій частині: решту договорює голос пристрою", async () => {
    synthesizeMock
      .mockResolvedValueOnce(okBlob)
      .mockResolvedValueOnce({ outcome: "unavailable", status: 502 });
    const onStart = vi.fn();
    const onEnd = vi.fn();

    speakReply(long, { onStart, onEnd });
    await flush();
    FakeAudio.last!.onplaying?.();
    FakeAudio.last!.onended?.();
    await flush();

    expect(speakMock).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledWith(second, { onEnd });
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("зупинка скасовує і запити наступних частин", async () => {
    const signals: AbortSignal[] = [];
    synthesizeMock.mockImplementation((_b, opts: { signal: AbortSignal }) => {
      signals.push(opts.signal);
      return Promise.resolve(okBlob);
    });
    speakReply(long);
    await flush();
    FakeAudio.last!.onplaying?.();

    stopReplySpeech();

    expect(signals.length).toBe(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});

describe("тимчасовий вибір провайдера", () => {
  it("без вибору провайдера в запиті немає і замір не повідомляється", async () => {
    synthesizeMock.mockResolvedValue(okBlob);
    const onTiming = vi.fn();
    setReplySpeechTimingListener(onTiming);

    speakReply("Привіт");
    await flush();
    FakeAudio.last!.onplaying?.();

    expect(synthesizeMock.mock.calls[0]![0]).toEqual({ text: "Привіт" });
    expect(onTiming).not.toHaveBeenCalled();
  });

  it("вибраний провайдер іде в запит, а на старті звуку приходить замір", async () => {
    prefs.cloudVoiceProvider = "soniox";
    synthesizeMock.mockResolvedValue(okBlob);
    const onTiming = vi.fn();
    setReplySpeechTimingListener(onTiming);

    speakReply("Привіт");
    await flush();
    vi.advanceTimersByTime(1200);
    FakeAudio.last!.onplaying?.();

    expect(synthesizeMock.mock.calls[0]![0]).toEqual({
      text: "Привіт",
      provider: "soniox",
    });
    expect(onTiming).toHaveBeenCalledWith({
      provider: "soniox",
      msToSound: expect.any(Number),
    });
  });

  it("відмова вибраного провайдера повідомляє причину і вмикає голос пристрою", async () => {
    prefs.cloudVoiceProvider = "gemini";
    synthesizeMock.mockResolvedValue({
      outcome: "unavailable",
      status: 502,
      reason: "SPEECH_UPSTREAM_FAILED, 404",
    });
    const onFailure = vi.fn();
    setReplySpeechFailureListener(onFailure);

    speakReply("Привіт");
    await flush();

    expect(onFailure).toHaveBeenCalledWith({
      provider: "gemini",
      reason: "SPEECH_UPSTREAM_FAILED, 404",
    });
    expect(speakMock).toHaveBeenCalledTimes(1);
  });

  it("сміття в налаштуванні читається як типовий провайдер", async () => {
    prefs.cloudVoiceProvider = "хтось";
    synthesizeMock.mockResolvedValue(okBlob);
    speakReply("Привіт");
    await flush();
    expect(synthesizeMock.mock.calls[0]![0]).toEqual({ text: "Привіт" });
  });
});

describe("розблокування в жесті", () => {
  it("unlockCloudAudio грає тишу лише з увімкненим природним голосом", () => {
    prefs.cloudVoice = false;
    unlockCloudAudio();
    expect(FakeAudio.last).toBeNull();

    prefs.cloudVoice = true;
    unlockCloudAudio();
    expect(FakeAudio.last!.src).toBe("blob:test");
    expect(FakeAudio.last!.play).toHaveBeenCalledTimes(1);
  });

  it("unlockReplySpeech розблоковує і голос пристрою", () => {
    unlockReplySpeech();
    expect(unlockTTSMock).toHaveBeenCalledTimes(1);
    expect(FakeAudio.last!.play).toHaveBeenCalledTimes(1);
  });
});
