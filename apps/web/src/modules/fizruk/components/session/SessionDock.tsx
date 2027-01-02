/**
 * Last validated: 2026-09-11
 * Status: Active
 */
import { useRef, type ReactNode } from "react";
import { formatRestClock } from "@sergeant/fizruk-domain";
import { useVisualKeyboardInset } from "@sergeant/shared";
import {
  SESSION_DOCK_INSET_VAR,
  useBottomInsetVar,
} from "@shared/hooks/useBottomInsetVar";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";
import { cn } from "@shared/lib/ui/cn";
import type { RestTimerState } from "../../hooks/useFizrukRestSound";

export interface SessionDockProps {
  restTimer: RestTimerState | null;
  onSkipRest: () => void;
  onAdjustRest: (seconds: number) => void;
  /** Підпис під відліком: «далі підхід 3» / «далі: Присідання». */
  restHint?: string | null | undefined;
  /**
   * Підпис під відліком веде на наступну вправу (всі підходи зроблені):
   * `ariaLabel` — «Далі: <назва>», `onClick` — перехід.
   */
  restNext?: { ariaLabel: string; onClick: () => void } | null | undefined;
  /** Дії у спокої — «+ Вправа», «⏱», мікрофон або смуга вибору суперсету. */
  children: ReactNode;
}

/**
 * Докована нижня панель сесії замість таб-бару модуля. Два стани від даних
 * (спека `fizruk-active-session.md`, рішення 3): у спокої — дії, під час
 * відпочинку — таймер із −15 / +15 / «Пропустити». Пігулка над таб-баром
 * (`RestTimerOverlay`) у сесії схована, але лишається змонтованою — вона
 * єдине джерело озвучення «відпочинок почався / завершено».
 *
 * Під софт-клавіатурою панель ховається: `position: fixed` над клавіатурою
 * на iOS їде разом із visual viewport (див. `apps/web/AGENTS.md`), а поля
 * вводу тоді й так у фокусі — дії панелі в цей момент не потрібні.
 */
export function SessionDock({
  restTimer,
  onSkipRest,
  onAdjustRest,
  restHint,
  restNext,
  children,
}: SessionDockProps) {
  const rt = messages.fizruk.restTimer;
  const kbInset = useVisualKeyboardInset(true);
  const dockRef = useRef<HTMLDivElement | null>(null);
  // Під клавіатурою панель з'їжджає за екран і смуги не займає.
  useBottomInsetVar(dockRef, SESSION_DOCK_INSET_VAR, kbInset === 0);
  const resting = restTimer != null;
  const pct =
    resting && restTimer.total > 0 ? restTimer.remaining / restTimer.total : 0;

  return (
    <div
      ref={dockRef}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t bg-panel transition-transform",
        "border-line",
        kbInset > 0 && "translate-y-full pointer-events-none",
      )}
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      data-testid={resting ? "rest-timer" : "session-dock"}
    >
      <div
        className={cn(
          "mx-auto flex max-w-xl items-center gap-2 px-3",
          resting ? "min-h-[72px] flex-wrap py-2" : "h-[72px]",
        )}
      >
        {resting ? (
          <>
            <div
              className="flex min-w-0 grow basis-[9rem] items-center gap-3"
              role="timer"
              aria-label={rt.ariaLabel}
            >
              <span
                aria-hidden
                className="h-[5px] w-10 shrink-0 overflow-hidden rounded-[3px] bg-line"
              >
                <span
                  className="block h-full rounded-[3px] bg-chart-fizruk transition-[width] duration-base"
                  style={{ width: `${pct * 100}%` }}
                />
              </span>
              {restNext ? (
                // Відпочинок після останнього підходу: підпис дока показує
                // наступну вправу, і це кнопка переходу, а не просто текст.
                <button
                  type="button"
                  className="focus-ring flex min-h-[44px] min-w-0 items-center gap-1 rounded-lg text-left hover:bg-panelHi"
                  aria-label={restNext.ariaLabel}
                  onClick={restNext.onClick}
                >
                  <span className="min-w-0">
                    <span className="block text-style-title font-bold leading-tight tracking-tight tabular-nums text-text">
                      {formatRestClock(restTimer.remaining)}
                    </span>
                    <span className="block truncate text-style-caption text-subtle">
                      {restHint}
                    </span>
                  </span>
                  <Icon name="chevron-right" size="md" aria-hidden />
                </button>
              ) : (
                <div className="min-w-0">
                  <div
                    className={cn(
                      "text-style-title font-bold leading-tight tracking-tight tabular-nums",
                      "text-text",
                    )}
                  >
                    {formatRestClock(restTimer.remaining)}
                  </div>
                  <div className="truncate text-style-caption text-subtle">
                    {restHint || rt.restingPrefix}
                  </div>
                </div>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {[-15, 15].map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  className="focus-ring h-[44px] w-[44px] shrink-0 rounded-lg border border-control text-style-label font-semibold tabular-nums text-text hover:bg-panelHi"
                  onClick={() => onAdjustRest(seconds)}
                  aria-label={`${seconds > 0 ? rt.add : rt.subtract} ${Math.abs(seconds)} ${rt.secondsSuffix}`}
                >
                  {seconds > 0 ? "+" : "−"}
                  {Math.abs(seconds)}
                </button>
              ))}
              <button
                type="button"
                className="focus-ring h-11 shrink-0 rounded-lg px-3 text-style-label font-semibold text-danger-strong dark:text-danger hover:bg-danger/10"
                onClick={onSkipRest}
              >
                {rt.skip}
              </button>
            </div>
          </>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
