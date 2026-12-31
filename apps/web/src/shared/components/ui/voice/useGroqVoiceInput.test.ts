// @vitest-environment jsdom
/**
 * Tests for `useGroqVoiceInput` — Groq Whisper server-side STT.
 *
 * Stubs `MediaRecorder`, `navigator.mediaDevices.getUserMedia`, and the
 * `transcribeApi` so the record → upload → outcome-mapping pipeline can be
 * exercised without real audio hardware or network. Recording duration is
 * controlled via a `Date.now` spy (real timers — fake timers + `waitFor`
 * deadlock against each other).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const send = vi.fn();
vi.mock("@shared/api", () => ({
  transcribeApi: { send: (...args: unknown[]) => send(...args) },
}));

// A3, поставка 2: ця сюїта про конвеєр запис → вивантаження → розбір
// відповіді, і живе без `AuthProvider`. Справжній pre-gate чесно
// відповів би «немає акаунта» і запис не почався б узагалі. Сам гейт
// покрито окремо — `useGroqVoiceInput.accessGate.test.ts`.
vi.mock("../../../../core/access/useCanUse", async () => {
  const actual = await vi.importActual<
    typeof import("../../../../core/access/useCanUse")
  >("../../../../core/access/useCanUse");
  return { ...actual, useCanUse: () => () => null };
});

import { HEALTH_CONSENT_REQUIRED_MESSAGE } from "@sergeant/shared";
import { useGroqVoiceInput } from "./useGroqVoiceInput";

let clock = 1_000_000;

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  private listeners: Record<string, Array<(e: unknown) => void>> = {};
  constructor(_stream: unknown, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? "audio/webm";
    FakeMediaRecorder.instances.push(this);
  }
  addEventListener(type: string, cb: (e: unknown) => void) {
    (this.listeners[type] ??= []).push(cb);
  }
  private fire(type: string, e?: unknown) {
    for (const cb of this.listeners[type] ?? []) cb(e);
  }
  start() {
    this.state = "recording";
    this.fire("start");
  }
  /** Stop, optionally advancing the clock first so duration > min. */
  stop() {
    this.state = "inactive";
    this.fire("dataavailable", { data: { size: 10 } });
    this.fire("stop");
  }
  emitError() {
    this.fire("error");
  }
}

function installAudioStack(): void {
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder as unknown);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }],
      }),
    },
  });
  vi.stubGlobal("FormData", class {} as unknown);
}

/** Record long enough to clear the GROQ_MIN_DURATION_MS floor, then stop. */
async function recordAndStop(
  result: { current: ReturnType<typeof useGroqVoiceInput> },
  durationMs = 1000,
): Promise<void> {
  await act(async () => {
    result.current.start();
  });
  clock += durationMs; // advance the Date.now spy → recording duration
  await act(async () => {
    result.current.stop();
  });
}

describe("useGroqVoiceInput", () => {
  beforeEach(() => {
    FakeMediaRecorder.instances = [];
    FakeMediaRecorder.isTypeSupported = vi.fn(() => true);
    send.mockReset();
    clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    installAudioStack();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports supported when the audio stack is present", async () => {
    const { result } = renderHook(() => useGroqVoiceInput());
    await waitFor(() => expect(result.current.supported).toBe(true));
  });

  it("reports unsupported without MediaRecorder", async () => {
    vi.stubGlobal("MediaRecorder", undefined);
    const { result } = renderHook(() => useGroqVoiceInput());
    await waitFor(() => expect(result.current.supported).toBe(false));
  });

  it("сам завершує запис після паузи, що йде за мовою", async () => {
    // Сценарій гучності по кадрах: тиша, мова, тиша. Кожен кадр зсуває
    // годинник на 100 мс, як і справжній вимірювач.
    const frames = [
      ...Array(4).fill(0.004),
      ...Array(5).fill(0.1),
      ...Array(40).fill(0.004),
    ];
    class FakeAudioContext {
      state = "running";
      resume = () => Promise.resolve();
      close = () => Promise.resolve();
      createMediaStreamSource = () => ({ connect() {}, disconnect() {} });
      createAnalyser = () => ({
        fftSize: 0,
        getFloatTimeDomainData: (buf: Float32Array) => {
          clock += 100;
          buf.fill(frames.shift() ?? 0.004);
        },
      });
    }
    vi.stubGlobal("AudioContext", FakeAudioContext as unknown);
    send.mockResolvedValue({ outcome: "ok", data: { text: "кава 60" } });
    const onResult = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onResult }));
    await act(async () => {
      result.current.start();
    });
    await waitFor(() => expect(result.current.autoStop).toBe(true));
    // `stop()` ніхто не кликає: запис має завершитись сам.
    await waitFor(() => expect(onResult).toHaveBeenCalledWith("кава 60"), {
      timeout: 5000,
    });
    expect(result.current.listening).toBe(false);
  });

  it("другий тап зупиняє запис, навіть якщо рекордер не прислав start і stop", async () => {
    // Так поводився живий iPhone у чаті: подій немає, кнопка не реагує.
    class SilentRecorder extends FakeMediaRecorder {
      override start() {
        this.state = "recording";
      }
      override stop() {
        this.state = "inactive";
      }
    }
    vi.stubGlobal("MediaRecorder", SilentRecorder as unknown);
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.listening).toBe(true));
    clock += 3000;
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.listening).toBe(false), {
      timeout: 4000,
    });
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("нічого не записав"),
    );
    expect(SilentRecorder.instances).toHaveLength(1);
  });

  it("тап під час вмикання мікрофона скасовує запис", async () => {
    let grant: (stream: unknown) => void = () => undefined;
    const trackStop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () =>
          new Promise((resolve) => {
            grant = resolve;
          }),
      },
    });
    const { result } = renderHook(() => useGroqVoiceInput());
    await act(async () => {
      result.current.toggle();
    });
    expect(result.current.starting).toBe(true);
    await act(async () => {
      result.current.toggle();
    });
    await act(async () => {
      grant({ getTracks: () => [{ stop: trackStop }] });
    });
    await waitFor(() => expect(result.current.starting).toBe(false));
    expect(trackStop).toHaveBeenCalled();
    expect(FakeMediaRecorder.instances).toHaveLength(0);
  });

  it("records, uploads, and surfaces a successful transcript", async () => {
    send.mockResolvedValue({ outcome: "ok", data: { text: "  привіт  " } });
    const onResult = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onResult }));
    await recordAndStop(result);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith("привіт"));
  });

  it("зупиняє мікрофон, але не надсилає незавершений запис після закриття", async () => {
    const stopTrack = vi.fn();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue({
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream);
    send.mockResolvedValue({ outcome: "ok", data: { text: "привіт" } });
    const onResult = vi.fn();
    const { result, unmount } = renderHook(() =>
      useGroqVoiceInput({ onResult }),
    );
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.listening).toBe(true);
    clock += 1000;

    unmount();

    expect(stopTrack).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
  });

  it("скасовує транскрипцію при закритті та ігнорує її пізню відповідь", async () => {
    let finish!: (value: { outcome: "ok"; data: { text: string } }) => void;
    send.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onResult = vi.fn();
    const { result, unmount } = renderHook(() =>
      useGroqVoiceInput({ onResult }),
    );
    await recordAndStop(result);
    const signal = send.mock.calls[0]?.[2]?.signal as AbortSignal | undefined;
    expect(signal?.aborted).toBe(false);

    unmount();
    await act(async () => {
      finish({ outcome: "ok", data: { text: "пізній результат" } });
    });

    expect(signal?.aborted).toBe(true);
    expect(onResult).not.toHaveBeenCalled();
  });

  it("не показує помилку дозволу, якщо запуск запису вже скасовано", async () => {
    let deny!: (error: DOMException) => void;
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        deny = reject;
      }),
    );
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    await act(async () => {
      void result.current.start();
    });
    expect(result.current.starting).toBe(true);

    await act(async () => {
      result.current.stop();
      deny(new DOMException("Denied", "NotAllowedError"));
    });

    expect(result.current.starting).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("warns on an empty successful transcript", async () => {
    send.mockResolvedValue({ outcome: "ok", data: { text: "   " } });
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    await recordAndStop(result);
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(
        expect.stringContaining("розпізнати"),
      ),
    );
  });

  // Раніше хук робив ОБИДВА: кликав хендлер І сам писав «перемикаюсь на
  // браузерне розпізнавання». Формулювати за викликача він не може — на
  // iOS standalone-PWA перемикатись нема на що, і та фраза була неправдою
  // (розбір — у `VoiceMicButton.providerFallback.test.tsx`). Тепер текст
  // належить тому, хто знає про наявність фолбека.
  it("provider_unavailable віддає рішення викликачу, не озвучуючи його сам", async () => {
    send.mockResolvedValue({ outcome: "provider_unavailable" });
    const onProviderUnavailable = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useGroqVoiceInput({ onProviderUnavailable, onError }),
    );
    await recordAndStop(result);
    await waitFor(() => expect(onProviderUnavailable).toHaveBeenCalled());
    expect(onError).not.toHaveBeenCalled();
  });

  // Але мовчки ковтнути 503 теж не можна: хто хендлера не дав, мусить
  // отримати причину — інакше тап по мікрофону нічим не закінчується.
  it("без хендлера сам пояснює 503 — і нічого не обіцяє", async () => {
    send.mockResolvedValue({ outcome: "provider_unavailable" });
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    await recordAndStop(result);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(String(onError.mock.calls[0]?.[0] ?? "")).not.toMatch(/перемикаю/i);
  });

  it("maps rate_limited / payload_too_large / unauthorized outcomes to errors", async () => {
    const onError = vi.fn();
    for (const outcome of [
      "rate_limited",
      "payload_too_large",
      "unauthorized",
      "unsupported_media_type",
    ] as const) {
      send.mockResolvedValueOnce({ outcome });
      const { result, unmount } = renderHook(() =>
        useGroqVoiceInput({ onError }),
      );
      await recordAndStop(result);
      await waitFor(() => expect(onError).toHaveBeenCalled());
      onError.mockClear();
      unmount();
    }
  });

  it("передає module у query транскрипції", async () => {
    send.mockResolvedValue({ outcome: "ok", data: { text: "гречка" } });
    const { result } = renderHook(() =>
      useGroqVoiceInput({ module: "nutrition", onResult: vi.fn() }),
    );
    await recordAndStop(result);
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0]?.[1]).toMatchObject({ module: "nutrition" });
  });

  it("без module тег у query не йде (старий контракт)", async () => {
    send.mockResolvedValue({ outcome: "ok", data: { text: "x" } });
    const { result } = renderHook(() =>
      useGroqVoiceInput({ onResult: vi.fn() }),
    );
    await recordAndStop(result);
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0]?.[1]).not.toHaveProperty("module");
  });

  it("health_consent_required показує текст-дію про згоду", async () => {
    send.mockResolvedValue({
      outcome: "health_consent_required",
      status: 403,
      message: HEALTH_CONSENT_REQUIRED_MESSAGE,
    });
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useGroqVoiceInput({ module: "fizruk", onError }),
    );
    await recordAndStop(result);
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(HEALTH_CONSENT_REQUIRED_MESSAGE),
    );
  });

  it("rejects a too-short recording before uploading", async () => {
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    // duration 0 (< GROQ_MIN_DURATION_MS) → no upload
    await recordAndStop(result, 0);
    expect(send).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("короткий"));
  });

  it("surfaces a getUserMedia permission denial", async () => {
    (
      navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(
      Object.assign(new Error("no"), { name: "NotAllowedError" }),
    );
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    await act(async () => {
      await result.current.start();
    });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("дозволу"));
    expect(result.current.listening).toBe(false);
  });

  it("emits an error when the recorder errors mid-record", async () => {
    const onError = vi.fn();
    const { result } = renderHook(() => useGroqVoiceInput({ onError }));
    await act(async () => {
      result.current.start();
    });
    await act(async () => {
      FakeMediaRecorder.instances.at(-1)!.emitError();
    });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("запис"));
  });

  it("toggle starts then stops", async () => {
    send.mockResolvedValue({ outcome: "ok", data: { text: "x" } });
    const { result } = renderHook(() => useGroqVoiceInput());
    await act(async () => {
      result.current.toggle();
    });
    expect(result.current.listening).toBe(true);
    clock += 1000;
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.listening).toBe(false));
  });
});
