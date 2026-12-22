/**
 * Last validated: 2026-07-25
 * Status: Active
 *
 * Форма «Записати сьогодні» екрана «Тіло». Винесена з `pages/Body.tsx`
 * у власний модуль у межах W1-WEIGHT-SOT (стадія 1): сторінка була 655
 * рядків, тобто над лімітом Hard Rule #18 (`max-lines: 600`).
 *
 * Компонент лишається чисто презентаційним: він валідує ввід і віддає
 * нормалізований запис нагору через `onSubmitEntry`. Куди саме той запис
 * лягає (daily_log / measurements / біометрія) — не його справа.
 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@shared/components/ui/Button";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { FIELD_LABEL, Input } from "@shared/components/ui/Input";
import { Label } from "@shared/components/ui/FormField";
import { useApiForm } from "@shared/forms";
import { useRegisterDirtyState } from "@shared/hooks/useRegisterDirtyState";
import { messages } from "@shared/i18n/uk";
import { parseDecimalInput } from "@shared/lib/format/numberInput";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import {
  ENERGY_LABELS,
  MOOD_LABELS,
  SelectedLevelLabel,
} from "./SelectedLevelLabel";

const t = fizrukPagesMessages.body;

const SCALE = ["1", "2", "3", "4", "5"] as const;
type ScaleValue = (typeof SCALE)[number];

const scaleItems = (labels: readonly string[]) =>
  SCALE.map((v) => ({ value: v, label: v, ariaLabel: labels[Number(v)] }));

/**
 * Form schema — повторює UX-обмеження інпутів (`min`/`max`/`step`),
 * але дозволяє пусті стрічки для не-заповнених метрик. Ціна порожнього
 * рядка в `weightKg`/`sleepHours` — `null` у persisted entry; саме тому
 * client-side валідація працює на string-полях, а конверсія в number
 * відбувається в `onSubmit`.
 */
/**
 * Число з поля, або `null` для порожнього і зіпсованого вводу.
 *
 * `parseDecimalInput`, а не `Number()`: поля мають `inputMode="decimal"`, і
 * українська розкладка дає кому — `Number("82,5")` це `NaN`, тож форма
 * відхиляла коректну вагу. Той самий баг, що бета-тестер зловив 2026-08-10
 * у КБЖВ; тут його просто ще не встигли зловити.
 */
function bodyFieldValue(raw: string): number | null {
  if (raw === "") return null;
  const parsed = parseDecimalInput(raw);
  return parsed.ok ? parsed.value : null;
}

/** `true`, якщо поле порожнє або тримає число в межах діапазону. */
function bodyFieldInRange(raw: string, min: number, max: number): boolean {
  if (raw === "") return true;
  const value = bodyFieldValue(raw);
  return value != null && value >= min && value <= max;
}

const bodyFormObjectSchema = z.object({
  weightKg: z
    .string()
    .refine(
      (v) => bodyFieldInRange(v, 20, 300),
      messages.validation.weightKgRange,
    ),
  sleepHours: z
    .string()
    .refine(
      (v) => bodyFieldInRange(v, 0, 24),
      messages.validation.sleepHoursRange,
    ),
  energyLevel: z.number().int().min(1).max(5).nullable(),
  moodScore: z.number().int().min(1).max(5).nullable(),
  note: z.string().max(200, messages.validation.noteMax200),
});

/** True when at least one metric was filled in — an empty submit is a no-op. */
export function hasAnyBodyEntryValue(
  v: z.infer<typeof bodyFormObjectSchema>,
): boolean {
  return (
    v.weightKg !== "" ||
    v.sleepHours !== "" ||
    v.energyLevel !== null ||
    v.moodScore !== null ||
    v.note.trim() !== ""
  );
}

const bodyFormSchema = bodyFormObjectSchema.refine(hasAnyBodyEntryValue, {
  message: messages.fizruk.body.entryEmpty,
  path: ["note"],
});

type BodyFormValues = z.infer<typeof bodyFormObjectSchema>;

const DEFAULT_VALUES: BodyFormValues = {
  weightKg: "",
  sleepHours: "",
  energyLevel: null,
  moodScore: null,
  note: "",
};

/** Нормалізований запис журналу, який форма віддає сторінці. */
export interface BodyEntryDraft {
  weightKg: number | null;
  sleepHours: number | null;
  energyLevel: number | null;
  moodScore: number | null;
  note: string;
}

interface BodyEntryFormProps {
  /** Викликається лише з валідним, непорожнім записом. */
  onSubmitEntry: (draft: BodyEntryDraft) => void;
  /** Останні значення підказкою в порожніх полях. */
  weightHint?: string | undefined;
  sleepHint?: string | undefined;
}

export function BodyEntryForm({
  onSubmitEntry,
  weightHint = "70,5",
  sleepHint = "8",
}: BodyEntryFormProps) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const submitSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    return () => {
      if (submitSuccessTimerRef.current) {
        clearTimeout(submitSuccessTimerRef.current);
        submitSuccessTimerRef.current = null;
      }
    };
  }, []);

  const { register, submit, formState, watch, setValue, reset, isSubmitting } =
    useApiForm<BodyFormValues, void>({
      schema: bodyFormSchema,
      defaultValues: DEFAULT_VALUES,
      onSubmit: async (values) => {
        onSubmitEntry({
          weightKg: bodyFieldValue(values.weightKg),
          sleepHours: bodyFieldValue(values.sleepHours),
          energyLevel: values.energyLevel,
          moodScore: values.moodScore,
          note: values.note.trim(),
        });
      },
      onSuccess: () => {
        reset(DEFAULT_VALUES);
        setNoteOpen(false);
        setSubmitSuccess(true);
        if (submitSuccessTimerRef.current) {
          clearTimeout(submitSuccessTimerRef.current);
        }
        submitSuccessTimerRef.current = setTimeout(() => {
          setSubmitSuccess(false);
          submitSuccessTimerRef.current = null;
        }, 2000);
      },
    });

  useEffect(() => {
    if (noteOpen) document.getElementById("body-note")?.focus();
  }, [noteOpen]);

  const energyLevel = watch("energyLevel");
  const moodScore = watch("moodScore");
  const weightKg = watch("weightKg");
  const sleepHours = watch("sleepHours");
  const note = watch("note");
  const weightError = formState.errors.weightKg?.message;
  const sleepError = formState.errors.sleepHours?.message;
  const noteError = formState.errors.note?.message;
  const isEntryEmpty = !hasAnyBodyEntryValue({
    weightKg,
    sleepHours,
    energyLevel,
    moodScore,
    note,
  });

  // Форма стоїть на сторінці, не в `Sheet`: без реєстрації тихий reload
  // оновлення стер би неподаний замір (оцінки енергії/настрою — кнопки, їх
  // трекер полів не бачить).
  useRegisterDirtyState(!isEntryEmpty);

  const setScore = (field: "energyLevel" | "moodScore", v: number | null) =>
    setValue(field, v, { shouldDirty: true });

  return (
    <section aria-label={messages.fizruk.body.formAriaLabel}>
      <h2 className="mb-3 text-style-title text-text">{t.today}</h2>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="body-weight">{t.weight}</Label>
            <Input
              id="body-weight"
              // `type="text"`, а не `number`: під `number` браузер віддає
              // порожній рядок, щойно вміст перестає бути валідним числом,
              // тож «82,5» доїжджало сюди як «нічого не ввели» і вага тихо
              // не зберігалась. `inputMode` лишає цифрову клавіатуру.
              type="text"
              inputMode="decimal"
              placeholder={weightHint}
              suffix={messages.fizruk.body.kgUnit}
              aria-label={t.weightField}
              error={Boolean(weightError)}
              disabled={isSubmitting}
              aria-invalid={weightError ? true : undefined}
              aria-describedby={weightError ? "body-weight-error" : undefined}
              {...register("weightKg")}
            />
            {weightError && (
              <p
                id="body-weight-error"
                className="mt-1 text-style-caption text-danger-strong"
                role="alert"
              >
                {weightError}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="body-sleep">{t.sleep}</Label>
            <Input
              id="body-sleep"
              // Той самий привід, що й у полі ваги вище.
              type="text"
              inputMode="decimal"
              placeholder={sleepHint}
              suffix={messages.fizruk.body.hoursUnit}
              aria-label={t.sleepField}
              error={Boolean(sleepError)}
              disabled={isSubmitting}
              aria-invalid={sleepError ? true : undefined}
              aria-describedby={sleepError ? "body-sleep-error" : undefined}
              {...register("sleepHours")}
            />
            {sleepError && (
              <p
                id="body-sleep-error"
                className="mt-1 text-style-caption text-danger-strong"
                role="alert"
              >
                {sleepError}
              </p>
            )}
          </div>
        </div>

        <div>
          <div id="body-energy-label" className={`${FIELD_LABEL} mb-2`}>
            {t.energy}
          </div>
          <ChoiceGroup
            className="grid grid-cols-5"
            ariaLabelledBy="body-energy-label"
            value={
              energyLevel == null ? null : (String(energyLevel) as ScaleValue)
            }
            onChange={(v) => setScore("energyLevel", Number(v))}
            onDeselect={() => setScore("energyLevel", null)}
            items={scaleItems(ENERGY_LABELS)}
          />
          <SelectedLevelLabel
            shortLabel={messages.fizruk.body.energyShort}
            value={energyLevel}
            labels={ENERGY_LABELS}
            low={t.energyLow}
            high={t.energyHigh}
          />
        </div>

        <div>
          <div id="body-mood-label" className={`${FIELD_LABEL} mb-2`}>
            {messages.fizruk.body.mood}
          </div>
          <ChoiceGroup
            className="grid grid-cols-5"
            ariaLabelledBy="body-mood-label"
            value={moodScore == null ? null : (String(moodScore) as ScaleValue)}
            onChange={(v) => setScore("moodScore", Number(v))}
            onDeselect={() => setScore("moodScore", null)}
            items={scaleItems(MOOD_LABELS)}
          />
          <SelectedLevelLabel
            shortLabel={messages.fizruk.body.mood}
            value={moodScore}
            labels={MOOD_LABELS}
            low={t.moodLow}
            high={t.moodHigh}
          />
        </div>

        {noteOpen ? (
          <div>
            <Label htmlFor="body-note" optional>
              {messages.fizruk.body.note}
            </Label>
            <Input
              id="body-note"
              showCharCount={false}
              type="text"
              placeholder={messages.fizruk.body.notePlaceholder}
              maxLength={200}
              disabled={isSubmitting}
              {...register("note")}
            />
          </div>
        ) : (
          <Button
            variant="text"
            className="-ml-2 -mt-2"
            onClick={() => setNoteOpen(true)}
          >
            {t.addNote}
          </Button>
        )}

        <div>
          <Button
            type="submit"
            variant="solid"
            tone="neutral"
            className="h-12 w-full text-base"
            disabled={isSubmitting}
          >
            {submitSuccess ? t.submitted : t.submit}
          </Button>
          {/* Порожній запис і надто довга нотатка: обидві помилки схеми
              лежать на полі `note`, але стосуються всієї форми. */}
          {noteError && (
            <p
              className="mt-2 text-style-caption text-danger-strong dark:text-danger"
              role="alert"
            >
              {noteError}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
