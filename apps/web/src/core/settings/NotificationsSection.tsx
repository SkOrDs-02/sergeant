import { useAuthOptional } from "../auth/AuthContext";
import { useState } from "react";
import { isStreakAtRiskAlertEnabled } from "@sergeant/routine-domain";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { IosInstallPushHint } from "@shared/components/ui/IosInstallPushHint";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { TimeField } from "@shared/components/ui/TimeField";
import { useToast } from "@shared/hooks/useToast";
import { requestNotificationPermission } from "@shared/hooks/useModuleReminder";
import { usePushNotifications } from "@shared/hooks/usePushNotifications";
import { settingsSectionTitle } from "../hub/settingsSectionsCatalog";
import { useRoutineState } from "../../modules/routine/hooks/useRoutineState";
import { useRoutineRemindersToggle } from "../../modules/routine/hooks/useRoutineRemindersToggle";
import { useMonthlyPlan } from "../../modules/fizruk/hooks/useMonthlyPlan";
import { patchNutritionPrefs } from "../../modules/nutrition/lib/nutritionStorage";
import { useNutritionPrefsSnapshot } from "../../modules/nutrition/hooks/useNutritionPrefsHydration";
import { messages } from "@shared/i18n/uk";
import { webKVStore } from "@shared/lib/storage/storage";
import { useStorageReady } from "../db/storageReady";
import {
  getActiveModules,
  isActiveModule,
  PUSH_DAILY_CAP_DEFAULT,
  PUSH_DAILY_CAP_MAX,
  QUIET_HOURS_DEFAULT_END_MIN,
  QUIET_HOURS_DEFAULT_START_MIN,
} from "@sergeant/shared";
import { PushNotificationToggle } from "../components/PushNotificationToggle";
import {
  SettingsGroup,
  SettingsSubGroup,
  ToggleRow,
} from "./SettingsPrimitives";
import { useServerPreference } from "./useServerPreference";
import { QuietHoursSettings } from "./QuietHoursSettings";
import { MonoPushSetting } from "./MonoPushSetting";
import { ChatRemindersSetting } from "./ChatRemindersSetting";

const sergeantCopy = messages.sergeant;

const CAP_OPTIONS = Array.from({ length: PUSH_DAILY_CAP_MAX + 1 }, (_, n) => ({
  value: String(n),
  label: String(n),
}));

type PermStatus = NotificationPermission | "unsupported";

const readPermission = (): PermStatus =>
  typeof Notification !== "undefined" ? Notification.permission : "unsupported";

/** Тумблер, під яким показано підказку встановлення (iOS-вкладка, О-1). */
type InstallHintSource = "routine" | "fizruk" | "nutrition";

export function NotificationsSection() {
  const auth = useAuthOptional();
  const [permStatus, setPermStatus] = useState<PermStatus>(readPermission);
  const { warning: toastWarning } = useToast();
  // iPhone/iPad у вкладці Safari: push неможливий, тож замість тосту
  // «дозволь у налаштуваннях браузера» показуємо, як встановити застосунок.
  const [installHint, setInstallHint] = useState<InstallHintSource | null>(
    null,
  );

  // Три перемикачі нижче обіцяли «навіть коли застосунок закрито» —
  // і це була неправда: нагадування вів локальний таймер, який помирав
  // разом із вкладкою. Тепер їх шле сервер, але лише тим, у кого є жива
  // push-підписка. Тож обіцянку віддаємо умовно, за фактичним станом:
  // мовчазний перемикач, що нічого не робить, — гірший за чесний рядок.
  const { subscribed: pushSubscribed, supported } = usePushNotifications();
  // Пояснення про вхід і push один раз на початку секції, не під кожним
  // тумблером. Локальні нагадування модулів (`useModuleReminder`) у
  // відкритій вкладці працюють без акаунта, тож вхід потрібен лише для
  // доставки при закритому застосунку.
  const backgroundNote = pushSubscribed
    ? "Поки застосунок відкритий, нагадування приходять і без акаунта. Коли він закритий, їх надсилає сервер, якщо ти в акаунті."
    : "Поки застосунок відкритий, нагадування приходять і без акаунта. Щоб вони приходили й коли він закритий, потрібні вхід в акаунт і push.";

  const { routine, updatePref: updateRoutinePref } = useRoutineState();

  // «Повідомлення від Сержанта» переїхали в секцію «Сержант»
  // (`AIDigestSection.tsx`) рішенням власника 2026-11-18 (PR-S8): тут
  // лишаються канал доставки (дозвіл, push, стеля) і нагадування модулів.

  // Стеля спільна для всіх модулів і Сержанта: сервер згортає приводи
  // понад неї в одне сповіщення (`apps/server/src/lib/reminders/budget.ts`).
  const pushDailyCap = useServerPreference(
    "pushDailyCap",
    {
      saveError: sergeantCopy.nudgesSaveError,
      authRequired: sergeantCopy.nudgesAuthRequired,
    },
    PUSH_DAILY_CAP_DEFAULT,
  );

  // Міграція 168: тихі години і тумблер Monobank. Підгрупи з'являються лише
  // тоді, коли сервер віддав поле (`supported`): у вікні між деплоєм веба і
  // бекенду старий сервер відхилив би патч `400`.
  const serverCopy = {
    saveError: sergeantCopy.nudgesSaveError,
    authRequired: sergeantCopy.nudgesAuthRequired,
  };
  const quietHoursEnabled = useServerPreference(
    "quietHoursEnabled",
    serverCopy,
    true,
  );
  const quietHoursStart = useServerPreference(
    "quietHoursStartMin",
    serverCopy,
    QUIET_HOURS_DEFAULT_START_MIN,
  );
  const quietHoursEnd = useServerPreference(
    "quietHoursEndMin",
    serverCopy,
    QUIET_HOURS_DEFAULT_END_MIN,
  );
  const pushMonoTransactions = useServerPreference(
    "pushMonoTransactions",
    serverCopy,
    true,
  );

  const pushFinykAlerts = useServerPreference(
    "pushFinykAlerts",
    serverCopy,
    true,
  );
  // Тумблер лімітів і платежів видно, лише коли «Фінік» увімкнений. Вибір
  // модулів лежить у `webKVStore`, що до bootstrap порожній: перечитуємо,
  // щойно сховище готове (AGENTS apps/web, `useStorageReady`).
  // Підписка перерендерить секцію, коли bootstrap закінчиться; читання синхронне.
  useStorageReady();
  const finykActive = isActiveModule(getActiveModules(webKVStore), "finyk");

  const monthlyPlan = useMonthlyPlan();

  // data-04: живі prefs із кешу + блок тумблерів до гідратації. Раніше prefs
  // читались один раз у `useState` (слухач `storage` був мертвий — LS
  // tombstoned), і запис ЦІЛОГО застарілого об'єкта стирав на сервері шаблони
  // страв, ціль і воду.
  const { prefs: nutritionPrefs, hydrated: nutritionHydrated } =
    useNutritionPrefsSnapshot();
  // Кеш оновлюється асинхронно після запису, а контрольований number-інпут
  // мусить відповідати на введення одразу: чернетка живе до blur.
  const [reminderHourDraft, setReminderHourDraft] = useState<number | null>(
    null,
  );

  const requestPermission = async () => {
    if (typeof Notification === "undefined") return;
    try {
      const r = await Notification.requestPermission();
      setPermStatus(r);
      if (r !== "granted") {
        toastWarning("Дозволь сповіщення в налаштуваннях браузера.");
      }
    } catch {
      setPermStatus("denied");
    }
  };

  const setRoutineReminders = useRoutineRemindersToggle(updateRoutinePref);
  const handleRoutineToggle = async (checked: boolean) => {
    const perm = await setRoutineReminders(checked);
    if (perm === "install-required") {
      setInstallHint("routine");
      return;
    }
    if (perm) setPermStatus(perm);
  };

  const handleFizrukToggle = async (checked: boolean) => {
    if (checked && permStatus !== "granted") {
      const perm = await requestNotificationPermission();
      if (perm === "install-required") {
        setInstallHint("fizruk");
        return;
      }
      setPermStatus(perm);
      if (perm !== "granted") {
        toastWarning("Без дозволу браузера нагадування не прийдуть.");
        return;
      }
    }
    monthlyPlan.setReminderEnabled(checked);
  };

  const handleNutritionToggle = async (checked: boolean) => {
    if (checked && permStatus !== "granted") {
      const perm = await requestNotificationPermission();
      if (perm === "install-required") {
        setInstallHint("nutrition");
        return;
      }
      setPermStatus(perm);
      if (perm !== "granted") {
        toastWarning("Без дозволу браузера нагадування не прийдуть.");
        return;
      }
    }
    patchNutritionPrefs({ reminderEnabled: checked });
  };

  const blocked = permStatus === "denied";
  const permLabels: Record<PermStatus, string> = {
    granted: "Дозволено",
    denied: "Заблоковано",
    default: "Не встановлено",
    unsupported: "Не підтримується",
  };
  const permColors: Record<PermStatus, string> = {
    granted: "text-success-strong",
    denied: "text-danger-strong",
    default: "text-warning-strong",
    unsupported: "text-muted",
  };
  const permLabel = permLabels[permStatus] ?? "Невідомо";
  const permColor = permColors[permStatus] ?? "text-muted";

  return (
    // V-7 (2026-08-08): title читається з каталогу, а не хардкодиться тут —
    // раніше цей рядок і ⌘K-індекс (settingsSectionsCatalog.ts) розходились
    // ("Сповіщення" тут vs "Нагадування" у пошуку) без жодної перевірки.
    <SettingsGroup
      title={settingsSectionTitle("notifications")}
      value={
        permStatus === "unsupported" || supported === false
          ? "Пристрій не підтримує push"
          : permStatus === "denied"
            ? "Браузер блокує сповіщення"
            : permStatus === "default"
              ? "Потрібен дозвіл браузера"
              : auth && !auth.isLoading && !auth.user && !pushSubscribed
                ? "Для push потрібен вхід"
                : pushSubscribed
                  ? "Push увімкнено"
                  : "Push вимкнено"
      }
    >
      {/* Заблокований браузер зупиняє й локальні нагадування, і push, тож
          пояснення про фон і рядок push поруч лише повторювали б причину. */}
      {!blocked && (
        <p
          className="text-style-caption text-muted py-2"
          data-testid="notifications-background-note"
        >
          {backgroundNote}
        </p>
      )}
      {/* Два рядки поспіль мали один підпис «Push-сповіщення» (браузерний
          дозвіл і власне підписка) і читались як дубль (огляд 2026-09-04).
          Перший рядок — про дозвіл браузера, і називається так. */}
      <div className="flex items-center justify-between gap-3 py-2 border-b border-line/60">
        <div>
          <p className="text-style-label text-text">Дозвіл браузера</p>
          <p className={cn("text-style-caption mt-0.5", permColor)}>
            {permLabel}
          </p>
          {blocked && (
            // AI-NOTE: caption навмисно: це підказка під статусом контролу,
            // а не абзац, який читають окремо.
            <p className="text-style-caption text-muted mt-0.5">
              Відкрий налаштування сайту (значок біля адреси) і дозволь
              сповіщення.
            </p>
          )}
        </div>
        {/* `denied` — це кінцевий стан: `Notification.requestPermission()`
            резолвиться миттєво тим самим `denied`, не показуючи промпт.
            Кнопка тут була б обіцянкою, яку браузер не виконає, тож на
            цьому шляху лишається лише інструкція. */}
        {permStatus === "default" && (
          <Button
            type="button"
            size="sm"
            className="h-9 shrink-0"
            onClick={requestPermission}
          >
            Дозволити
          </Button>
        )}
      </div>

      {!blocked && (
        <PushNotificationToggle
          className="py-2 border-b border-line/60"
          onEnableSettled={() => setPermStatus(readPermission())}
        />
      )}

      <SettingsSubGroup variant="bounded" title="Максимум сповіщень на день">
        <div className="py-2">
          <p className="text-style-caption text-muted">
            {pushDailyCap.value === 0
              ? "Усі нагадування вимкнено, і від Сержанта теж."
              : "Якщо нагадувань більше, вони приходять одним сповіщенням."}
          </p>
          <ChoiceGroup
            size="sm"
            className="mt-2"
            ariaLabel="Максимум сповіщень на день"
            items={CAP_OPTIONS}
            value={String(pushDailyCap.value)}
            onChange={(next) => void pushDailyCap.set(Number(next))}
          />
        </div>
        {pushDailyCap.error && (
          <p
            className={
              pushDailyCap.loaded
                ? "text-style-caption text-danger-strong"
                : "text-style-caption text-muted"
            }
            role={pushDailyCap.loaded ? "alert" : "status"}
          >
            {pushDailyCap.error}
          </p>
        )}
      </SettingsSubGroup>

      <QuietHoursSettings
        enabled={quietHoursEnabled}
        start={quietHoursStart}
        end={quietHoursEnd}
      />

      <SettingsSubGroup variant="bounded" title="Рутина (звички)">
        <ToggleRow
          label="Нагадування про звички"
          description="У час, заданий у звичці."
          checked={routine.prefs?.routineRemindersEnabled === true}
          onChange={handleRoutineToggle}
        />
        {installHint === "routine" && <IosInstallPushHint className="mt-2" />}
        {/* Діє лише під головним тумблером: без нього сповіщень немає взагалі. */}
        {routine.prefs?.routineRemindersEnabled === true && (
          <ToggleRow
            label="Попереджати, коли серія під загрозою"
            description="Лише коли пропуск сьогодні обірве серію, раз на день о 20:00."
            checked={isStreakAtRiskAlertEnabled(routine.prefs)}
            onChange={(checked) =>
              updateRoutinePref("routineStreakAtRiskEnabled", checked)
            }
          />
        )}
      </SettingsSubGroup>

      <SettingsSubGroup variant="bounded" title="Фізрук (тренування)">
        <ToggleRow
          label="Нагадування про тренування"
          description="О вказаній годині, якщо сьогодні є тренування."
          checked={monthlyPlan.reminderEnabled}
          onChange={handleFizrukToggle}
        />
        {installHint === "fizruk" && <IosInstallPushHint className="mt-2" />}
        {monthlyPlan.reminderEnabled && (
          // Сирий `<input type="time">` тут стояв у flex-рядку без жодного
          // контракту ширини: нативний контрол має власний intrinsic
          // inline-size від локалі, а flex-комірка з дефолтним
          // `min-width: auto` під нього розширюється. `TimeField` несе цей
          // контракт (`min-w-0` + явний `inline-size: 100%`); обгортка
          // з фіксованою шириною потрібна тому, що корінь примітива — `w-full`
          // (у flex-рядку він тягнувся б на всю ширину), а ширина задана
          // явно, щоб трек не мав внеску від intrinsic-розміру контрола
          // взагалі. 9rem, а не «на око»: нативний time-контрол рендериться
          // під локаль ПРИСТРОЮ, не застосунку, і в en-US це `08:30 AM` —
          // 142px заміром у Chromium. Вужчий трек обрізав би суфікс саме тим
          // людям, у яких раніше поле було без обмеження взагалі.
          // Рецепт: docs/start/instructions/fix-mobile-horizontal-overflow.md
          <div className="flex items-center gap-2 text-style-label">
            <span className="shrink-0 text-subtle">Час</span>
            <div className="w-[9rem] shrink-0">
              <TimeField
                aria-label="Час"
                value={`${String(monthlyPlan.reminderHour).padStart(2, "0")}:${String(monthlyPlan.reminderMinute).padStart(2, "0")}`}
                onChange={(e) => {
                  // Порожнє значення (очищення пікера) не є 00:00.
                  if (!e.target.value) return;
                  const [h, m] = e.target.value.split(":").map(Number);
                  monthlyPlan.setReminder(h || 0, m || 0);
                }}
              />
            </div>
          </div>
        )}
      </SettingsSubGroup>

      <SettingsSubGroup variant="bounded" title="Їжа">
        <ToggleRow
          label="Нагадування про їжу"
          description="Щоденне нагадування записати прийоми їжі."
          checked={Boolean(nutritionPrefs.reminderEnabled)}
          disabled={!nutritionHydrated}
          onChange={handleNutritionToggle}
        />
        {installHint === "nutrition" && <IosInstallPushHint className="mt-2" />}
        {nutritionPrefs.reminderEnabled && (
          <div className="flex items-center gap-2 text-style-label">
            <label htmlFor="nutrition-reminder-hour" className="text-subtle">
              Година
            </label>
            <span className="w-16 shrink-0">
              <Input
                id="nutrition-reminder-hour"
                size="sm"
                type="number"
                min={0}
                max={23}
                step={1}
                className="px-2"
                value={reminderHourDraft ?? nutritionPrefs.reminderHour ?? 12}
                disabled={!nutritionHydrated}
                onBlur={() => setReminderHourDraft(null)}
                onChange={(e) => {
                  const reminderHour = Math.min(
                    23,
                    Math.max(0, Math.trunc(Number(e.target.value)) || 0),
                  );
                  setReminderHourDraft(reminderHour);
                  patchNutritionPrefs({ reminderHour });
                }}
              />
            </span>
            <span className="text-style-caption text-subtle">год.</span>
          </div>
        )}
      </SettingsSubGroup>

      <ChatRemindersSetting pushSubscribed={pushSubscribed} />

      <MonoPushSetting
        pref={pushMonoTransactions}
        alertsPref={pushFinykAlerts}
        finykActive={finykActive}
      />
    </SettingsGroup>
  );
}
