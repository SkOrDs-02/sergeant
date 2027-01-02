import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { openHubModule } from "@shared/lib/modules/hubNav";
import { useActiveFizrukWorkout } from "@shared/hooks/useActiveFizrukWorkout";
import {
  WORKOUT_BANNER_INSET_VAR,
  useBottomInsetVar,
} from "@shared/hooks/useBottomInsetVar";
import { messages } from "@shared/i18n/uk";
import { useFizrukSqliteReadTick } from "@fizruk/lib/sqliteReadGate";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";

/**
 * PR-Z2 (аудит 2026-09-13, хвиля 6): реальний старт тренування, не мить
 * монтування банера. `ActiveWorkoutBanner` рендериться у ДВОХ окремих
 * точках дерева — `HubHomeView` (на хабі) і `ModuleShell` (в інших
 * модулях) — тобто просте повернення на хаб під час тренування знищує
 * один інстанс компонента і монтує інший. `useState(() => Date.now())`
 * рахував відлік від цього нового монтування, тож 50-хвилинне
 * тренування показувало «1 хв» одразу після повернення на хаб. Час
 * тепер береться з `workout.startedAt` у теплому SQLite-кеші фізрука —
 * джерело незалежне від того, який саме інстанс банера зараз живий.
 *
 * Читання кешу під час рендера лишається чистим — `Date.parse` на вже
 * відомому рядку детермінований. Один нечистий момент, який лишився,
 * `Date.now()`, живе лише у двох санкціонованих місцях: лінивому
 * ініціалізаторі `useState` (виконується рівно раз, на монтування) і
 * колбеку `setInterval` (поза фазою рендера) — обидва не підпадають під
 * `react-hooks/purity`.
 */
function findWorkoutStartedAtMs(activeId: string): number | null {
  const match = getCachedFizrukSqliteState().workouts.find(
    (workout) => workout.id === activeId,
  );
  if (!match) return null;
  const ms = Date.parse(match.startedAt);
  return Number.isFinite(ms) ? ms : null;
}

function computeElapsedMinutes(nowMs: number, startMs: number): number {
  return Math.max(0, Math.floor((nowMs - startMs) / 60_000));
}

function ActiveWorkoutBannerTimer({ activeId }: { activeId: string }) {
  // Підписка на тік — щоб компонент перерендерився щойно теплий кеш
  // фізрука оновиться (наприклад, після sync-пулу). Саме значення тіку
  // не потрібне: `findWorkoutStartedAtMs` нижче читає кеш напряму на
  // кожен рендер, тож перерендер сам підтягує свіжий `startedAt`.
  useFizrukSqliteReadTick();
  // Доки кеш ще не прогрітий (або зовсім не має цього запису — теоретично
  // неможливо для валідного `activeId`, але типобезпечніше мати фолбек),
  // тимчасово рахуємо від моменту монтування; тік вище сам перерахує це
  // щойно `startedAt` стане відомим.
  const [fallbackStartMs] = useState(() => Date.now());
  const startMs = findWorkoutStartedAtMs(activeId) ?? fallbackStartMs;

  const [nowMs, setNowMs] = useState(() => Date.now());
  const bannerRef = useRef<HTMLDivElement>(null);
  useBottomInsetVar(bannerRef, WORKOUT_BANNER_INSET_VAR);

  // Після «Назад» дані тренування іноді приходять уже після повернення
  // фокуса. Рядок звузив видиму область. Показуємо дію без зміни фокуса.
  useLayoutEffect(() => {
    const row = bannerRef.current;
    if (!row) return;
    const reveal = () => {
      const target = document.activeElement;
      if (
        !(target instanceof HTMLElement) ||
        target === document.body ||
        !row.parentElement?.contains(target) ||
        row.contains(target) ||
        target.closest('nav, dialog, [role="dialog"]')
      )
        return;
      const rect = target.getBoundingClientRect();
      const top = row.getBoundingClientRect().top;
      if (rect.bottom > top && rect.top < window.innerHeight)
        target.scrollIntoView({ block: "nearest", behavior: "instant" });
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => clearInterval(id);
  }, []);

  const elapsedMin = computeElapsedMinutes(nowMs, startMs);

  const label =
    elapsedMin > 0 ? `Тренування · ${elapsedMin} хв` : "Тренування триває";

  return (
    <div
      ref={bannerRef}
      className="mx-auto w-full max-w-lg shrink-0 bg-bg px-4 py-2"
      aria-live="polite"
    >
      <button
        type="button"
        onClick={() => openHubModule("fizruk", `#workout/${activeId}`)}
        className="flex w-full min-h-12 items-center rounded-lg border border-control bg-panel px-4 py-1.5 text-start text-text hover:bg-panelHi transition-colors focus-ring"
        aria-label={messages.fizruk.returnToActiveWorkout}
      >
        <span className="min-w-0 text-style-label">{label}</span>
      </button>
    </div>
  );
}

/**
 * Повернення до сесії окремим рядком перед видимим нижнім меню.
 *
 * Fizruk remembers the open workout in `fizruk_active_workout_id_v1`. If
 * the user navigates to the Hub (or another module) mid-set, the workout
 * is still "live" but the user has to manually open Fizruk → Workouts →
 * find the highlighted row to get back. That's three taps for an action
 * that should be one — and it's especially easy to lose the thread when
 * the user jumps to Finyk to log the protein shake they just bought.
 *
 * This banner renders in the Hub shell (outside of any module) whenever
 * an active workout id is persisted. One tap opens Fizruk and deep-links
 * to the Workouts page via the existing cross-module nav bus.
 *
 * Returns null when there's no active workout, or when `hidden` is true
 * (e.g. during the FTUX session where any extra CTA crowds the splash).
 */
export function ActiveWorkoutBanner({
  hidden = false,
  onVisibleChange,
}: {
  hidden?: boolean;
  onVisibleChange?: (id: string | null) => void;
}) {
  const workoutId = useActiveFizrukWorkout();
  const activeId = hidden ? null : workoutId;

  // Нижнє меню демонтує рядок на час відкритої клавіатури.
  useLayoutEffect(() => {
    if (!onVisibleChange || !activeId) return;
    onVisibleChange(activeId);
    return () => onVisibleChange(null);
  }, [activeId, onVisibleChange]);

  if (!activeId) return null;

  return <ActiveWorkoutBannerTimer key={activeId} activeId={activeId} />;
}
