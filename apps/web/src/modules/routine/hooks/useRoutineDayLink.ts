/** @status Active */
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { parseKyivDate } from "@shared/lib/time/kyivTime";
import type { RoutineState } from "../lib/types";
import type { useRoutineTimeState } from "../useRoutineTimeState";

/** Посилання вибирає день і фокусує назву звички, без зміни відмітки. */
export function useRoutineDayLink(
  {
    deepLinkDay,
    timeMode,
    selectedDay,
  }: ReturnType<typeof useRoutineTimeState>,
  routine: RoutineState,
  clearHabitFilters: () => void,
) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const handled = useRef(false);
  const pending = useRef<{
    day: string;
    habit: string;
    previousFocus: Element | null;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(search);
    const day = params.get("routineDay");
    if (!day) {
      handled.current = false;
      return;
    }
    if (handled.current || !parseKyivDate(day)) return;
    handled.current = true;
    const habit = params.get("habit");
    pending.current = habit
      ? { day, habit, previousFocus: document.activeElement }
      : null;
    if (habit) clearHabitFilters();
    deepLinkDay(day);
    params.delete("routineDay");
    params.delete("habit");
    const qs = params.toString();
    void navigate(
      { pathname, search: qs ? `?${qs}` : "", hash },
      { replace: true },
    );
  }, [pathname, search, hash, navigate, deepLinkDay, clearHabitFilters]);

  useEffect(() => {
    const target = pending.current;
    if (!target || new URLSearchParams(search).has("routineDay")) return;
    // Не забирати фокус після переходу до іншого дня або форми,
    // якщо потрібна звичка зʼявилася пізніше під час синхронізації.
    const active = document.activeElement;
    const busy =
      active &&
      active !== document.body &&
      (active !== target.previousFocus ||
        active.closest(
          'input,textarea,select,[contenteditable="true"],[role="textbox"],dialog,[role="dialog"],[role="alertdialog"]',
        ));
    if (
      pathname !== "/routine" ||
      timeMode !== "day" ||
      selectedDay !== target.day ||
      busy
    ) {
      pending.current = null;
      return;
    }
    if (!routine.habits.some((h) => h.id === target.habit && !h.archived))
      return;
    const row = Array.from(
      document.querySelectorAll<HTMLElement>("[data-routine-habit]"),
    ).find(
      (el) =>
        el.dataset["routineHabit"] === target.habit &&
        el.dataset["routineDate"] === target.day,
    );
    if (!row) return;
    pending.current = null;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: "center" });
  }, [pathname, search, timeMode, selectedDay, routine]);
}
