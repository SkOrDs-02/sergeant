/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import {
  DataState,
  type DataStateQueryLike,
} from "@shared/components/ui/DataState";
import { SkeletonText } from "@shared/components/ui/Skeleton";
import { Tooltip } from "@shared/components/ui/Tooltip";
import { Badge } from "@shared/components/ui/Badge";
import { messages } from "@shared/i18n/uk";
import { STORAGE_KEYS } from "@sergeant/shared";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import {
  useWeeklyDigest,
  useDigestHistory,
  useAutoDigestPending,
  getWeekKey,
  aggregateNutrition,
} from "./useWeeklyDigest";
import { useHubStorageBump } from "../hub/useHubStorageBump";
import { WeekTransferNotice } from "./WeekTransferNotice";
import { DigestStoryButton } from "./DigestStoryButton";
import { discussDigest, reportTime } from "./digestDiscussion";
import { hideMoneyText } from "./hideMoneyText";
import { useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { AdviceFeedback } from "./AdviceFeedback";
import {
  adviceIdForScope,
  markAdviceShown,
  trackAdviceReaction,
  type AdviceSurface,
} from "../observability/adviceTelemetry";

import {
  ModuleBlock,
  coverageBadge,
  type DigestPayload,
} from "./WeeklyDigestModuleBlock";

// `hasLiveWeeklyDigest` now lives in `@sergeant/shared` (DOM-free, reused by
// mobile). The web-side adapter in `@shared/lib/weeklyDigestStorage` binds
// the shared helper to `localStorage`. We re-export it from here so that
// existing call-sites (`HubDashboard`, tests) keep their historical import
// path without touching either module.
export { hasLiveWeeklyDigest } from "@shared/lib/storage/weeklyDigestStorage";

// Блок одного модуля винесено у `WeeklyDigestModuleBlock.tsx`: картка
// підійшла впритул до `max-lines: 600` (Hard Rule #18). Типи ре-експортуємо,
// щоб історичні шляхи імпорту не змінювались.
export {
  ModuleBlock,
  coverageBadge,
  type DigestModuleData,
  type DigestPayload,
  type ModuleKey,
} from "./WeeklyDigestModuleBlock";

// Shape-aware loader: matches the real digest layout — 4 module rows
// (2 lines of summary text). When the digest lands, only the
// content swaps in; the rough shape is already on screen.
function LoadingSpinner() {
  return (
    <div
      className="px-4 pb-4 space-y-2.5"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label="Генерую звіт тижня"
    >
      <span className="sr-only">Генерую звіт тижня…</span>
      {Array(4)
        .fill(0)
        .map((_, i) => (
          <div
            key={i}
            className={cn(
              "flex items-start gap-3 p-3 rounded-panel border border-line bg-panel",
              i === 0
                ? "opacity-100"
                : i === 1
                  ? "opacity-85"
                  : i === 2
                    ? "opacity-65"
                    : "opacity-45",
            )}
          >
            <div className="flex-1 min-w-0 space-y-1.5 pt-0.5">
              <SkeletonText className="w-1/3 h-3" />
              <SkeletonText className="w-2/3 h-2.5" />
            </div>
          </div>
        ))}
    </div>
  );
}

/** Чи має дайджест хоч один модульний блок (та сама умова, що `isEmpty`). */
function hasDigestBody(d: DigestPayload | null | undefined): boolean {
  return !!(d && (d.finyk || d.fizruk || d.nutrition || d.routine));
}

/**
 * Довжина AI-тексту дайджесту. У payload події їде ЛИШЕ це число — сам текст
 * не існує на рівні події (Hard Rule #21; `scrubPII` чистить за іменами
 * ключів і поле з текстом не вирізав би).
 */
function digestChars(d: DigestPayload | null | undefined): number {
  if (!d) return 0;
  let total = 0;
  for (const key of ["finyk", "fizruk", "nutrition", "routine"] as const) {
    const block = d[key];
    if (!block) continue;
    total += (block.summary ?? "").length + (block.comment ?? "").length;
    for (const rec of block.recommendations ?? []) total += rec.length;
  }
  for (const rec of d.overallRecommendations ?? []) total += rec.length;
  return total;
}

interface DigestContentProps {
  digest: DigestPayload | null | undefined;
  loading: boolean;
  error: string | null | undefined;
  /**
   * Поріг публікації (hub-coach §6.2 / Хвиля 4 § G2) відмовив ЧЕСНО: даних
   * за тиждень замало для звіту. Це НЕ помилка (мережа/5xx/парсинг) і НЕ
   * звичайний порожній стан — окрема гілка, щоб не показати ані
   * error-банер, ані порожню картку без пояснення.
   */
  insufficientData: boolean;
  isCurrentWeek: boolean;
  /** Поточний АБО щойно завершений тиждень: для них дозволена (пере)генерація. */
  canGenerate: boolean;
  /**
   * Автогенерація чи читання серверної копії звіту за МИНУЛИЙ тиждень у
   * польоті (`useAutoDigestPending`). Порожній стан поточного тижня тоді
   * каже, що звіт збирається, а не мовчить.
   */
  autoDigestPending?: boolean | undefined;
  onGenerate: () => void;
  onUpdate: () => void;
  weekKey: string;
  weekRange: string;
  /** `advice_id` цього дайджесту; `null` доки тіла звіту немає. */
  adviceId: string | null;
  /** Поверхня показу — property `surface` події `ai_advice_shown`. */
  surface: AdviceSurface;
  /** Чи розгорнута зовнішня `CollapsibleSection` (див. `AssistantAdviceCard`). */
  sectionOpen: boolean;
  /** Скільки днів тижня залоговано в харчуванні — знаменник coverage. */
  nutritionCoverage?: { logged: number; total: number } | null;
  /** Юзер розгорнув тіло звіту — знімає бейдж «новий звіт». */
  linked?: boolean;
  onOpened?: (() => void) | undefined;
}

function DigestContent({
  digest,
  loading,
  error,
  insufficientData,
  isCurrentWeek,
  canGenerate,
  autoDigestPending = false,
  onGenerate,
  onUpdate,
  weekKey,
  weekRange,
  adviceId,
  surface,
  sectionOpen,
  nutritionCoverage,
  linked = false,
  onOpened,
}: DigestContentProps) {
  const [expanded, setExpanded] = useState(linked);
  const amountsHidden = useBalanceHidden();
  const discuss = () => {
    if (digest) discussDigest(digest, weekRange, adviceId);
  };

  // Impression дайджесту. Тіло звіту живе ВСЕРЕДИНІ `expanded`-регіону
  // (`grid-rows-[0fr]` доки згорнуто), тож «картка змонтована» ≠ «пораду
  // прочитали». Плюс зовнішній collapse секції — той самий подвійний
  // collapse, що й у `AssistantAdviceCard`.
  useEffect(() => {
    if (!adviceId || !sectionOpen || !expanded || loading) return;
    if (!hasDigestBody(digest)) return;
    markAdviceShown({
      adviceId,
      source: "weekly_digest",
      surface,
      chars: digestChars(digest),
    });
  }, [adviceId, sectionOpen, expanded, loading, digest, surface]);

  // Розгортання/згортання тіла звіту — наявні афорданси «Переглянути звіт» /
  // «Сховати звіт». Нових кнопок не додаємо.
  const setExpandedTracked = (next: boolean) => {
    setExpanded(next);
    if (next) onOpened?.();
    trackAdviceReaction(adviceId, next ? "expand" : "collapse");
  };

  const handleRegenerate = (fn: () => void) => () => {
    trackAdviceReaction(adviceId, "refresh");
    fn();
  };

  // Поріг публікації відмовив (§6.2) — окрема гілка ПЕРЕД `DataState`:
  // ні error-банер (це не збій), ні generic порожній стан (не пояснював би
  // ЧОМУ звіту немає). Рендериться лише коли нема тіла звіту — стейл-кеш
  // минулого разу лишається видимим, якщо він є (`hasDigestBody(digest)`).
  if (!loading && insufficientData && !hasDigestBody(digest)) {
    return (
      <div className="px-4 pb-4">
        <p className="text-style-body text-muted mb-3 leading-relaxed">
          Замало даних за тиждень. Запиши операцію, тренування, їжу чи звичку і
          спробуй ще раз.
        </p>
        {canGenerate && (
          <button
            type="button"
            onClick={handleRegenerate(onGenerate)}
            className="w-full h-9 min-h-[44px] rounded-lg border border-line text-style-label text-muted hover:text-text hover:bg-panelHi transition-colors"
          >
            Спробувати знову
          </button>
        )}
      </div>
    );
  }

  // DataState contract: `data === undefined` → render skeleton slot,
  // otherwise content/empty/error are evaluated. We force `data` to
  // `undefined` while `loading` is true so a stale/cached digest is
  // hidden during regeneration (matches the prior `if (loading)`
  // short-circuit). When `loading` is false but an error is present
  // we surface `data: null` + `isError: true` so DataState's "error
  // wins" branch picks the error slot.
  const digestQuery: DataStateQueryLike<DigestPayload | null> = {
    data: loading ? undefined : (digest ?? null),
    isLoading: loading,
    isError: !!error && !loading,
    error: error ? new Error(error) : null,
  };

  const errorSlot = (
    <div className="px-4 pb-3">
      <p className="text-style-caption text-danger-strong dark:text-danger bg-danger/10 rounded-panel px-3 py-2 mb-2">
        {error}
      </p>
      {canGenerate && (
        <button
          type="button"
          onClick={handleRegenerate(onGenerate)}
          className="w-full h-9 min-h-[44px] rounded-lg border border-line text-style-label text-muted hover:text-text hover:bg-panelHi transition-colors"
        >
          Спробувати знову
        </button>
      )}
    </div>
  );

  // Порожній стан БЕЗ кнопки «Згенерувати звіт» (рішення власника
  // 2026-09-03): звіт створює лише автогенерація (`useMondayAutoDigest`),
  // людина його не замовляє. «Оновити звіт» під тілом наявного звіту
  // лишається — це перегенерація того, що вже є, а не створення.
  // З 2026-11-18 (С-3 (а)) автогенерація спрацьовує при першому відкритті
  // головної після завершення тижня, а не лише в понеділок, тож текст не
  // обіцяє понеділок. `canGenerate` далі розрізняє поточний/щойно завершений
  // тиждень (звіт ще прийде) від давнішого (не збережено — і вже не буде).
  const emptySlot = (
    <div className="px-4 pb-4">
      {isCurrentWeek && autoDigestPending ? (
        // С-3 (а): звіт за минулий тиждень саме збирається (рішення
        // власника 2026-11-18). Після успіху картка сама перейде на нього
        // (історія реактивна), після відмови повернеться чесний порожній стан.
        <p
          role="status"
          className="text-style-body text-muted text-center py-2 leading-relaxed"
        >
          Збираю звіт за минулий тиждень…
        </p>
      ) : (
        <p className="text-style-body text-muted text-center py-2 leading-relaxed">
          {!canGenerate
            ? "Звіт за цей тиждень не збережено"
            : isCurrentWeek
              ? "Звіт зʼявиться, коли тиждень завершиться."
              : "Звіт за цей тиждень ще не готовий."}
        </p>
      )}
      {linked && canGenerate && !isCurrentWeek && (
        <Button className="w-full" onClick={onGenerate}>
          {messages.sergeant.linkedDigest.generate}
        </Button>
      )}
    </div>
  );

  return (
    <DataState
      query={digestQuery}
      skeleton={<LoadingSpinner />}
      error={() => errorSlot}
      empty={emptySlot}
      isEmpty={(d) => !d || !(d.finyk || d.fizruk || d.nutrition || d.routine)}
    >
      {(d) => (
        <>
          <DigestStoryButton
            key={weekKey}
            weekKey={weekKey}
            weekRange={weekRange}
            onDiscuss={discuss}
          />
          <div
            aria-hidden={!expanded}
            ref={(el) => {
              el?.toggleAttribute("inert", !expanded);
            }}
            className={cn(
              "grid transition-[grid-template-rows] duration-base ease-standard",
              expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
            )}
          >
            <div className="overflow-hidden">
              <div className="border-t border-line px-4 pt-3 pb-4 space-y-2">
                {(["finyk", "fizruk", "nutrition", "routine"] as const).map(
                  (key) =>
                    d?.[key] ? (
                      <Fragment key={key}>
                        <ModuleBlock
                          moduleKey={key}
                          data={d[key]}
                          badge={
                            key === "nutrition"
                              ? coverageBadge(nutritionCoverage, isCurrentWeek)
                              : undefined
                          }
                        />
                        {key === "finyk" && (
                          <WeekTransferNotice weekKey={weekKey} />
                        )}
                      </Fragment>
                    ) : null,
                )}
                {d &&
                  !(amountsHidden && d.finyk) &&
                  Array.isArray(d.overallRecommendations) &&
                  d.overallRecommendations.length > 0 && (
                    <div className="border-y border-line px-3 py-2.5 space-y-1.5">
                      <p className="text-style-caption font-semibold text-text">
                        Що далі
                      </p>
                      {d.overallRecommendations.map(
                        (rec: string, i: number) => (
                          <div key={i} className="border-t border-line py-2">
                            <span className="text-style-body text-text leading-snug">
                              {hideMoneyText(rec, amountsHidden)}
                            </span>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                {/* Підпис авторства + оцінка стоять під ТІЛОМ звіту і лише
                    коли тіло є: та сама умова видимості, що гейтить
                    `markAdviceShown` вище. Підписувати порожній стан нема
                    чого — там немає згенерованого тексту, а питати «чи
                    корисно» про нього означало б збирати шум у той самий
                    знаменник. */}
                {!loading && hasDigestBody(digest) && (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-style-caption text-subtle leading-snug">
                      {messages.sergeant.weeklyDigestAiSignature}
                    </p>
                    <AdviceFeedback adviceId={adviceId} />
                  </div>
                )}
                <button
                  type="button"
                  className="w-full min-h-[44px] rounded-lg bg-panelHi px-3 py-2 text-style-label font-semibold text-text hover:bg-panel focus-ring"
                  onClick={discuss}
                >
                  {messages.sergeant.weeklyDigestDiscuss}
                </button>
              </div>
            </div>
          </div>

          {/* Тиха дія з шевроном, як «Поточний тиждень»: сіра обведена
              кнопка читалась вимкненою (зйомка 2026-11-18). */}
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-x-2 px-4 pb-3",
              expanded && "border-t border-line pt-2",
            )}
          >
            <Button
              variant="text"
              aria-expanded={expanded}
              onClick={() => setExpandedTracked(!expanded)}
              className="-ml-2"
            >
              {expanded
                ? messages.sergeant.weeklyDigestHideReport
                : messages.sergeant.weeklyDigestViewReport}
              <Icon
                name={expanded ? "chevron-up" : "chevron-down"}
                size="md"
                aria-hidden
              />
            </Button>
            {expanded && canGenerate && (
              <button
                type="button"
                onClick={handleRegenerate(onUpdate)}
                className="focus-ring min-h-[44px] rounded-lg px-2 py-2 text-style-label text-muted hover:text-text hover:bg-panelHi transition-colors"
              >
                {messages.sergeant.weeklyDigestRefresh}
              </button>
            )}
          </div>
        </>
      )}
    </DataState>
  );
}

interface WeeklyDigestCardProps {
  linkedWeek?: string;
  /**
   * Optional callback that collapses the card back to its single-line
   * default state (the `WeeklyDigestFooter` rendered by HubDashboard).
   * When provided, a chevron-up button is shown in the header so the
   * user can dismiss the expanded card the same way they opened it.
   */
  onCollapse?: () => void;
  /**
   * Поверхня показу — property `surface` події `ai_advice_shown`. Єдина
   * жива поверхня з 2026-09-03 — низ головної (`HubInsightsBlock`);
   * вкладка «Звʼязки» дайджест більше не рендерить, тож дефолт збігається
   * з нею. `"hub_reports"` лишається в типі як історичне значення подій.
   */
  surface?: AdviceSurface;
  /**
   * Чи розгорнута зовнішня `CollapsibleSection`. Дефолт `true` — для
   * standalone-рендера (тести, сторіз) без обгортки.
   */
  sectionOpen?: boolean;
}

export function WeeklyDigestCard({
  linkedWeek,
  onCollapse,
  surface = "hub_dashboard",
  sectionOpen = true,
}: WeeklyDigestCardProps = {}) {
  const currentWeekKey = getWeekKey();
  const { data: history = [] } = useDigestHistory();
  // Понеділковий авто-звіт підбиває МИНУЛИЙ тиждень, тож у понеділок новий
  // тиждень ще порожній і картка казала «звіт зʼявиться в понеділок» поруч
  // із готовим звітом. Поки людина сама не обрала тиждень, показуємо
  // свіжий звіт; історія реактивна, тож підхоплюємо і фонову генерацію.
  const previousWeekKey = getWeekKey(
    new Date(new Date(currentWeekKey + "T12:00:00").getTime() - 7 * 86_400_000),
  );
  const hasDigestFor = (wk: string) => history.some((h) => h.weekKey === wk);
  const autoDigestPending = useAutoDigestPending(previousWeekKey);
  const [pickedWeekKey, setSelectedWeekKey] = useState<string | null>(null);
  const selectedWeekKey =
    linkedWeek ??
    pickedWeekKey ??
    (!hasDigestFor(currentWeekKey) && hasDigestFor(previousWeekKey)
      ? previousWeekKey
      : currentWeekKey);
  const [showHistory, setShowHistory] = useState(false);

  const {
    digest,
    loading,
    error,
    insufficientData,
    weekRange,
    generate,
    autoGenerate,
    isCurrentWeek,
    canGenerate,
  } = useWeeklyDigest(selectedWeekKey);

  // Автогенерація по понеділках працює у фоні: звіт зʼявлявся мовчки, і
  // користувач дізнавався про нього, лише якщо сам відкривав блок. Бейдж
  // тримається, поки він не розгорнув саме цей тиждень.
  const [lastSeenWeekKey, setLastSeenWeekKey] = useState<string>(
    () => safeReadStringLS(STORAGE_KEYS.WEEKLY_DIGEST_LAST_SEEN) ?? "",
  );
  const hasUnreadDigest =
    !linkedWeek && !loading && !!digest && lastSeenWeekKey !== selectedWeekKey;

  const markDigestSeen = () => {
    if (lastSeenWeekKey === selectedWeekKey) return;
    setLastSeenWeekKey(selectedWeekKey);
    safeWriteLS(STORAGE_KEYS.WEEKLY_DIGEST_LAST_SEEN, selectedWeekKey);
  };

  useEffect(() => {
    if (linkedWeek && digest && lastSeenWeekKey !== linkedWeek) {
      safeWriteLS(STORAGE_KEYS.WEEKLY_DIGEST_LAST_SEEN, linkedWeek);
    }
  }, [linkedWeek, digest, lastSeenWeekKey]);
  const handleGenerate = () => generate();

  // Дайджест — теж AI-порада, тож іде тією самою парою подій із
  // `source: "weekly_digest"`; окремої метрики не заводимо.
  //
  // Scope ідентифікує саму пораду (тиждень + момент генерації), а НЕ її текст:
  // id мусить лишатись випадковим uuid, інакше подія стає прихованою
  // сигнатурою змісту. Id стабільний у межах завантаження сторінки — цього
  // достатньо для пари «показ → реакція»; для підрахунку УНІКАЛЬНИХ порад він
  // непридатний (це роль серверного id, стадія 3).
  const generatedLabel = reportTime(digest?.generatedAt);
  const adviceId = digest?.generatedAt
    ? adviceIdForScope(`weekly_digest:${selectedWeekKey}:${digest.generatedAt}`)
    : null;

  // Кількість днів у журналі може змінитися після складання звіту.
  const bump = useHubStorageBump();
  const hasNutrition = Boolean(digest?.["nutrition"]);
  const nutritionCoverage = useMemo(() => {
    void bump;
    if (!hasNutrition) return null;
    const agg = aggregateNutrition(selectedWeekKey, {
      includeUncountedMeals: true,
    });
    return agg ? { logged: agg.daysWithMeals, total: agg.daysInPeriod } : null;
  }, [selectedWeekKey, bump, hasNutrition]);

  const isPast = selectedWeekKey !== currentWeekKey;

  return (
    // Мова H: панель без бордера й тіні; матеріал «край і зріз» лише на чеку.
    <div className="rounded-panel bg-panel overflow-hidden">
      <div>
        <div className="px-4 py-3.5 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            {/* Заголовок не скорочується: бейджі переносяться під нього
                (зйомка 2026-11-18: «З…» поруч із «Новий звіт»). */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              <span className="text-style-title font-bold text-text shrink-0">
                Звіт тижня
              </span>
              {hasUnreadDigest && (
                <Badge variant="neutral" size="xs">
                  {messages.sergeant.weeklyDigestUnread}
                </Badge>
              )}
            </div>
            {/* Метадані одним рядком під заголовком: тиждень · дата
                генерації. Рівень «припущення» каже підпис під звітом. */}
            <div
              data-digest-meta
              className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-style-caption text-muted"
            >
              <span>
                {loading ? messages.sergeant.weeklyDigestPreparing : weekRange}
                {!loading && generatedLabel
                  ? " · складено " + generatedLabel
                  : null}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!linkedWeek && history.length > 1 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                title="Попередні тижні"
                className={cn(
                  "w-7 h-7 flex items-center justify-center rounded-lg transition-colors",
                  showHistory
                    ? "bg-segment text-text"
                    : "text-muted hover:text-text hover:bg-panelHi",
                )}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              </button>
            )}
            {onCollapse && (
              <Tooltip content="Сховати звіт" placement="top-center">
                <button
                  type="button"
                  onClick={() => {
                    trackAdviceReaction(adviceId, "collapse");
                    onCollapse();
                  }}
                  aria-label="Сховати звіт тижня"
                  className="w-7 h-7 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-muted hover:text-text hover:bg-panelHi transition-colors"
                >
                  <Icon name="chevron-up" size={15} strokeWidth={2.5} />
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {showHistory && history.length > 1 && (
          <div className="border-t border-line px-4 py-2">
            <div className="flex flex-wrap gap-1">
              {history.map((h) => (
                <button
                  key={h.weekKey}
                  type="button"
                  onClick={() => {
                    setSelectedWeekKey(h.weekKey);
                    setShowHistory(false);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-style-label font-semibold transition-colors",
                    selectedWeekKey === h.weekKey
                      ? "bg-segment text-text"
                      : "bg-panelHi text-muted hover:text-text",
                  )}
                >
                  {h.weekRange}
                  {h.weekKey === currentWeekKey && (
                    <span className="ml-1 text-style-caption opacity-70">
                      поточний
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {!linkedWeek && isPast && (
          <div className="px-4 pb-1">
            {/* Тиха дія рядка (`variant="text"`): вага 600 і шеврон
                відрізняють її від підпису, `TEXT_SIZE` дає 44 px. Раніше це
                був голий текст (перевірка першої хвилі 2026-11-18). */}
            <Button
              variant="text"
              onClick={() => setSelectedWeekKey(currentWeekKey)}
              className="-ml-2"
            >
              Поточний тиждень
              <Icon name="chevron-right" size="md" aria-hidden />
            </Button>
          </div>
        )}

        <DigestContent
          key={selectedWeekKey}
          digest={digest}
          loading={loading}
          error={error}
          insufficientData={insufficientData}
          isCurrentWeek={isCurrentWeek}
          canGenerate={canGenerate}
          autoDigestPending={autoDigestPending}
          linked={!!linkedWeek}
          onGenerate={linkedWeek ? autoGenerate : handleGenerate}
          onUpdate={handleGenerate}
          weekKey={selectedWeekKey}
          weekRange={weekRange}
          adviceId={adviceId}
          surface={surface}
          sectionOpen={sectionOpen}
          nutritionCoverage={nutritionCoverage}
          onOpened={markDigestSeen}
        />
      </div>
    </div>
  );
}
