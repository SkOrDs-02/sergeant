import { isStreakAtRiskAlertEnabled } from "@sergeant/routine-domain";
import { isValidDayKey } from "@sergeant/nutrition-domain";
import { deviceDayKey } from "@sergeant/shared";
import { LOCAL_ANON_USER_ID } from "../../auth/localIdentity";
import {
  ACTIVITY_LEVELS,
  HEIGHT_CM_RANGE,
  SEX_VALUES,
  computeAgeYears,
  missingBiometricsFieldsForTdee,
  readBiometrics,
  readBiometricsOwnerId,
  writeBiometricsPatch,
  type Biometrics,
} from "../../profile/biometrics";
import { pushBiometricsToServer } from "../../profile/profileWriteThrough";
import { loadRoutineState } from "../../../modules/routine/lib/routineStorage";
import {
  loadLatestNutritionPrefs,
  patchNutritionPrefs,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import { persistRoutineState } from "./routinePersistence";
import type {
  ChatActionResult,
  NotificationSettingsAction,
  SetProfileAction,
} from "./types";

/**
 * Біометрія профілю (`set_profile` + блок у `my_profile`) і тумблери
 * нагадувань (`notification_settings`) для чату. Біометрія живе в
 * `hub_biometrics_v1` (`core/profile/biometrics.ts`); вагу пише `log_weight`
 * через `recordBodyWeight`, тож тут її лише читаємо.
 */

const SEX_UK: Record<string, string> = { male: "чоловіча", female: "жіноча" };
const ACTIVITY_UK: Record<string, string> = {
  sedentary: "малорухливий",
  light: "легка",
  moderate: "помірна",
  active: "висока",
  very_active: "дуже висока",
};
const MISSING_UK: Record<string, string> = {
  heightCm: "зріст",
  birthDate: "дата народження",
  sex: "стать",
  activityLevel: "рівень активності",
  weightKg: "вага",
};

/** Мітка категорії здоровʼя в `my_profile`: за нею `healthGate` ріже рядки без згоди. */
export const BIOMETRICS_PROFILE_TAG = "Здоровʼя";

export interface BiometricsProfile {
  /** Рядки `  - [Здоровʼя] …`; порожньо, якщо нічого не задано. */
  lines: string[];
  /** Чи задано бодай одне поле. */
  anySet: boolean;
  /** Звичайне речення про те, чого бракує (без мітки категорії). */
  note: string;
}

/**
 * Біометрія для `my_profile` у форматі запису памʼяті (`  - [Здоровʼя] …`),
 * щоб серверний `healthGate` вирізав ці рядки без згоди на дані про здоровʼя
 * так само, як факти памʼяті. Нічого не задано: рядків немає, є лише речення
 * `note`, яке каже це прямо й нічого не вигадує.
 */
export function biometricsProfile(): BiometricsProfile {
  const b = readBiometrics();
  const tag = `  - [${BIOMETRICS_PROFILE_TAG}]`;
  const lines: string[] = [];
  if (b.heightCm != null) lines.push(`${tag} Зріст: ${b.heightCm} см`);
  const age = computeAgeYears(b.birthDate);
  if (b.birthDate && age != null) {
    // Лише вік: повна дата народження моделі для порад не потрібна
    // (рішення власника 2026-12-15, аудит M7).
    lines.push(`${tag} Вік: ${age} р.`);
  }
  if (b.sex) lines.push(`${tag} Стать: ${SEX_UK[b.sex] ?? b.sex}`);
  if (b.activityLevel) {
    lines.push(
      `${tag} Активність: ${ACTIVITY_UK[b.activityLevel] ?? b.activityLevel}`,
    );
  }
  if (b.weightKg != null) lines.push(`${tag} Вага: ${b.weightKg} кг`);
  const anySet = lines.length > 0;
  const missing = missingBiometricsFieldsForTdee(b).map(
    (f) => MISSING_UK[f] ?? f,
  );
  const note =
    missing.length > 0
      ? `Біометрія профілю: не задано ${missing.join(", ")}. Спитай людину й запиши через set_profile (вагу через log_weight), не вигадуй.`
      : "";
  return { lines, anySet, note };
}

type BioPatch = Partial<
  Pick<Biometrics, "heightCm" | "birthDate" | "sex" | "activityLevel">
>;

export function setProfile(input: SetProfileAction["input"]): ChatActionResult {
  const patch: BioPatch = {};
  const changes: string[] = [];
  const h = input?.height_cm;
  if (h != null && h !== "") {
    const n = Number(h);
    if (
      !Number.isFinite(n) ||
      n < HEIGHT_CM_RANGE.min ||
      n > HEIGHT_CM_RANGE.max
    ) {
      return `Зріст має бути від ${HEIGHT_CM_RANGE.min} до ${HEIGHT_CM_RANGE.max} см. Нічого не змінено.`;
    }
    patch.heightCm = Math.round(n);
    changes.push(`зріст ${patch.heightCm} см`);
  }
  const bd = String(input?.birth_date ?? "").trim();
  if (bd) {
    const age = isValidDayKey(bd) ? computeAgeYears(bd) : null;
    if (age == null || bd > deviceDayKey() || age > 120) {
      return "Дата народження має бути в минулому у форматі YYYY-MM-DD. Нічого не змінено.";
    }
    patch.birthDate = bd;
    changes.push(`народження ${bd} (${age} р.)`);
  }
  const sex = String(input?.sex ?? "").trim();
  if (sex) {
    if (!(SEX_VALUES as readonly string[]).includes(sex)) {
      return "Стать має бути male або female. Нічого не змінено.";
    }
    patch.sex = sex as Biometrics["sex"];
    changes.push(`стать ${SEX_UK[sex]}`);
  }
  const act = String(input?.activity_level ?? "").trim();
  if (act) {
    if (!(ACTIVITY_LEVELS as readonly string[]).includes(act)) {
      return `Рівень активності має бути: ${ACTIVITY_LEVELS.join(", ")}. Нічого не змінено.`;
    }
    patch.activityLevel = act as Biometrics["activityLevel"];
    changes.push(`активність ${ACTIVITY_UK[act]}`);
  }
  if (changes.length === 0) {
    return "Немає що записати: передай зріст, дату народження, стать чи рівень активності.";
  }
  const before = readBiometrics();
  const merged = writeBiometricsPatch(patch);
  const owner = readBiometricsOwnerId();
  if (owner && owner !== LOCAL_ANON_USER_ID)
    void pushBiometricsToServer(merged);
  const prev: BioPatch = {};
  for (const key of Object.keys(patch) as Array<keyof BioPatch>) {
    Object.assign(prev, { [key]: before[key] });
  }
  return {
    result: `Профіль оновлено: ${changes.join(", ")}`,
    // Повертаємо лише поля, які записали, і лише якщо їх досі не змінили.
    undo: () => {
      const cur = readBiometrics();
      const back: BioPatch = {};
      for (const key of Object.keys(patch) as Array<keyof BioPatch>) {
        if (cur[key] === patch[key]) Object.assign(back, { [key]: prev[key] });
      }
      if (Object.keys(back).length === 0) return;
      const next = writeBiometricsPatch(back);
      const o = readBiometricsOwnerId();
      if (o && o !== LOCAL_ANON_USER_ID) void pushBiometricsToServer(next);
    },
  };
}

type NotificationKey =
  "routine_reminders" | "streak_alert" | "nutrition_reminder";
const NOTIFICATION_LABEL: Record<NotificationKey, string> = {
  routine_reminders: "нагадування про звички",
  streak_alert: "попередження про серію під загрозою",
  nutrition_reminder: "нагадування про їжу",
};

function readSetting(key: NotificationKey): boolean {
  if (key === "nutrition_reminder") {
    return loadLatestNutritionPrefs().reminderEnabled === true;
  }
  const prefs = loadRoutineState().prefs;
  return key === "routine_reminders"
    ? prefs.routineRemindersEnabled === true
    : isStreakAtRiskAlertEnabled(prefs);
}

/** `false` — запис не пройшов (Їжа ще вантажиться). */
function writeSetting(key: NotificationKey, value: boolean): boolean {
  if (key === "nutrition_reminder") {
    return patchNutritionPrefs({ reminderEnabled: value });
  }
  const state = loadRoutineState();
  const field =
    key === "routine_reminders"
      ? "routineRemindersEnabled"
      : "routineStreakAtRiskEnabled";
  void persistRoutineState({
    ...state,
    prefs: { ...state.prefs, [field]: value },
  });
  return true;
}

function permission(): NotificationPermission | "unsupported" {
  return typeof Notification !== "undefined"
    ? Notification.permission
    : "unsupported";
}

const state = (on: boolean): string => (on ? "увімкнено" : "вимкнено");

export function notificationSettings(
  input: NotificationSettingsAction["input"],
): ChatActionResult {
  const keys = Object.keys(NOTIFICATION_LABEL) as NotificationKey[];
  const raw = String(input?.setting ?? "").trim();
  const key = keys.find((k) => k === raw);
  if (raw && !key)
    return `Невідомий тумблер "${raw}". Доступні: ${keys.join(", ")}.`;
  const enabled = input?.enabled;
  if (enabled == null) {
    const list = (key ? [key] : keys)
      .map((k) => `${NOTIFICATION_LABEL[k]}: ${state(readSetting(k))}`)
      .join("; ");
    return `Нагадування: ${list}. Дозвіл браузера на сповіщення: ${permission()}. Тумблери Фізрука, тихі години й ліміт пушів змінюються лише в Налаштуваннях.`;
  }
  if (!key) return "Скажи, який тумблер перемкнути: " + keys.join(", ") + ".";
  const want = enabled === true;
  const was = readSetting(key);
  if (was === want) return `${NOTIFICATION_LABEL[key]} уже ${state(want)}.`;
  if (want && permission() !== "granted") {
    return `Не вмикаю: браузер не дозволив сповіщення (стан: ${permission()}). Скажи людині відкрити Налаштування, розділ Сповіщення, і дозволити їх там.`;
  }
  if (!writeSetting(key, want)) return NUTRITION_STILL_LOADING;
  return {
    result: `${NOTIFICATION_LABEL[key]}: ${state(want)}`,
    undo: () => {
      writeSetting(key, was);
    },
  };
}
