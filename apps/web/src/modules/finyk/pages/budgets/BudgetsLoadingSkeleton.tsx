import { Skeleton } from "@shared/components/ui/Skeleton";

/**
 * Скелет сторінки «План», поки вантажаться операції: картка плану на місяць
 * (заголовок, підказка, три поля), рядок «Підписки» і картка лімітів зі
 * смугами. Звірено зі сторінкою 2026-12-16.
 */
export function BudgetsLoadingSkeleton() {
  return (
    <div
      className="flex-1 overflow-y-auto px-5 pt-4 page-tabbar-pad space-y-3 max-w-4xl mx-auto w-full motion-safe:animate-pulse"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="space-y-3 rounded-panel bg-panel p-4">
        <Skeleton pulse={false} className="h-5 w-40" />
        <Skeleton pulse={false} className="h-3 w-4/5" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-1.5 pt-1">
            <Skeleton pulse={false} className="h-3 w-24" />
            <Skeleton pulse={false} className="h-11 w-full" />
          </div>
        ))}
      </div>
      <div className="space-y-1.5 rounded-panel bg-panel p-4">
        <Skeleton pulse={false} className="h-4 w-24" />
        <Skeleton pulse={false} className="h-3 w-16" />
      </div>
      <div className="space-y-3 rounded-panel bg-panel p-4">
        <Skeleton pulse={false} className="h-5 w-36" />
        <Skeleton pulse={false} className="h-2 w-full" />
        <Skeleton pulse={false} className="h-2 w-full" />
      </div>
    </div>
  );
}
