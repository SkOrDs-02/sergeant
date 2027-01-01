/**
 * Hero block for the Hub Dashboard (T1 decomposition).
 *
 * До першого запису тут лише перші справи (`FirstActionHeroCard`), після
 * нього купа «Зараз». SoftAuth hero знято
 * 2026-11-17: його текст несе `LocalOnlyDataBanner`.
 */

import type { FirstSavedRecord } from "../onboarding/firstRecord";
import { FirstActionHeroCard } from "../onboarding/FirstActionSheet";
import {
  ChecklistNowRows,
  type ChecklistNowProps,
} from "./now/ChecklistNowRows";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { coreMessages } from "@shared/i18n/uk.core";
import { NewcomerTimelineCard } from "./NewcomerTimelineCard";
import { isNewcomerTimelineVisible } from "./newcomerTimeline";
import { useNewcomerLinkProgress } from "./useNewcomerLinkProgress";
import {
  getFinykBankHistoryStart,
  getMonoFirstConnectedAt,
} from "@finyk/lib/bankHistory";
import { BankHistoryFactsCard } from "./BankHistoryFactsCard";
import { StreakMilestoneTracker } from "./dashboard/dashboardCards";
import type { useOnboardingState } from "../onboarding/useOnboardingState";

export interface HubHeroBlockProps {
  hasRealEntry: boolean;
  onboardingState: ReturnType<typeof useOnboardingState>;
  onRecord?: ((entry: FirstSavedRecord) => void) | undefined;
  /** Незроблені кроки онбордингу (рядки «Зараз»). */
  checklist?: ChecklistNowProps | undefined;
  activeModules: readonly string[];
  /** Людина увійшла (Monobank і звіт тижня — лише з акаунтом). */
  signedIn: boolean;
  /**
   * Триває перший тиждень акаунта (`isWithinChecklistWindow`): після
   * першого запису картка «Що зʼявиться і коли» живе лише тоді (В-1 → (Б)).
   * Факти банку мають власне вікно від підключення Monobank (В-2 → (Б)).
   */
  inFirstWeek: boolean;
  /**
   * Вісь дії (спека `hub-action-axis.md`): hero-слот займає купа «Зараз»
   * (`NowPile`), щойно є перший запис.
   */
  nowPile: React.ReactNode;
}

export function HubHeroBlock({
  hasRealEntry,
  onboardingState,
  onRecord,
  checklist,
  activeModules,
  signedIn,
  inFirstWeek,
  nowPile,
}: HubHeroBlockProps) {
  // Після першого запису картка «Що зʼявиться і коли» живе перший тиждень
  // або до першого звʼязку (В-1 → (Б)), зі справжнім прогресом спільних днів.
  const linksRelevant = activeModules.length >= 2;
  const linkProgress = useNewcomerLinkProgress(
    hasRealEntry && inFirstWeek && linksRelevant,
  );
  const timelineAfterEntry =
    hasRealEntry &&
    isNewcomerTimelineVisible({
      hasRealEntry,
      inFirstWeek,
      // Без двох модулів звʼязку не буде, рахувати нічого.
      linkFound: linksRelevant ? (linkProgress?.linkFound ?? null) : false,
    });
  // Читання дзеркала лише тоді, коли картка взагалі може стояти на екрані.
  const bankConnected =
    timelineAfterEntry &&
    (getMonoFirstConnectedAt() !== null || getFinykBankHistoryStart() !== null);

  // Без жодного запису екран має одну справу: зробити перший. Нулі, панель
  // модулів і «Що зʼявиться і коли» зʼявляються після нього.
  if (!hasRealEntry) {
    return (
      <FirstActionHeroCard
        onRecord={onRecord}
        onDismiss={onboardingState.dismissFirstAction}
      />
    );
  }

  return (
    <div className="space-y-4">
      <StreakMilestoneTracker />
      {nowPile}
      {/* Кроки онбордингу живуть у купі «Зараз». Коли hero-слот зайняв
          інший герой (FTUX), вони стоять окремою секцією «Зараз». */}
      {checklist && !nowPile && (
        <section aria-labelledby="checklist-now-heading" className="space-y-2">
          <SectionHeading as="h2" size="lg" id="checklist-now-heading">
            {coreMessages.hub.nowPile.firstSteps[checklist.moduleId]}
          </SectionHeading>
          <ul
            data-testid="checklist-now"
            className="divide-y divide-line border-y border-line"
          >
            <ChecklistNowRows {...checklist} />
          </ul>
        </section>
      )}
      {timelineAfterEntry && (
        <NewcomerTimelineCard
          activeModules={activeModules}
          signedIn={signedIn}
          bankConnected={bankConnected}
          sharedDays={linkProgress?.sharedDays ?? 0}
        />
      )}
      <BankHistoryFactsCard
        enabled={signedIn && activeModules.includes("finyk")}
      />
    </div>
  );
}
