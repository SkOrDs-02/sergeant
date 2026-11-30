/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Input } from "@shared/components/ui/Input";
import {
  normalizeGoalInput,
  type GoalInputField,
} from "@sergeant/nutrition-domain";

interface GoalNumberInputProps {
  /** Збережене значення цілі; `null` — не задано. */
  value: number | null;
  /** Яка це ціль: від поля залежить стеля (`GOAL_INPUT_MAX`). */
  field: GoalInputField;
  /** Завершене значення (blur або Enter); `null` — поле очищене. */
  onCommit: (value: number | null) => void;
  disabled?: boolean | undefined;
  "aria-label": string;
}

/**
 * Поле цілі КБЖВ з локальною чернеткою (FULL-20261126-UX-1, п. 2).
 *
 * AI-CONTEXT: раніше кожне натискання клавіші йшло в `setPrefs`, а diff
 * Їжі на кожну зміну цілі додає рядок у append-only журнал
 * `nutrition_goal_periods` (набір «1800» лишав 1, 18, 180, 1800). Проміжні
 * значення живуть лише тут, а в prefs їде завершене.
 *
 * Завершене = blur, Enter або розмонтування. Таймер паузи набору прибрано
 * (2026-11-29): пауза посеред набору («1», думка, «800») лишала в журналі
 * проміжну ціль у 1 ккал. Значення нормалізується доменною
 * `normalizeGoalInput`: ціле число, не більше стелі, яку приймає сервер.
 */
export function GoalNumberInput({
  value,
  field,
  onCommit,
  disabled,
  "aria-label": ariaLabel,
}: GoalNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const valueRef = useRef(value);
  const onCommitRef = useRef(onCommit);
  const fieldRef = useRef(field);
  useEffect(() => {
    valueRef.current = value;
    onCommitRef.current = onCommit;
    fieldRef.current = field;
  });

  const commit = useCallback(() => {
    const raw = draftRef.current;
    if (raw === null) return;
    draftRef.current = null;
    setDraft(null);
    const next = normalizeGoalInput(fieldRef.current, raw);
    if (next !== valueRef.current) onCommitRef.current(next);
  }, []);

  // Розмонтування (перехід на іншу сторінку посеред набору) не губить значення.
  useEffect(
    () => () => {
      const raw = draftRef.current;
      if (raw === null) return;
      draftRef.current = null;
      const next = normalizeGoalInput(fieldRef.current, raw);
      if (next !== valueRef.current) onCommitRef.current(next);
    },
    [],
  );

  return (
    <Input
      type="number"
      inputMode="numeric"
      value={draft ?? (value != null ? String(value) : "")}
      onChange={(e) => {
        draftRef.current = e.target.value;
        setDraft(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      aria-label={ariaLabel}
      placeholder="—"
      disabled={disabled}
    />
  );
}
