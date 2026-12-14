/** @vitest-environment jsdom */
/**
 * Тумблер «Природний голос» у секції «Сержант»: вмикається лише через
 * попередження, що текст відповіді йде в сторонній сервіс (рішення власника
 * 2026-12-14, спека `hubchat-voice-reply-elevenlabs.md`).
 */
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderSettingsSection } from "../../test/helpers/collapsibleSection";

vi.mock("../insights/useWeeklyDigest", () => ({
  useWeeklyDigest: () => ({ digest: null, weekRange: "1–7 січня" }),
}));
vi.mock("@shared/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  meApi: {
    getPreferences: vi.fn(async () => ({
      sergeantNudges: false,
      pushDailyCap: 2,
    })),
    updatePreferences: vi.fn(),
  },
}));
vi.mock("@shared/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ subscribed: true }),
}));
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ warning: vi.fn() }),
}));
vi.mock("@shared/components/ui/voice/resolveVoiceProvider", () => ({
  isVoiceInputEnabled: () => true,
}));

import { AIDigestSection } from "./AIDigestSection";
import {
  HUB_PREF_CLOUD_VOICE,
  HUB_PREF_CLOUD_VOICE_PROVIDER,
  readHubPref,
} from "./hubPrefs";

const TOGGLE = "Природний голос";
const NOTICE = "Текст відповідей піде в сервіс озвучки";

describe("AIDigestSection: природний голос", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("Notification", {
      permission: "granted",
      requestPermission: vi.fn(),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("вимкнений за замовчуванням", () => {
    renderSettingsSection(<AIDigestSection />);
    expect(
      screen.getByRole("switch", { name: TOGGLE }).getAttribute("aria-checked"),
    ).toBe("false");
    expect(readHubPref(HUB_PREF_CLOUD_VOICE, false)).toBe(false);
  });

  it("тап показує попередження і сам нічого не вмикає", () => {
    renderSettingsSection(<AIDigestSection />);
    fireEvent.click(screen.getByRole("switch", { name: TOGGLE }));

    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(screen.getByText(/зберігатись/)).toBeTruthy();
    expect(readHubPref(HUB_PREF_CLOUD_VOICE, false)).toBe(false);
  });

  it("підтвердження вмикає, скасування лишає вимкненим", () => {
    renderSettingsSection(<AIDigestSection />);
    const toggle = screen.getByRole("switch", { name: TOGGLE });

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));
    expect(readHubPref(HUB_PREF_CLOUD_VOICE, false)).toBe(false);

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Увімкнути" }));
    expect(readHubPref(HUB_PREF_CLOUD_VOICE, false)).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("вимикається без попередження", () => {
    renderSettingsSection(<AIDigestSection />);
    const toggle = screen.getByRole("switch", { name: TOGGLE });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Увімкнути" }));

    fireEvent.click(toggle);

    expect(readHubPref(HUB_PREF_CLOUD_VOICE, false)).toBe(false);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("перемикач провайдера видно лише з увімкненим природним голосом, вибір зберігається", () => {
    renderSettingsSection(<AIDigestSection />);
    expect(screen.queryByRole("button", { name: "Soniox" })).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: TOGGLE }));
    fireEvent.click(screen.getByRole("button", { name: "Увімкнути" }));
    fireEvent.click(screen.getByRole("button", { name: "Soniox" }));

    expect(readHubPref(HUB_PREF_CLOUD_VOICE_PROVIDER, "")).toBe("soniox");
    fireEvent.click(screen.getByRole("button", { name: "Типовий" }));
    expect(readHubPref(HUB_PREF_CLOUD_VOICE_PROVIDER, "")).toBe("");
  });
});
