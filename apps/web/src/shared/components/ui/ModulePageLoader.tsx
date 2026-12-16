import { memo, type ReactNode } from "react";
import type { ModuleAccent } from "@sergeant/design-tokens";
import { cn } from "@shared/lib/ui/cn";
import { Skeleton, SKELETON_FILL } from "./Skeleton";
import { messages } from "@shared/i18n/uk";

type ModuleType = ModuleAccent | "generic";

interface ModulePageLoaderProps {
  module?: ModuleType;
  className?: string;
  /**
   * Малювати шапку модуля й нижній навбар. Так на рівні маршруту
   * (`modules/<id>/route.tsx`): там `ModuleShell` ще без шапки й навбару,
   * їх рендерить сам застосунок модуля, який і вантажиться. Без прапорця
   * (перемикання сторінок усередині модуля, `FinykApp`, `FizrukRouter`)
   * шапка й навбар уже справжні, тож скелет малює лише вміст сторінки.
   */
  withChrome?: boolean;
}

/**
 * Скелет сторінки модуля в мові H (redesign v3).
 *
 * На рівні маршруту (`withChrome`) повторює перший екран модуля: шапку
 * («⌂ Назва ⌄» і кнопка праворуч), заголовок «Огляд», картки огляду саме
 * цього модуля і навбар з тією ж кількістю вкладок. Без `withChrome` це
 * заголовок сторінки і три нейтральні картки: сторінка всередині модуля
 * може бути будь-якою з вкладок, і вгадувати її форму не варто.
 *
 * Звірено зі скріншотами оглядів 2026-12-16 (Pixel 7). Змінюєш перший
 * екран модуля, звір і цей скелет.
 *
 * Один `animate-pulse` на контейнері (бюджет анімацій, як у `PageLoader`).
 */
export const ModulePageLoader = memo(function ModulePageLoader({
  module = "generic",
  className,
  withChrome = false,
}: ModulePageLoaderProps) {
  const body =
    withChrome && module !== "generic" ? OVERVIEWS[module] : <GenericBody />;
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col motion-safe:animate-pulse",
        withChrome && "safe-area-pt",
        className,
      )}
      role="status"
      aria-busy="true"
      aria-label={messages.status.loading}
    >
      {withChrome && <HeaderSkeleton />}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden px-5 pt-4 pb-4",
          withChrome ? "gap-7" : "gap-3",
        )}
      >
        <Block className="h-8 w-28" />
        {body}
      </div>
      {withChrome && module !== "generic" && (
        <NavSkeleton tabs={NAV_TABS[module]} />
      )}
    </div>
  );
});

function Block({ className }: { className?: string }) {
  return <Skeleton pulse={false} className={className} />;
}

/** Картка: панель модуля з рядками всередині, як справжні картки огляду. */
function Card({
  className,
  tint,
  children,
}: {
  className?: string;
  tint?: ModuleAccent;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "space-y-3 rounded-panel p-4",
        tint ? TINTED_CARD[tint] : "bg-panel",
        className,
      )}
      aria-hidden="true"
    >
      {children}
    </div>
  );
}

const TINTED_CARD: Record<ModuleAccent, string> = {
  finyk: "bg-finyk/10",
  fizruk: "bg-fizruk/10",
  routine: "bg-routine/10",
  nutrition: "bg-nutrition/10",
};

function HeaderSkeleton() {
  return (
    <div
      className="flex min-h-[68px] items-center gap-2 px-3 py-2"
      aria-hidden="true"
    >
      <div className={cn("h-6 w-6 rounded-mark", SKELETON_FILL)} />
      <div className={cn("h-6 w-24 rounded-mark", SKELETON_FILL)} />
      <div className="flex-1" />
      <div className={cn("h-6 w-6 rounded-mark", SKELETON_FILL)} />
    </div>
  );
}

function NavSkeleton({ tabs }: { tabs: number }) {
  return (
    <div className="bottom-nav-shell" aria-hidden="true">
      <div
        className="grid min-h-[60px] items-center pointer-coarse:min-h-[64px]"
        style={{ gridTemplateColumns: `repeat(${tabs}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: tabs }, (_, i) => (
          <div key={i} className="flex flex-col items-center gap-1.5">
            <div className={cn("h-5 w-5 rounded-mark", SKELETON_FILL)} />
            <div className={cn("h-2.5 w-10 rounded-mark", SKELETON_FILL)} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Кількість вкладок у `ModuleBottomNav` кожного модуля. */
const NAV_TABS: Record<ModuleAccent, number> = {
  finyk: 5,
  fizruk: 4,
  routine: 3,
  nutrition: 4,
};

function GenericBody() {
  return (
    <>
      <Card>
        <Block className="h-3 w-1/3" />
        <Block className="h-6 w-1/2" />
        <Block className="h-3 w-2/3" />
      </Card>
      <Card className="h-24" />
      <Card className="h-24" />
    </>
  );
}

/** Фінік: план дня з графіком, капітал, «Сьогодні» з операціями. */
function FinykOverview() {
  return (
    <>
      <Card tint="finyk">
        <Block className="h-3 w-20" />
        <Block className="h-7 w-3/4" />
        <Block className="h-9 w-28" />
        <Block className="h-14 w-full" />
        <Block className="h-3 w-1/2" />
      </Card>
      <Card className="space-y-2">
        <Block className="h-3.5 w-24" />
        <Block className="h-3 w-40" />
      </Card>
      <Card>
        <div className="flex justify-between">
          <Block className="h-5 w-24" />
          <Block className="h-4 w-20" />
        </div>
        <Block className="h-3 w-2/3" />
        <Block className="h-4 w-1/3" />
      </Card>
    </>
  );
}

/** Фізрук: картка «сьогодні» з кнопкою старту і двома дрібнішими. */
function FizrukOverview() {
  return (
    <Card>
      <Block className="h-3.5 w-32" />
      <Block className="h-6 w-3/4" />
      <Block className="h-3.5 w-1/2" />
      <Block className="h-11 w-full" />
      <div className="grid grid-cols-2 gap-2">
        <Block className="h-11" />
        <Block className="h-11" />
      </div>
    </Card>
  );
}

/** Рутина: зведення звичок дня і список звичок з кружком відмітки. */
function RoutineOverview() {
  return (
    <>
      <Card tint="routine">
        <Block className="h-3 w-32" />
        <Block className="h-8 w-20" />
        <Block className="h-3 w-28" />
      </Card>
      <Block className="ml-auto h-4 w-24" />
      <Block className="h-3.5 w-24" />
      <div className="divide-y divide-line">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3 py-3">
            <div className="flex-1 space-y-1.5">
              <Block className="h-4 w-28" />
              <Block className="h-3 w-16" />
            </div>
            <div className={cn("h-6 w-6 rounded-lg", SKELETON_FILL)} />
          </div>
        ))}
      </div>
    </>
  );
}

/** Їжа: прийоми за сьогодні, адаптивна ціль, тиждень ккал, вода. */
function NutritionOverview() {
  return (
    <>
      <Card tint="nutrition">
        <Block className="h-3 w-40" />
        <Block className="h-9 w-28" />
        <Block className="h-9 w-40" />
      </Card>
      <div className="flex items-center gap-3 py-1">
        <div className="flex-1 space-y-1.5">
          <Block className="h-4 w-32" />
          <Block className="h-3 w-4/5" />
        </div>
        <Block className="h-10 w-20" />
      </div>
      <Card>
        <div className="flex justify-between">
          <Block className="h-5 w-32" />
          <Block className="h-4 w-14" />
        </div>
        <Block className="h-16 w-full" />
      </Card>
      <Card>
        <Block className="h-5 w-20" />
        <Block className="h-10 w-full" />
      </Card>
    </>
  );
}

/**
 * Картки огляду модуля без шапки й заголовка: для сторінки «Огляд», поки
 * вантажаться її дані (заголовок сторінка малює сама). Той самий набір,
 * що й у `ModulePageLoader withChrome`, тож перехід маршрут → дані → вміст
 * не перебудовує форму.
 */
export function ModuleOverviewSkeleton({
  module,
  className,
  label = messages.status.loading,
}: {
  module: ModuleAccent;
  className?: string;
  /** Підпис для скрінрідера, якщо сторінка має власний. */
  label?: string;
}) {
  return (
    <div
      className={cn("flex flex-col gap-7 motion-safe:animate-pulse", className)}
      role="status"
      aria-busy="true"
      aria-label={label}
    >
      {OVERVIEWS[module]}
    </div>
  );
}

const OVERVIEWS: Record<ModuleAccent, ReactNode> = {
  finyk: <FinykOverview />,
  fizruk: <FizrukOverview />,
  routine: <RoutineOverview />,
  nutrition: <NutritionOverview />,
};
