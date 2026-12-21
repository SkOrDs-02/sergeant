/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { Input } from "@shared/components/ui/Input";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { focusFallbackProps } from "@shared/lib/ui/focusFallback";
import { EmptyState, ModuleEmptyState } from "@shared/components/ui/EmptyState";
import { RoutineEmptyGate } from "../RoutineEmptyGate";
import { messages } from "@shared/i18n/uk";
import { sortHabitsByOrder } from "../../lib/habitOrder";
import {
  loadRoutineState,
  moveHabitInOrder,
  setHabitArchived,
  setHabitOrder,
} from "../../lib/routineStorage";
import { HABITS_FOCUS_FALLBACK } from "./focusFallback";
import { HabitListItem } from "./HabitListItem";
import type {
  Habit,
  PendingHabitDeletion,
  RoutineState,
} from "../../lib/types";

/** Поріг рецензента, погоджений власником (spec v3.2, Р: 10 звичок). */
export const SEARCH_FROM_HABITS = 10;

export interface ActiveHabitsSectionProps {
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  editingId: string | null;
  onEdit: (habit: Habit) => void;
  onCancelEditIf: (id: string) => void;
  onOpenDetails: (id: string) => void;
  onCreateHabit: () => void;
  onRequestDelete: (pending: PendingHabitDeletion) => void;
}

export function ActiveHabitsSection({
  routine,
  setRoutine,
  editingId,
  onEdit,
  onCancelEditIf,
  onOpenDetails,
  onCreateHabit,
  onRequestDelete,
}: ActiveHabitsSectionProps) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [habitListQuery, setHabitListQuery] = useState("");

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

  const activeCount = routine.habits.filter((h) => !h.archived).length;
  const hasActive = activeCount > 0;

  return (
    <Card as="section" padding="md" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading
          as="h2"
          size="lg"
          tabIndex={-1}
          className="focus-ring rounded-md"
          {...focusFallbackProps(HABITS_FOCUS_FALLBACK)}
        >
          Активні звички
        </SectionHeading>
        {hasActive && (
          <Button variant="outline" onClick={onCreateHabit}>
            Додати звичку
          </Button>
        )}
      </div>
      {/* Пошук лише від 10 звичок (redesign v3.2, 12): на чотирьох рядках
          він нічого не шукає. Запит лишається видимим, щоб його можна було
          стерти. */}
      {(activeCount >= SEARCH_FROM_HABITS || habitListQuery !== "") && (
        <>
          <Input
            className="routine-touch-field w-full max-w-md"
            {...searchFieldProps("habit-list-search")}
            placeholder="Пошук у списку звичок"
            value={habitListQuery}
            onChange={(e) => setHabitListQuery(e.target.value)}
            aria-label="Пошук звичок у списку"
          />
          <p className="sr-only" aria-live="polite">
            Порядок у списку можна змінити перетягуванням або кнопками вгору
            вниз.
          </p>
        </>
      )}
      {!hasActive && (
        // Поки читання локальної бази не дало першого рішення, а далі поки
        // копія не наздогнала акаунт (data-59/60, FULL-20261126-ROUTINE-6),
        // замість порожнього стану стан завантаження.
        <RoutineEmptyGate>
          <ModuleEmptyState
            module="routine"
            title={messages.routine.emptyHabits}
            description={messages.routine.emptyHabitsDescription}
            onAction={onCreateHabit}
            actionLabel={messages.routine.newHabit}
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
      <ul className="space-y-3">
        {filteredActiveHabits.map((h) => (
          <HabitListItem
            key={h.id}
            habit={h}
            editing={editingId === h.id}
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
            onOpenDetails={() => onOpenDetails(h.id)}
            onStartEdit={() => onEdit(h)}
            onArchive={() => {
              setRoutine(setHabitArchived(loadRoutineState(), h.id, true));
              onCancelEditIf(h.id);
            }}
            onRequestDelete={() =>
              onRequestDelete({ id: h.id, name: h.name, archived: false })
            }
          />
        ))}
      </ul>
    </Card>
  );
}
