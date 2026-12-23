import { useId, useState, type Dispatch, type SetStateAction } from "react";
import { IconButton } from "@shared/components/ui/IconButton";
import { Icon } from "@shared/components/ui/Icon";
import { TimeField } from "@shared/components/ui/TimeField";
import { Button } from "@shared/components/ui/Button";
import { IosInstallPushHint } from "@shared/components/ui/IosInstallPushHint";
import { useRoutineState } from "../../hooks/useRoutineState";
import {
  readNotificationPermission,
  useRoutineRemindersToggle,
} from "../../hooks/useRoutineRemindersToggle";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { FIELD_LABEL } from "@shared/components/ui/Input";
import { messages } from "@shared/i18n/uk";
import { REMINDER_PRESETS, reminderPartOf } from "../../lib/routineDraftUtils";
import type { HabitDraft } from "../../lib/types";

const R = messages.routine.reminders;
/** Стеля домену для нагадувань однієї звички. */
const MAX_TIMES = 5;
/** Ранок, День, Вечір: по одному часу, комбінації складає сама людина. */
const PARTS = REMINDER_PRESETS.flatMap((p) => {
  const [time] = p.times;
  const part = time && p.times.length === 1 ? reminderPartOf(time) : null;
  return time && part ? [{ part, time, label: p.label }] : [];
});

export interface ReminderPresetsProps {
  habitDraft: HabitDraft;
  setHabitDraft: Dispatch<SetStateAction<HabitDraft>>;
}

export function ReminderPresets({
  habitDraft,
  setHabitDraft,
}: ReminderPresetsProps) {
  const times = habitDraft.reminderTimes || [];
  const labelId = useId();
  // Чипи нижче лише складають розклад. Доставку вмикає глобальний тумблер
  // `routineRemindersEnabled` (дефолт false, канон §9) плюс дозвіл браузера —
  // без підказки людина обирає «Ранок» і чекає сповіщення, яке не прийде.
  const { routine, updatePref } = useRoutineState();
  const setReminders = useRoutineRemindersToggle(updatePref);
  // Дозвіл читається під час рендеру; лічильник лише перемальовує підказку
  // після відповіді на запит (відмова не змінює prefs, тож інакше не було б
  // жодного ре-рендеру).
  const [, setAskCount] = useState(0);
  // iPhone у вкладці Safari: push неможливий без встановлення на початковий
  // екран — замість «браузер не дозволяє» показуємо, що робити.
  const [needsInstall, setNeedsInstall] = useState(false);
  const prefEnabled = routine.prefs?.routineRemindersEnabled === true;
  const permission = readNotificationPermission();
  const showDeliveryHint =
    times.length > 0 && (!prefEnabled || permission !== "granted");
  // Збіг за частиною доби, а не за точним часом: правка 08:00 → 11:00 має
  // перевести підсвітку на «День», а не погасити її.
  const activeParts = PARTS.map((p) => p.part).filter((part) =>
    times.some((t) => reminderPartOf(t) === part),
  );
  return (
    <div className="space-y-2">
      <div id={labelId} className={FIELD_LABEL}>
        {R.label} <span className="text-muted">{R.several}</span>
      </div>
      <ChoiceGroup
        multiple
        ariaLabelledBy={labelId}
        className="grid grid-cols-3"
        value={activeParts}
        items={PARTS.map((p) => ({
          value: p.part,
          label: p.label,
          disabled: times.length >= MAX_TIMES && !activeParts.includes(p.part),
        }))}
        onChange={(next) => {
          // Увімкнена частина доби лишає свої часи (їх могли поправити),
          // вимкнена забирає їх, нова додає свій типовий час.
          const kept = times.filter((t) => {
            const part = reminderPartOf(t);
            return part === null || next.includes(part);
          });
          const added = PARTS.filter(
            (p) => next.includes(p.part) && !activeParts.includes(p.part),
          ).map((p) => p.time);
          const reminderTimes = [...kept, ...added].sort();
          setHabitDraft((d) => ({
            ...d,
            reminderTimes,
            timeOfDay: reminderTimes[0] || "",
          }));
        }}
      />
      {times.length === 0 && (
        <p className="text-style-label text-muted">{R.none}</p>
      )}
      {showDeliveryHint && !needsInstall && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-3"
        >
          <p className="text-style-label text-muted min-w-0 flex-1">
            {prefEnabled
              ? permission === "default"
                ? "Час збережеться, але для сповіщень потрібен дозвіл браузера"
                : permission === "unsupported"
                  ? "У цьому браузері сповіщення недоступні"
                  : "Браузер блокує сповіщення, нагадування не прийдуть"
              : "Нагадування вимкнені в налаштуваннях"}
          </p>
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            size="sm"
            onClick={async () => {
              const result = await setReminders(true);
              if (result === "install-required") setNeedsInstall(true);
              setAskCount((n) => n + 1);
            }}
          >
            Увімкнути нагадування
          </Button>
        </div>
      )}
      {needsInstall && <IosInstallPushHint />}
      {times.length > 0 && !showDeliveryHint && !needsInstall && (
        <p role="status" className="text-style-label text-muted">
          Сповіщення дозволені на цьому пристрої
        </p>
      )}
      {times.map((t, i) => (
        <div key={i} className="flex items-center gap-2">
          {/* `flex-1` сам по собі НЕ рятує: він ставить `flex-basis: 0`, але
              floor `min-width: auto` лишається, і нативний time-контрол зі
              своїм intrinsic inline-size розпирає рядок. Контракт несе
              `TimeField`; `min-w-0 flex-1` — на обгортці, бо корінь примітива
              вже `w-full` і власного класу ззовні не приймає.
              Рецепт: docs/start/instructions/fix-mobile-horizontal-overflow.md */}
          <div className="min-w-0 flex-1">
            <TimeField
              className="routine-touch-field"
              aria-label={`Час нагадування ${i + 1}`}
              value={t}
              onChange={(e) =>
                setHabitDraft((d) => {
                  const arr = [...(d.reminderTimes || [])];
                  arr[i] = e.target.value;
                  return {
                    ...d,
                    reminderTimes: arr,
                    timeOfDay: arr[0] || "",
                  };
                })
              }
            />
          </div>
          <IconButton
            size="xs"
            variant="ghost"
            className="rounded-lg text-subtle hover:text-danger hover:bg-danger/10"
            onClick={() =>
              setHabitDraft((d) => {
                const arr = (d.reminderTimes || []).filter((_, j) => j !== i);
                return {
                  ...d,
                  reminderTimes: arr,
                  timeOfDay: arr[0] || "",
                };
              })
            }
            aria-label="Видалити час"
          >
            <Icon name="close" size="sm" aria-hidden />
          </IconButton>
        </div>
      ))}
      {times.length < MAX_TIMES && times.length > 0 && (
        <Button
          variant="text"
          className="-ml-2"
          onClick={() =>
            setHabitDraft((d) => ({
              ...d,
              reminderTimes: [...(d.reminderTimes || []), "12:00"],
            }))
          }
        >
          {messages.routine.addTime}
        </Button>
      )}
    </div>
  );
}
