/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Icon } from "@shared/components/ui/Icon";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { cn } from "@shared/lib/ui/cn";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { focusFallbackProps } from "@shared/lib/ui/focusFallback";
import { EmptyState, ModuleEmptyState } from "@shared/components/ui/EmptyState";
import { RoutineEmptyGate } from "../RoutineEmptyGate";
import { messages } from "@shared/i18n/uk";
import { routinePagesMessages } from "@shared/i18n/uk.routinePages";
import {
  buildHabitRangeRows,
  dateKeyWithinHabitBounds,
  isFlexibleHabit,
  roundedCompletionCounts,
} from "@sergeant/routine-domain";
import { pluralUa } from "@sergeant/shared";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { anchoredTodayDate } from "../../lib/dayAnchor";
import { sortHabitsByOrder } from "../../lib/habitOrder";
import {
  loadRoutineState,
  moveHabitInOrder,
  setHabitOrder,
} from "../../lib/routineStorage";
import { HABITS_FOCUS_FALLBACK } from "./focusFallback";
import { HabitListItem, type HabitListScore } from "./HabitListItem";
import type { RoutineState } from "../../lib/types";

const COPY = routinePagesMessages.habits;
const RATIO = routinePagesMessages.stats.ratio;
const SCORE_DAYS = 30;

/** Поріг рецензента, погоджений власником (spec v3.2, Р: 10 звичок). */
export const SEARCH_FROM_HABITS = 10;

export interface ActiveHabitsSectionProps {
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  onOpenDetails: (id: string) => void;
  onCreateHabit: () => void;
}

export function ActiveHabitsSection({
  routine,
  setRoutine,
  onOpenDetails,
  onCreateHabit,
}: ActiveHabitsSectionProps) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [habitListQuery, setHabitListQuery] = useState("");
  const dayKey = useDeviceDayKey();

  const q = habitListQuery.trim().toLowerCase();
  const filteredActiveHabits = useMemo(() => {
    const active = sortHabitsByOrder(
      routine.habits.filter((h) => !h.archived),
      routine.habitOrder || [],
    );
    if (!q) return active;
    return active.filter((h) =>
      `${h.emoji} ${h.name}`.toLowerCase().includes(q),
    );
  }, [routine.habits, routine.habitOrder, q]);

  const hasArchived = routine.habits.some((h) => h.archived);
  const activeCount = routine.habits.filter((h) => !h.archived).length;
  const hasActive = activeCount > 0;
  const canReorder = activeCount > 1 && q === "";
  const reordering = reorderMode && canReorder;

  // Той самий рядок, що й у «Статистиці» за 30 днів: одна арифметика на дві
  // вкладки, тож числа не розходяться.
  const scores = useMemo(() => {
    const map = new Map<string, HabitListScore>();
    const byId = new Map(routine.habits.map((h) => [h.id, h]));
    for (const row of buildHabitRangeRows(
      routine.habits,
      routine.completions,
      anchoredTodayDate(),
      SCORE_DAYS,
      {
        freezePausedPast: true,
        ...(routine.skips ? { skips: routine.skips } : {}),
      },
    )) {
      const habit = byId.get(row.habitId);
      if (!habit || row.scheduled <= 0) continue;
      // Мала кількість планових днів може означати паузу або рідкий
      // розклад. Перевіряємо саме межу життя звички на початку зрізу.
      const period = dateKeyWithinHabitBounds(
        habit,
        row.cells[0]?.dateKey ?? dayKey,
      )
        ? COPY.scoreWindow.replace("{days}", String(SCORE_DAYS))
        : COPY.fromStart;
      if (isFlexibleHabit(habit)) {
        map.set(row.habitId, {
          period,
          value: `${Math.round(row.rate * 100)}%`,
        });
        continue;
      }
      const { completed, scheduled } = roundedCompletionCounts(
        row.completed,
        row.scheduled,
      );
      const ratio = RATIO.replace("{done}", String(completed)).replace(
        "{total}",
        String(scheduled),
      );
      const days = pluralUa(scheduled, {
        one: "дня",
        few: "днів",
        many: "днів",
      });
      map.set(row.habitId, { period, value: `${ratio} ${days}` });
    }
    return map;
  }, [routine.habits, routine.completions, routine.skips, dayKey]);

  return (
    <section className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading
            as="h2"
            size="lg"
            tabIndex={-1}
            className={cn("focus-ring rounded-md", !hasActive && "sr-only")}
            {...focusFallbackProps(HABITS_FOCUS_FALLBACK)}
          >
            {hasActive
              ? `${activeCount} ${pluralUa(activeCount, {
                  one: "звичка",
                  few: "звички",
                  many: "звичок",
                })}`
              : COPY.emptyHeading}
          </SectionHeading>
          {hasActive && (
            <Button
              variant="outline"
              onClick={onCreateHabit}
              aria-haspopup="dialog"
            >
              <Icon name="plus" size="sm" aria-hidden />
              {messages.routine.newHabit}
            </Button>
          )}
        </div>
        {reordering && (
          <p className="mt-2 text-style-label text-muted">{COPY.reorderHint}</p>
        )}
      </div>
      {/* Пошук лише від 10 звичок (redesign v3.2, 12): на чотирьох рядках
          він нічого не шукає. Запит лишається видимим, щоб його можна було
          стерти. */}
      {(activeCount >= SEARCH_FROM_HABITS || habitListQuery !== "") && (
        <Input
          className="routine-touch-field w-full max-w-md"
          {...searchFieldProps("habit-list-search")}
          placeholder="Пошук у списку звичок"
          value={habitListQuery}
          onChange={(e) => setHabitListQuery(e.target.value)}
          aria-label="Пошук звичок у списку"
        />
      )}
      {!hasActive && (
        // Поки читання локальної бази не дало першого рішення, а далі поки
        // копія не наздогнала акаунт (data-59/60, FULL-20261126-ROUTINE-6),
        // замість порожнього стану стан завантаження.
        <RoutineEmptyGate>
          <ModuleEmptyState
            module="routine"
            title={
              hasArchived
                ? messages.routine.allArchived
                : messages.routine.emptyHabits
            }
            description={
              hasArchived
                ? messages.routine.allArchivedDescription
                : messages.routine.emptyHabitsDescription
            }
            onAction={onCreateHabit}
            actionLabel={
              <>
                <Icon name="plus" size="sm" aria-hidden />
                {messages.routine.newHabit}
              </>
            }
          />
        </RoutineEmptyGate>
      )}
      {/* Порожній РЕЗУЛЬТАТ ПОШУКУ — не те саме, що порожній список. Вище
          `ModuleEmptyState` ловить лише `!hasActive` («звичок ще немає»), тож при
          непорожньому списку й запиті без збігів під полем не було нічого:
          ані пояснення, ані виходу (знахідка PR-R13 огляду 2026-09-13).
          Форма взята з такого ж випадку в цьому ж модулі —
          `RoutineCalendarPanel.tsx:391-405`: заголовок, причина і кнопка, що
          скидає саме той фільтр, який сховав список. */}
      {hasActive && filteredActiveHabits.length === 0 && (
        <EmptyState
          title="Нічого не знайшов"
          description={`Звичок за запитом «${habitListQuery.trim()}» немає.`}
          action={
            <Button
              tone="neutral"
              type="button"
              variant="outline"
              onClick={() => setHabitListQuery("")}
            >
              Скинути пошук
            </Button>
          }
        />
      )}
      <ul className="divide-y divide-line">
        {filteredActiveHabits.map((h) => (
          <HabitListItem
            key={h.id}
            habit={h}
            score={scores.get(h.id) ?? null}
            reordering={reordering}
            dragging={dragId === h.id}
            onDragStart={(e) => {
              setDragId(h.id);
              try {
                e.dataTransfer.setData("text/plain", h.id);
                e.dataTransfer.effectAllowed = "move";
              } catch {
                /* noop */
              }
            }}
            onDragEnd={() => setDragId(null)}
            onDragOver={(e) => {
              e.preventDefault();
              try {
                e.dataTransfer.dropEffect = "move";
              } catch {
                /* noop */
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              const fromId = e.dataTransfer.getData("text/plain");
              setDragId(null);
              if (!fromId || fromId === h.id) return;
              // Поза updater-ом: `setHabitOrder` пише у сховище й емітить подію.
              const s = loadRoutineState();
              const ordered = sortHabitsByOrder(
                s.habits.filter((x) => !x.archived),
                s.habitOrder || [],
              ).map((x) => x.id);
              const fi = ordered.indexOf(fromId);
              const ti = ordered.indexOf(h.id);
              if (fi < 0 || ti < 0) return;
              const next = [...ordered];
              const [row] = next.splice(fi, 1);
              if (row === undefined) return;
              next.splice(ti, 0, row);
              setRoutine(setHabitOrder(s, next));
            }}
            onMoveUp={() =>
              setRoutine(moveHabitInOrder(loadRoutineState(), h.id, -1))
            }
            onMoveDown={() =>
              setRoutine(moveHabitInOrder(loadRoutineState(), h.id, 1))
            }
            onOpen={() => onOpenDetails(h.id)}
          />
        ))}
      </ul>
      {canReorder && (
        <Button
          variant="text"
          className="-ml-2"
          aria-pressed={reordering}
          onClick={() => setReorderMode((v) => !v)}
        >
          {reordering ? COPY.reorderDone : COPY.reorder}
        </Button>
      )}
    </section>
  );
}
