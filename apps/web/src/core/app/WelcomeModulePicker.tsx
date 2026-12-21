/**
 * Phase 7 D4 — WelcomeScreen preset picker.
 *
 * Pick one or more goals from checkbox rows, or start with all modules.
 * Storage contract: this component is presentational. The host
 * (`WelcomeScreen`) owns persistence (vibePicks, onboarding-done flag,
 * analytics, navigation). Picker just bubbles the final selection up
 * via `onComplete(picks)`.
 *
 * Visual contract:
 *   - ChoiceGroup supplies accessible touch targets and selection state.
 *   - Рух на hover/press знято мовою H; вибір показується станом.
 *   - Choose one or more goals, or explicitly start with every module.
 */

import { useCallback, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { BrandLogo } from "./BrandLogo";
import { ALL_MODULES } from "../onboarding/vibePicks";
import type { DashboardModuleId } from "@sergeant/shared";
import { MODULE_LABELS } from "@shared/lib/modules/moduleLabels";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";

export interface WelcomeModulePickerProps {
  /**
   * Fired when the user taps the primary CTA. `picks` is a non-empty,
   * deduplicated, order-preserved subset of {@link ALL_MODULES}; the
   * CTA names the all-modules shortcut when no goals are selected.
   */
  onComplete: (picks: DashboardModuleId[]) => void;
  /** Returning-user escape hatch. Routes to the sign-in page. */
  onOpenAuth: () => void;
}

/**
 * Preset-first welcome surface.
 *
 * The first tap selects the intended goal. Starting with all four is explicit.
 */
export function WelcomeModulePicker({
  onComplete,
  onOpenAuth,
}: WelcomeModulePickerProps) {
  const [picks, setPicks] = useState<readonly DashboardModuleId[]>([]);

  const handleStart = useCallback(() => {
    onComplete(picks.length ? [...picks] : [...ALL_MODULES]);
  }, [picks, onComplete]);

  const copy = messages.welcomeModulePicker;

  return (
    <div className="flex flex-col items-center text-center space-y-5">
      <div className="space-y-2">
        <BrandLogo size="md" variant="inline" className="mx-auto" />
        <h2
          className={cn(
            "text-style-headline text-text outline-none",
            "focus-visible:ring-2 focus-visible:ring-focus/45 rounded-sm",
          )}
          tabIndex={-1}
        >
          {copy.heading}
        </h2>
        {/* Один приклад звʼязку між сферами (С-4 (а)): вітання більше не
            мовчить про те, що продукт бачить згори. Без чисел: перший екран
            не показує цифр до першого запису. */}
        <p
          className="text-style-body text-muted leading-relaxed text-balance max-w-xs mx-auto"
          aria-live="polite"
          data-testid="welcome-link-example"
        >
          {!picks[0]
            ? copy.subtitle
            : !picks.includes("finyk") || !picks.includes("fizruk")
              ? coreMessages.hub.firstLocalResult[picks[0]]
              : coreMessages.hub.welcomeLinkExample.replace(
                  "{phrase}",
                  coreMessages.hub.welcomeLinkExamplePhrase,
                )}
        </p>
      </div>

      <ChoiceGroup<DashboardModuleId>
        multiple
        variant="rows"
        className="w-full text-left"
        ariaLabel={copy.gridAriaLabel}
        items={ALL_MODULES.map((value) => ({
          value,
          label: MODULE_LABELS[value],
          description: copy.taglines[value],
        }))}
        value={picks}
        onChange={setPicks}
      />

      <Button
        type="button"
        onClick={handleStart}
        variant="solid"
        size="lg"
        className="w-full"
      >
        {picks.length ? copy.cta : copy.startAll}
      </Button>

      <p className="text-style-caption text-muted -mt-2">{copy.lateHint}</p>

      {/* До 2026-09-16 це був ручний `<button>` із власною фокус-рамкою і
          власним 44px-підлогою — борг дизайн-контракту онбордингу. Канон
          примітива дає і те, і те; лишились тільки візуальні оверрайди
          (суцільна панель: напівпрозора `bg-panel/60` прибрана 2026-10-01,
          A8.3 аудиту контрасту), а `h-11 min-h-[44px]`
          тримає ту саму висоту й на fine-pointer, де `Button` підлогу
          навмисно не застосовує. */}
      <Button
        type="button"
        onClick={onOpenAuth}
        variant="outline"
        size="md"
        className="w-full h-11 min-h-[44px] rounded-lg border-line bg-panel text-style-label text-text hover:bg-panelHi hover:border-control"
      >
        <span>{copy.haveAccount}</span>
      </Button>
    </div>
  );
}
