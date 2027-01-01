/**
 * Last validated: 2026-08-03
 * Status: Active
 */
import { Suspense, useMemo, useState } from "react";
import { readFinykStatsContext } from "@finyk/lib/lsStats";
import { calcFinykSpendingTotal } from "@sergeant/finyk-domain/lib/spending";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import {
  toKyivISODate,
  DASHBOARD_MODULE_LABELS as SHARED_DASHBOARD_MODULE_LABELS,
} from "@sergeant/shared";
import { AnalyticsConsentGate } from "../observability/AnalyticsConsentGate";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";
import {
  hasAnyRealEntry,
  moduleHasRealEntry,
} from "../onboarding/firstRealEntry";
import type { FirstSavedRecord } from "../onboarding/firstRecord";
import { FirstRecordRow } from "../onboarding/FirstPurchaseRow";
import { RecentRecords } from "./RecentRecords";
import { HubHeroBlock } from "./HubHeroBlock";
import {
  HubInsightsBlock,
  HUB_INSIGHTS_OPEN_STORAGE_KEY,
} from "./HubInsightsBlock";
import { useHubDashboardState } from "./useHubDashboardState";
import type { HubDashboardProps } from "./hub.types";
import { useHubPref } from "../settings/hubPrefs";
import { safeReadLS } from "@shared/lib/storage/storage";
import { ModulePanel } from "./ModulePanel";
import { useChecklistNow } from "./now/useChecklistNow";
import { useNowItems } from "./now/useNowItems";
import { NowPile } from "./now/NowPile";
import { HubSpendHero } from "./HubSpendHero";
import { ClosedTodayPile } from "./now/ClosedTodayPile";
import { useToast } from "@shared/hooks/useToast";
import { checkInHabitFromHub } from "@routine/lib/habitCheckIn";
import { useAuthOptional } from "../auth/AuthContext";
import { lazyImport } from "../lib/lazyImport";
import { useWhatsNew } from "../whatsNew";

const WhatsNewModal = lazyImport(
  () => import("../whatsNew/WhatsNewModal"),
  "WhatsNewModal",
);

export const DASHBOARD_MODULE_LABELS = SHARED_DASHBOARD_MODULE_LABELS;

export function HubDashboard({ onOpenModule, user }: HubDashboardProps) {
  // Розгорнутість блоку «Що зараз важливо» живе ТУТ, а не в самому блоці,
  // бо відповідь потрібна двом споживачам одразу: самому блоку (не рахувати
  // показ під згорнутим pill) і `useHubDashboardState` (не палити денну
  // AI-квоту на пораду, якої на екрані немає — аудит PR-A1).
  //
  // Читаємо ТОЙ САМИЙ ключ, що й `CollapsibleSection` усередині блоку, і
  // читаємо його в ініціалізаторі — навмисно.
  //
  // Перша версія стартувала з `false` і покладалась на те, що справжнє
  // значення прилетить ефектом секції. Це коштувало ЗАЙВОГО оновлення стану
  // одразу після монтування — тобто повного ре-рендеру дашборда на кожному
  // вході в хаб. Читання в ініціалізаторі знімає той прохід і, головне,
  // робить гейт AI-квоти нижче коректним уже на ПЕРШОМУ рендері, а не
  // тактом пізніше.
  //
  // AI-NOTE: правка зроблена ще й як гіпотеза на падіння
  // `tests/smoke/reduced-motion.spec.ts` (три `pulse` при бюджеті ≤2).
  // Доведено там небагато: `main` зелений, гілка червона, а reduce-шар
  // гасить анімацію за 100 мс — отже три «running» на 1.2 с означають три
  // щойно змонтовані скелетони. Що їх монтує саме цей зайвий прохід —
  // НЕ доведено: smoke-стек потребує Postgres, якого в середовищі не було,
  // тож локально відтворити не вдалось. Якщо тест упаде знову, шукай
  // причину деінде, а не повертай старий варіант: він гірший незалежно
  // від цього тесту.
  const [insightsOpen, setInsightsOpen] = useState(
    () => safeReadLS<boolean>(HUB_INSIGHTS_OPEN_STORAGE_KEY, false) ?? false,
  );
  const s = useHubDashboardState({
    onOpenModule,
    user,
    insightsOpen,
  });
  const [showInsights] = useHubPref<boolean>("showInsights", true);
  const now = useNowItems();
  const [saved, setSaved] = useState<{
    owner: string | undefined;
    entry: FirstSavedRecord;
  } | null>(null);
  const dayNow = useKyivDayNow();
  const [undone, setUndone] = useState(false);
  const hasEntry = s.hasRealEntry && (!undone || hasAnyRealEntry());
  const record =
    saved &&
    saved.owner === user?.id &&
    toKyivISODate(new Date(saved.entry.date)) ===
      toKyivISODate(new Date(dayNow))
      ? saved.entry
      : null;
  const toast = useToast();
  const auth = useAuthOptional();
  const hasFinykEntry = hasEntry && moduleHasRealEntry("finyk");
  const canAskConsent =
    hasEntry &&
    auth &&
    (hasFinykEntry ||
      moduleHasRealEntry("nutrition") ||
      moduleHasRealEntry("routine") ||
      getCachedFizrukSqliteState().workouts.some((workout) => workout.endedAt));
  // Поки сесія резолвиться, вік акаунта невідомий, і новачок побачив би
  // випуск, старший за його реєстрацію. У гостя дати реєстрації немає, тож
  // перший день на пристрої новин не показує.

  const whatsNew = useWhatsNew({
    enabled:
      !auth?.isLoading && hasEntry && (user !== null || s.sessionDays > 1),
    accountCreatedAt: user?.createdAt ?? null,
  });
  // Один обраний модуль має власні кроки. Для кількох сам порядок нічого не доводить.
  const onlyModule =
    s.activeModules.length === 1 ? s.activeModules[0] : undefined;
  const canContinueFinyk =
    !record &&
    s.showChecklist &&
    hasFinykEntry &&
    s.activeModules.includes("finyk");
  const checklistModule = useMemo(() => {
    if (onlyModule && onlyModule !== "finyk") {
      return !record &&
        s.showChecklist &&
        hasEntry &&
        moduleHasRealEntry(onlyModule)
        ? onlyModule
        : null;
    }
    if (!canContinueFinyk) return null;
    // Загальний лічильник записів включає надходження й перекази.
    // Для аналізу потрібна витрата за тими самими правилами, що на Огляді.
    void s.storageBump;
    const { txs, excludedTxIds, txSplits } = readFinykStatsContext();
    return calcFinykSpendingTotal(txs, { excludedTxIds, txSplits }) > 0
      ? ("finyk" as const)
      : null;
  }, [
    onlyModule,
    record,
    s.showChecklist,
    hasEntry,
    canContinueFinyk,
    s.storageBump,
  ]);
  const checklistSteps = useChecklistNow(checklistModule, Boolean(onlyModule));
  const checklistOpen =
    checklistModule && checklistSteps.open.length > 0
      ? { moduleId: checklistModule, steps: checklistSteps.open }
      : undefined;

  // Мова H (redesign v3): hero «Витрати сьогодні» → «Зараз» і «Варто
  // знати» → панель модулів → «Закрито». До першого запису лише перші справи. Блоки зʼявляються без stagger-анімації.
  return (
    <div className="space-y-7">
      {record && (
        <FirstRecordRow
          record={record}
          onClear={() => {
            setSaved(null);
            setUndone(true);
          }}
        />
      )}
      {hasEntry && !record && s.activeModules.includes("finyk") && (
        <HubSpendHero storageBump={s.storageBump} />
      )}

      {canAskConsent && <AnalyticsConsentGate />}
      <HubHeroBlock
        hasRealEntry={hasEntry}
        onboardingState={s.onboardingState}
        onRecord={(entry) => {
          setUndone(false);
          setSaved({ owner: user?.id, entry });
        }}
        checklist={checklistOpen}
        activeModules={s.activeModules}
        signedIn={Boolean(user)}
        inFirstWeek={s.inFirstWeek && !record}
        // Новачок без записів і без пунктів не бачить порожньої купи:
        // «все закрито» було б неправдою про день, якого ще не було.
        nowPile={
          (hasEntry && !record) ||
          now.items.length > 0 ||
          whatsNew.release ||
          checklistOpen ? (
            <>
              <NowPile
                now={now}
                onOpenTarget={s.openInsightTarget}
                checklist={checklistOpen}
                news={
                  whatsNew.release
                    ? { title: whatsNew.release.title, onOpen: whatsNew.show }
                    : undefined
                }
                onCheckHabit={(habitId) => {
                  checkInHabitFromHub(habitId, toast);
                }}
              />
              <RecentRecords
                activeModules={s.activeModules}
                storageBump={s.storageBump}
              />
            </>
          ) : null
        }
      />

      {hasEntry && (
        <ModulePanel
          showingPurchase={record?.kind === "expense"}
          spendInHero={!record}
          activeModules={s.activeModules}
          storageBump={s.storageBump}
        />
      )}

      {hasEntry && !record && (
        <ClosedTodayPile
          activeModules={s.activeModules}
          // Усі активні рекомендації, не відфільтровані відкиданням: сховану
          // картку `budget_over_*` рядок Фініка все одно мусить враховувати.
          recs={s.allRecs}
          onOpenModule={onOpenModule}
          storageBump={s.storageBump}
          checked={now.checked}
          onUncheck={now.uncheck}
          habitsClosed={now.habitsClosed}
        />
      )}

      {/* «Порада й тиждень» (post-first-entry), згорнутий за замовчуванням. */}
      {hasEntry && !record && showInsights && (
        <HubInsightsBlock
          finykActive={s.activeModules.includes("finyk")}
          insightsDefaultOpen={false}
          insightsOpen={insightsOpen}
          onInsightsOpenChange={setInsightsOpen}
          coachLoading={s.coachLoading}
          coachError={s.coachError}
          coachInsightText={s.coachInsightText}
          coachAdviceId={s.coachAdviceId}
          coachRefresh={s.coachRefresh}
          digestFresh={s.digestFresh}
          activeNudge={s.activeNudge}
          reengagementShow={false}
          sessionDays={s.sessionDays}
          dismissNudge={s.dismissNudge}
          digestExpanded={s.digestExpanded}
          setDigestExpanded={s.setDigestExpanded}
          showDigestFooter={s.showDigestFooter}
        />
      )}

      {whatsNew.open && (
        <Suspense fallback={null}>
          <WhatsNewModal
            open
            release={whatsNew.release}
            onClose={whatsNew.onClose}
            onFollow={whatsNew.onFollow}
            // Рядок, що відкрив аркуш, зникає разом із прочитаним випуском.
            returnFocusFallback={() =>
              document.getElementById("now-pile-heading")
            }
          />
        </Suspense>
      )}
    </div>
  );
}
