/**
 * Last validated: 2026-08-08
 * Status: Active
 *
 * Форма «Додати замір» екрана «Заміри». Винесена з `pages/Measurements.tsx`
 * у власний модуль з двох причин: Hard Rule #18 (`max-lines: 600` — сторінка
 * підходила до межі) і V-9 (fizruk deep audit 2026-08-07) — усі 14 полів
 * форми рендерились одразу стіною, тож картку варто було виділити разом із
 * новою логікою прогресивного розкриття.
 *
 * V-9: завжди видно лише вагу й талію, а % жиру тоді, коли його вже міряли;
 * решта ховається за кнопкою «Більше полів». Минуле значення стоїть у полі
 * сірим разом із датою (рішення власника 2026-12-24); це підказка, а не
 * введене: порожнє поле нічого не записує. Якщо користувач уже вписав значення
 * в приховане поле (наприклад, розгорнув групу, щось ввів і клацнув
 * «Менше полів»), група лишається розкритою — інакше введене зникло б з очей
 * без жодного індикатора, а дані в стані форми лишились би, просто
 * невидимі. Це відрізняється від toggle «+N ще» в рядку історії на
 * сторінці (`Measurements.tsx`) — та кнопка ховає ЗБЕРЕЖЕНІ записи, ця —
 * порожні поля форми ДОДАВАННЯ.
 */
import { useState } from "react";
import { z } from "zod";
import { messages } from "@shared/i18n/uk";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import {
  MEASURE_FIELDS,
  type MeasurementEntry,
  type MeasurementFieldId,
} from "../../hooks/useMeasurements";
import { FIELD_LABEL, Input } from "@shared/components/ui/Input";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { formatNumberUk } from "@sergeant/shared";

const t = fizrukPagesMessages.measurements;

// F3: runtime range gate — mirrors <input min max> attributes so a
// browser-bypass or programmatic submit cannot persist out-of-range PII.
const measurementSchema = z.object(
  Object.fromEntries(
    MEASURE_FIELDS.map((f) => [
      f.id,
      z
        .number()
        .min(f.min, `${f.label}: мін ${f.min} ${f.unit}`)
        .max(f.max, `${f.label}: макс ${f.max} ${f.unit}`)
        .optional(),
    ]),
  ),
);

const lbl = `${FIELD_LABEL} block px-1`;

/** Останнє відоме значення поля й коли його записано (ISO). */
export type PreviousMeasurements = Partial<
  Record<MeasurementFieldId, { readonly value: number; readonly at: string }>
>;

const NO_PREVIOUS: PreviousMeasurements = {};

interface AddMeasurementFormProps {
  addEntry: (entry: Partial<MeasurementEntry>) => MeasurementEntry;
  previous?: PreviousMeasurements | undefined;
  /** В аркуші заголовок уже несе сам `Sheet`, тож картка й власний заголовок зайві. */
  inSheet?: boolean;
  onDraftChange?: (filled: boolean) => void;
  onSaved?: () => void;
}

export function AddMeasurementForm({
  addEntry,
  previous = NO_PREVIOUS,
  inSheet = false,
  onDraftChange,
  onSaved,
}: AddMeasurementFormProps) {
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(MEASURE_FIELDS.map((f) => [f.id, ""])),
  );
  /**
   * Помилки діапазону — під конкретним полем, не в тості.
   *
   * До 2026-08-05 zod віддавав лише ПЕРШУ проблему, і вона летіла
   * `toast.warning` у нижній кут: із восьми полів користувач не бачив, яке
   * саме завелике, і мусив здогадуватись. Тепер підписані всі поля, що не
   * пройшли, — рівно там, де їх виправляти.
   */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [secondaryOpen, setSecondaryOpen] = useState(false);

  // Історія могла доїхати, коли людина вже пише в розгорнутих полях: тоді
  // «% жиру» лишається на місці, бо переїзд між групами збив би курсор.
  const hasPastFat = previous.bodyFatPct !== undefined;
  const [fatFirst, setFatFirst] = useState(hasPastFat);
  if (hasPastFat && !fatFirst && !secondaryOpen && !form["bodyFatPct"]) {
    setFatFirst(true);
  }

  const isPrimary = (f: (typeof MEASURE_FIELDS)[number]) =>
    f.id === "weightKg" ||
    f.id === "waistCm" ||
    (f.id === "bodyFatPct" && fatFirst);
  const primaryFields = MEASURE_FIELDS.filter(isPrimary);
  const secondaryFields = MEASURE_FIELDS.filter((f) => !isPrimary(f));

  // V-9: if any hidden field already carries a value, force the group
  // visible regardless of the manual toggle — a collapsed group must never
  // hide data the user already typed.
  const hasFilledSecondaryValue = secondaryFields.some(
    (f) => (form[f.id] ?? "").trim() !== "",
  );
  const secondaryVisible = secondaryOpen || hasFilledSecondaryValue;

  const onFieldChange = (fieldId: string, value: string) => {
    const nextForm = { ...form, [fieldId]: value };
    setForm(nextForm);
    onDraftChange?.(Object.values(nextForm).some((raw) => raw.trim() !== ""));
    setFieldErrors((prev) => {
      if (!prev[fieldId]) return prev;
      const next = { ...prev };
      delete next[fieldId];
      return next;
    });
  };

  const renderField = (f: (typeof MEASURE_FIELDS)[number]) => {
    const past = previous[f.id];
    const pastDate = past && formatDayMonth(new Date(past.at));
    // Введене вже не минуле, тож дата поруч із ним збивала б.
    const showPast = past !== undefined && !form[f.id];
    const describedBy = [
      fieldErrors[f.id] && `measure-error-${f.id}`,
      showPast && `measure-past-${f.id}`,
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <div key={f.id} className="space-y-1">
        {/* WCAG 1.3.1: explicit label association via htmlFor/id. */}
        <label htmlFor={`measure-input-${f.id}`} className={lbl}>
          {f.unit === "%" ? f.label : `${f.label}, ${f.unit}`}
        </label>
        <Input
          id={`measure-input-${f.id}`}
          error={Boolean(fieldErrors[f.id])}
          // `type="text"` навмисно: `type="number"` мовчки відкидає кому як
          // десятковий роздільник — UA-мобільна клавіатура дає «82,5»,
          // браузер обнуляє `value` ще ДО того, як цей компонент побачить
          // подію, тож нормалізація коми на сабміті нижче
          // (`v.replace(",", ".")`) ставала недосяжною: значення губилось
          // раніше. `inputMode="decimal"` усе одно піднімає числову
          // клавіатуру. Межі f.min/f.max — той самий підхід, що й у
          // ManualExpenseAmountSection — лишаються enforced нижче:
          // zod-схема (`measurementSchema`) на сабміті і повторний clamp у
          // `useMeasurements.addEntry`.
          type="text"
          inputMode="decimal"
          placeholder={past ? formatNumberUk(past.value) : undefined}
          className={showPast ? "pr-32" : undefined}
          suffix={
            showPast ? (
              <span id={`measure-past-${f.id}`} className="text-style-label">
                {pastDate}
              </span>
            ) : undefined
          }
          value={form[f.id] ?? ""}
          aria-invalid={fieldErrors[f.id] ? true : undefined}
          aria-describedby={describedBy || undefined}
          onChange={(e) => onFieldChange(f.id, e.target.value)}
        />
        {fieldErrors[f.id] && (
          <p
            id={`measure-error-${f.id}`}
            role="alert"
            className="text-style-caption text-danger-strong dark:text-danger"
          >
            {fieldErrors[f.id]}
          </p>
        )}
      </div>
    );
  };

  // F4: forbid saving a fully-empty form — button disabled until at least
  // one field has some input. Нечислове поле («abc») раніше мовчки
  // відкидалось, а решта зберігалась: людина думала, що записала все.
  // Тепер воно дає помилку поля й нічого не зберігається (аудит D1).
  const parsedPayload: Record<string, number> = {};
  const nonNumeric: Record<string, string> = {};
  for (const f of MEASURE_FIELDS) {
    const v = (form[f.id] || "").trim();
    if (!v) continue;
    const n = Number(v.replace(",", "."));
    if (Number.isFinite(n)) parsedPayload[f.id] = n;
    else nonNumeric[f.id] = messages.fizruk.measurements.notANumber;
  }
  const hasAnyValue =
    Object.keys(parsedPayload).length > 0 || Object.keys(nonNumeric).length > 0;

  const handleSubmit = () => {
    if (!hasAnyValue) return;
    if (Object.keys(nonNumeric).length > 0) {
      setFieldErrors(nonNumeric);
      return;
    }
    // F3: run the zod range schema and surface first error via toast so
    // out-of-range PII (negative weight, 99 999 kg, etc.) can never reach
    // the SQLite dual-write pipeline.
    const validation = measurementSchema.safeParse(parsedPayload);
    if (!validation.success) {
      const next: Record<string, string> = {};
      for (const issue of validation.error.issues) {
        const key = issue.path[0];
        if (typeof key !== "string") continue;
        next[key] ??=
          issue.message || messages.fizruk.measurements.invalidValue;
      }
      setFieldErrors(next);
      return;
    }
    setFieldErrors({});
    addEntry(parsedPayload);
    setForm(Object.fromEntries(MEASURE_FIELDS.map((f) => [f.id, ""])));
    setSecondaryOpen(false);
    onSaved?.();
  };

  const body = (
    <>
      <div className="space-y-4">{primaryFields.map(renderField)}</div>
      {Object.keys(previous).length > 0 && (
        <p className="mt-2 px-1 text-style-label text-muted">{t.pastHint}</p>
      )}

      {/*
        Тогл ховається, коли якесь із додаткових полів уже заповнене.
        Видимість там рахується як `secondaryOpen || hasFilledSecondaryValue`
        — тобто в цьому стані згорнути НЕМОЖЛИВО за задумом (інакше
        введене зникло б з очей). Лишити кнопку означало б показувати
        «Менше полів», яке на тап не робить нічого — а це читається як
        зламана кнопка, а не як захист даних.
      */}
      {!hasFilledSecondaryValue && (
        <button
          type="button"
          className="focus-ring touch-target mt-3 -mx-1 px-1 rounded-lg inline-flex items-center text-style-body text-text font-semibold hover:underline"
          aria-expanded={secondaryVisible}
          onClick={() => setSecondaryOpen((o) => !o)}
        >
          {secondaryVisible
            ? messages.fizruk.measurements.addFormFewerFields
            : messages.fizruk.measurements.addFormMoreFields}
        </button>
      )}

      {secondaryVisible && (
        <div className="mt-2 space-y-4">{secondaryFields.map(renderField)}</div>
      )}

      <div className="mt-3">
        <Button
          className="w-full h-12"
          disabled={!hasAnyValue}
          onClick={handleSubmit}
        >
          {messages.fizruk.measurements.submit}
        </Button>
      </div>
    </>
  );

  if (inSheet) return body;

  return (
    <Card>
      <SectionHeading as="div" size="xs" className="mb-3" variant="text">
        {messages.fizruk.measurements.addHeading}
      </SectionHeading>
      {body}
    </Card>
  );
}
