import { ChoiceCheckbox } from "@shared/components/ui/Choice";
/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { ModuleEmptyState } from "@shared/components/ui/EmptyState";
import { Button } from "@shared/components/ui/Button";
import { Segmented } from "@shared/components/ui/Segmented";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { estimateLogBytes } from "../lib/nutritionStorage";
import {
  addDaysISODate,
  deviceWeekStartKey,
  todayISODate,
  type Meal,
  type MealTypeId,
  type NutritionLog,
} from "@sergeant/nutrition-domain";
import { isMealTypeId, mealTypeFromLabel } from "../lib/mealTypes";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { formatLogDateSubline } from "../lib/formatLogDateSubline";
import {
  readConfirmations,
  isConfirmed,
  saveConfirmation,
} from "../lib/dayConfirmation";
import { CopyMealSheet } from "./CopyMealSheet";
import { DayLogSheet } from "./DayLogSheet";
import { MealTypeSheet } from "./MealTypeSheet";
import { LogCardSearch } from "./LogCardSearch";
import { LogCardWeeklyTable } from "./LogCardWeeklyTable";
import { LogCardAnalytics } from "./LogCardAnalytics";
import { MealMomentLine } from "./MealMomentLine";

const t = nutritionPagesMessages.log;

interface LogCardProps {
  log: NutritionLog;
  selectedDate: string;
  setSelectedDate: Dispatch<SetStateAction<string>>;
  onAddMealFromSearch?: (meal: Meal, date?: string) => void;
  onRemoveMeal?: (date: string, meal: Meal) => void;
  onEditMeal?: (date: string, meal: Meal) => void;
  onCopyMeals?: (meals: Meal[], date: string, mealType: MealTypeId) => void;
  onDuplicateYesterday?: () => void;
  onTrimLog?: (keepDays: number) => void;
  /** «+ Додати» у порожньому прийомі: форма з уже обраним типом. */
  onAddMeal?: (type: MealTypeId) => void;
}

type LogView = "day" | "week" | "averages";

/** Поріг рецензента, погоджений власником (spec v3.2, Р: 7 днів). */
export const HISTORY_FROM_DAYS = 7;

function formatDate(isoDate: string): string {
  // ADR-0078: "Сьогодні"/"Вчора"/"Завтра" мусять збігатись із ключем, під
  // яким журнал зберігає записи (selectedDate — день пристрою), інакше
  // мітка "Сьогодні" вказувала б не на той день, що реально відкритий.
  const today = todayISODate();
  const yesterday = addDaysISODate(today, -1);
  const tomorrow = addDaysISODate(today, 1);
  if (isoDate === today) return "Сьогодні";
  if (isoDate === yesterday) return "Вчора";
  if (isoDate === tomorrow) return "Завтра";
  const [y, m, d] = isoDate.split("-");
  if (y === today.slice(0, 4)) return formatLogDateSubline(isoDate);
  return `${d}.${m}.${y}`;
}

function toDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

function groupByMealType(meals: Meal[]): Record<MealTypeId, Meal[]> {
  const groups: Partial<Record<MealTypeId, Meal[]>> = {};
  for (const meal of meals) {
    const mealType: MealTypeId = isMealTypeId(meal.mealType)
      ? meal.mealType
      : mealTypeFromLabel(meal.label);
    (groups[mealType] ??= []).push(meal);
  }
  return groups as Record<MealTypeId, Meal[]>;
}

export function LogCard({
  log,
  selectedDate,
  setSelectedDate,
  onAddMealFromSearch,
  onRemoveMeal,
  onEditMeal,
  onCopyMeals,
  onDuplicateYesterday,
  onTrimLog,
  onAddMeal,
}: LogCardProps) {
  const [confirmations, setConfirmations] = useState(readConfirmations);
  const [failedDates, setFailedDates] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const copy = messages.nutrition.completeness;
  const [duplicateConfirm, setDuplicateConfirm] = useState(false);
  const [trimConfirm, setTrimConfirm] = useState(false);
  const [copyType, setCopyType] = useState<MealTypeId | null>(null);
  const [openType, setOpenType] = useState<MealTypeId | null>(null);
  const [chosenView, setView] = useState<LogView>("day");
  const [searchOpen, setSearchOpen] = useState(false);

  const dayData = log[selectedDate];
  const meals = dayData?.meals || [];
  const groups = groupByMealType(meals);

  const logBytes = useMemo(() => estimateLogBytes(log), [log]);
  const daysWithMeals = useMemo(
    () => Object.values(log).filter((d) => (d?.meals?.length ?? 0) > 0).length,
    [log],
  );
  // Пошук і тренди без записів були контролами без предмета (redesign
  // v3.2, 17): показуються від тижня днів із записами.
  const hasHistory = daysWithMeals >= HISTORY_FROM_DAYS;
  // «Повернути» може забрати сьомий день, а з ним і сегмент «Середні».
  const view = chosenView === "averages" && !hasHistory ? "day" : chosenView;
  const logSizeWarn = logBytes > 350_000;

  function shiftDate(delta: number) {
    setSelectedDate(addDaysISODate(selectedDate, delta));
  }

  const step = view === "week" ? 7 : 1;
  const weekStart = deviceWeekStartKey(toDate(selectedDate));
  const weekLabel = [weekStart, addDaysISODate(weekStart, 6)]
    .map((key) => formatDayMonth(toDate(key)))
    .join(" – ");

  const previousDayIso = addDaysISODate(selectedDate, -1);
  const hasPreviousDayMeals = (log[previousDayIso]?.meals?.length || 0) > 0;

  return (
    <>
      <div className="flex flex-col gap-5">
        <Segmented
          layout="bar"
          semantics="filter"
          ariaLabel={t.viewsAria}
          items={[
            { value: "day", label: t.day },
            { value: "week", label: t.week },
            ...(hasHistory
              ? [{ value: "averages" as const, label: t.averages }]
              : []),
          ]}
          value={view}
          onChange={setView}
        />

        {view !== "averages" && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => shiftDate(-step)}
              aria-label={view === "week" ? t.prevWeek : t.prevDay}
              className="-ml-3"
            >
              <Icon name="chevron-left" size="md" aria-hidden />
            </Button>
            <p className="text-style-body font-semibold text-text first-letter:uppercase">
              {view === "week" ? weekLabel : formatDate(selectedDate)}
            </p>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => shiftDate(step)}
              aria-label={view === "week" ? t.nextWeek : t.nextDay}
            >
              <Icon name="chevron-right" size="md" aria-hidden />
            </Button>
            {hasHistory && view === "day" && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={() => setSearchOpen((v) => !v)}
                aria-expanded={searchOpen}
                aria-label={searchOpen ? t.searchClose : t.searchOpen}
                className="-mr-3 ml-auto"
              >
                <Icon
                  name={searchOpen ? "close" : "search"}
                  size="md"
                  aria-hidden
                />
              </Button>
            )}
          </div>
        )}

        {view === "week" && (
          <LogCardWeeklyTable
            log={log}
            selectedDate={selectedDate}
            onPickDay={(date) => {
              setSelectedDate(date);
              setView("day");
            }}
          />
        )}

        {view === "averages" && (
          <LogCardAnalytics
            confirmations={confirmations}
            log={log}
            selectedDate={selectedDate}
          />
        )}

        {view === "day" && (
          <>
            {hasHistory && searchOpen && (
              <LogCardSearch
                log={log}
                setSelectedDate={(date) => {
                  setSelectedDate(date);
                  setSearchOpen(false);
                }}
                onAddMealFromSearch={onAddMealFromSearch}
              />
            )}

            {/* Лише для порожнього дня: над заповненим днем копія вчорашнього
            подвоїла б записи і відсувала б сам список униз. */}
            {typeof onDuplicateYesterday === "function" &&
              meals.length === 0 &&
              hasPreviousDayMeals && (
                <button
                  type="button"
                  onClick={() => setDuplicateConfirm(true)}
                  className="w-full h-11 touch-target rounded-lg border border-border-strong px-3 text-style-label font-semibold text-text hover:bg-line/40 focus-ring"
                >
                  {/* Підпис бере той самий `formatDate`, що й заголовок вище:
                він уміє «Вчора» / «Сьогодні» і лише для дальших дат падає
                в `ДД.ММ.РРРР`. Раніше тут стояв сирий `previousDayIso`
                (`2026-09-11`) — і це впадало в око саме тому, що поруч, за
                60 рядків вище, та сама дата вже показана по-людськи
                (знахідка PR-N6, аудит 2026-09-13). */}
                  Скопіювати з попереднього дня ({formatDate(previousDayIso)})
                </button>
              )}

            {meals.length === 0 && (
              <ModuleEmptyState
                module="nutrition"
                variant="compact"
                title={messages.nutrition.journalEmpty.title}
                {...(selectedDate === todayISODate() && {
                  description: messages.nutrition.journalEmpty.description,
                })}
              />
            )}
            <DayLogSheet
              groups={groups}
              meals={meals}
              selectedDate={selectedDate}
              onAddMeal={onAddMeal}
              onOpenMealType={setOpenType}
              onRemoveMeal={onRemoveMeal}
              onEditMeal={onEditMeal}
            />

            {meals.length > 0 && selectedDate <= todayISODate() && (
              <div>
                <ChoiceCheckbox
                  label={copy.toggle}
                  description={copy.note}
                  className="px-0"
                  checked={isConfirmed(confirmations, selectedDate, meals)}
                  onChange={(checked) => {
                    const next = saveConfirmation(selectedDate, meals, checked);
                    setFailedDates((previous) => {
                      if (previous.has(selectedDate) === !next) return previous;
                      const updated = new Set(previous);
                      if (next) updated.delete(selectedDate);
                      else updated.add(selectedDate);
                      return updated;
                    });
                    if (next) setConfirmations(next);
                  }}
                />
                {failedDates.has(selectedDate) && (
                  <p role="alert">{copy.error}</p>
                )}
              </div>
            )}
            <MealMomentLine date={selectedDate} />

            {logSizeWarn && (
              <div className="border-y border-line py-2 text-style-label text-text">
                Журнал великий (~{Math.round(logBytes / 1024)} КБ).{" "}
                <button
                  type="button"
                  className="underline font-semibold"
                  onClick={() => setTrimConfirm(true)}
                >
                  Залишити лише останні 365 днів
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <MealTypeSheet
        onAddMeal={onAddMeal}
        mealType={openType}
        date={selectedDate}
        meals={openType ? (groups[openType] ?? []) : []}
        onClose={() => setOpenType(null)}
        onEditMeal={(date, meal) => {
          setOpenType(null);
          onEditMeal?.(date, meal);
        }}
        onRemoveMeal={(date, meal) => {
          if (openType && (groups[openType] ?? []).length <= 1)
            setOpenType(null);
          onRemoveMeal?.(date, meal);
        }}
        onCopy={
          onCopyMeals
            ? () => {
                setCopyType(openType);
                setOpenType(null);
              }
            : undefined
        }
      />

      <CopyMealSheet
        key={copyType ?? "closed"}
        mealType={copyType}
        onClose={() => setCopyType(null)}
        onCopy={(date, mealType, time) => {
          if (copyType)
            onCopyMeals?.(
              (groups[copyType] ?? []).map((m) => (time ? { ...m, time } : m)),
              date,
              mealType,
            );
          setCopyType(null);
        }}
      />

      <ConfirmDialog
        open={duplicateConfirm}
        title="Скопіювати прийоми?"
        description="Скопіювати всі прийоми з попереднього дня в цей день?"
        confirmLabel="Скопіювати"
        danger={false}
        onConfirm={() => {
          setDuplicateConfirm(false);
          onDuplicateYesterday?.();
        }}
        onCancel={() => setDuplicateConfirm(false)}
      />

      <ConfirmDialog
        open={trimConfirm}
        title="Видалити стару історію?"
        description="Лишу останні 365 днів. Старіші прийоми й фото страв видаляться безповоротно."
        confirmLabel="Видалити"
        danger
        onConfirm={() => {
          setTrimConfirm(false);
          onTrimLog?.(365);
        }}
        onCancel={() => setTrimConfirm(false)}
      />
    </>
  );
}
