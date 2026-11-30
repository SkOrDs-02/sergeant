/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Число місяця» щомісячної звички. Окремого поля в домені немає, тож поле
 * лише керує днем `startDate` (див. `lib/monthlyDay.ts`).
 */
import {
  useEffect,
  useId,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Input } from "@shared/components/ui/Input";
import {
  isValidMonthDay,
  monthlyDayOf,
  startDateForMonthDay,
} from "../../lib/monthlyDay";
import { dateKeyFromDate } from "../../lib/hubCalendarAggregate";
import { routineTodayDate } from "../../lib/routineDraftUtils";
import type { HabitDraft } from "../../lib/types";

const LABEL = "Число місяця";
const HINT = (n: number) =>
  `Щомісяця ${n} числа (у коротші місяці в останній день)`;
const RANGE_ERROR = "Вкажи число від 1 до 31.";
const CHANGE_HINT =
  "Зміна числа діє від нової дати: попередні відмітки лишаються в історії, але в серію й відсоток не йдуть.";

export interface MonthDayFieldProps {
  habitDraft: HabitDraft;
  setHabitDraft: Dispatch<SetStateAction<HabitDraft>>;
  /** Режим редагування: наявній звичці історію не переписуємо. */
  editing: boolean;
  /** Число місяця, збережене в наявній звичці (для підказки про зміну). */
  savedDay?: number | undefined;
  /** Невалідний ввід блокує збереження: батько отримує стан поля. */
  onInvalidChange?: ((invalid: boolean) => void) | undefined;
}

export function MonthDayField({
  habitDraft,
  setHabitDraft,
  editing,
  savedDay,
  onInvalidChange,
}: MonthDayFieldProps) {
  const id = useId();
  // Чернетка тексту, поки людина друкує («3» на шляху до «31»); `null` значить
  // «показуй число з дати початку».
  const [typed, setTyped] = useState<string | null>(null);
  const start = habitDraft.startDate || dateKeyFromDate(routineTodayDate());
  const day = monthlyDayOf(start);
  const shown = typed ?? String(day);
  const invalid =
    typed !== null && (typed.trim() === "" || !isValidMonthDay(Number(typed)));
  useEffect(() => {
    onInvalidChange?.(invalid);
  }, [invalid, onInvalidChange]);
  // Розмонтування (інша регулярність) знімає блок збереження.
  useEffect(() => () => onInvalidChange?.(false), [onInvalidChange]);
  const changed =
    editing && !invalid && savedDay !== undefined && day !== savedDay;

  return (
    <Input
      id={id}
      type="number"
      inputMode="numeric"
      min={1}
      max={31}
      step={1}
      label={LABEL}
      className="routine-touch-field"
      value={shown}
      error={invalid ? true : undefined}
      helperText={
        invalid
          ? RANGE_ERROR
          : changed
            ? `${HINT(day)}. ${CHANGE_HINT}`
            : HINT(day)
      }
      onChange={(e) => {
        const raw = e.target.value;
        setTyped(raw);
        const n = Number(raw);
        if (raw === "" || !isValidMonthDay(n)) return;
        // Змінюємо дату початку лише коли людина реально змінила число.
        if (n === day) return;
        // Наявна звичка: найближча дата з цим числом НЕ раніше за поточну
        // дату початку (минулі відмітки не зсуваємо назад).
        setHabitDraft((d) => ({
          ...d,
          startDate: startDateForMonthDay(
            n,
            editing ? start : dateKeyFromDate(routineTodayDate()),
            true,
          ),
        }));
      }}
      // Невалідне не скидаємо мовчки: людина бачить помилку, збереження
      // заблоковане, доки поле не виправлять.
      onBlur={() => {
        if (!invalid) setTyped(null);
      }}
    />
  );
}
