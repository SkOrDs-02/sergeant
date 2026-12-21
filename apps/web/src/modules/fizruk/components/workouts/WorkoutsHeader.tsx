import { pluralExercises } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { coreMessages } from "@shared/i18n/uk.core";
import type { Workout } from "@sergeant/fizruk-domain";
import type { WorkoutsView } from "../../pages/Workouts.types";

export interface WorkoutsHeaderProps {
  view: WorkoutsView;
  activeWorkout: Workout | null;
  finishedCount: number;
  readFailed?: boolean;
  onBack: () => void;
  onAddCatalog: () => void;
  /**
   * Чи належить поточний вигляд власному МАРШРУТУ (`/fizruk/catalog`,
   * `/fizruk/templates`). На таких екранах вихід малює шапка модуля
   * (`FizrukHeader` контекстний back), і друга стрілка тут була б дублем —
   * саме її бачили поруч із парою «Назад»/«На хаб» (PR-Z7).
   *
   * Коли вигляд перемикається ВСЕРЕДИНІ вкладки (`section` не задано),
   * стрілка тут — єдиний вихід, бо маршрут не змінювався і контекстного
   * back у шапки немає. Тому прапорець, а не безумовне зняття.
   */
  routeOwnsBack?: boolean | undefined;
}

/**
 * Top header bar for the Workouts page. Renders a back-to-home button
 * for non-home subviews, the contextual title + subtitle, and the
 * "+ Додати" action which is only visible while the catalog is
 * focused.
 */
export function WorkoutsHeader({
  view,
  activeWorkout,
  finishedCount,
  readFailed,
  onBack,
  onAddCatalog,
  routeOwnsBack = false,
}: WorkoutsHeaderProps) {
  const title =
    view === "catalog"
      ? "Каталог вправ"
      : view === "templates"
        ? "Шаблони"
        : view === "log"
          ? activeWorkout && !activeWorkout.endedAt
            ? "Активне тренування"
            : "Журнал"
          : "Тренування";

  // bv-first-pull-gaps: поки копія ще не наздогнала акаунт, «Тренувань
  // ще немає» неправда: журнал просто ще їде з хмари.
  const firstPullPhase = useFirstCloudPullPhase();
  const emptySubtitle =
    firstPullPhase === "loading"
      ? coreMessages.firstCloudPull.loadingTitle
      : firstPullPhase === "failed"
        ? coreMessages.firstCloudPull.failedTitle
        : "Тренувань ще немає";
  const homeSubtitle =
    activeWorkout && !activeWorkout.endedAt
      ? `Активне · ${(activeWorkout.items || []).length} ${pluralExercises(
          (activeWorkout.items || []).length,
        )}`
      : finishedCount > 0
        ? `Завершено: ${finishedCount}`
        : emptySubtitle;

  return (
    <div className="flex items-center gap-3 mb-3">
      {view !== "home" && !routeOwnsBack ? (
        <button
          type="button"
          className="w-9 h-9 pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px] -ml-1 rounded-lg flex items-center justify-center text-text hover:bg-panelHi focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
          onClick={onBack}
          aria-label="Повернутись до тренувань"
        >
          <Icon name="chevron-left" size="sm" />
        </button>
      ) : null}
      <div className="flex-1">
        <h1 className="text-style-headline text-text">{title}</h1>
        {view === "home" && !readFailed ? (
          <p className="text-style-caption text-subtle mt-0.5">
            {homeSubtitle}
          </p>
        ) : null}
      </div>
      {view === "catalog" ? (
        <Button
          variant="solid"
          tone="neutral"

          size="sm"
          className="h-9 px-4"
          onClick={onAddCatalog}
          aria-label="Додати вправу в каталог"
        >
          + Додати
        </Button>
      ) : null}
    </div>
  );
}
