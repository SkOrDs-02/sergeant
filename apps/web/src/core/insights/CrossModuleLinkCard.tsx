/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * `CrossModuleLinkCard` — форма крос-модульного звʼязку (анти-слоп P2,
 * `docs/design/design/anti-slop-strategy.md` §5 P2). Головний
 * диференціатор продукту («звʼязки між сферами — головна цінність»,
 * `docs/product/model/product-overview.md` §1) зараз доставляється
 * рядком у списку інсайтів (`digestCorrelations.ts` → `WeeklyDigestCard`);
 * ця картка — його власна форма, а не ще один рядок.
 *
 * Форма йде від записів (рішення власника 2026-12-22): назва пари, речення
 * про напрямок, точка на кожен спільний день (`LinkScatter`), порівняння двох груп днів і
 * ступінь словом поруч із «не причина». Два полюси з містком і декоративні
 * смужки знято: їхня форма не несла даних.
 *
 * Три ступені градації + право мовчати — рахує `crossModuleLinkTiers.ts`
 * з порогів `digestCorrelations.ts` (`MIN_N`, `NOTABLE_R`), не з голови.
 * Коли звʼязку не видно (`gradeCrossModuleLink` → `null`), картка НЕ
 * ховається — вона чесно каже «звʼязків поки не бачу» і показує прогрес до
 * порогу. Це окремий стан, не порожній список.
 *
 * Графік розгортається в список тих самих спільних днів (`days`):
 * твердження про власні дані має бути перевірним, інакше це «повір мені».
 *
 * Жодного causality-натяку: це кореляція, не причина.
 */
import { useRef, useState, useSyncExternalStore } from "react";
import {
  getAnalyticsConsent,
  subscribeAnalyticsConsent,
} from "../observability/analyticsConsent";
import { ANALYTICS_EVENTS, trackEvent } from "../observability/analytics";
import type { DailyMetric } from "../lib/chatActions/crossActions/dailySeries";
import { EvidenceDayRow, evidenceReturn } from "./EvidenceDayRow";
import { Button } from "@shared/components/ui/Button";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { deviceDayKey, pluralDays } from "@sergeant/shared";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { formatClock } from "@shared/lib/time/formatClock";
import { LinkScatter } from "./LinkScatter";
import {
  gradeCrossModuleLink,
  tierMeta,
  tierWord,
  formatObservationsUk,
  observationsWordUk,
  MIN_N,
  WINDOW_DAYS,
} from "./crossModuleLinkTiers";

const SCORE_SCALE = [1, 2, 3, 4, 5];

export type CrossModuleLinkModule =
  "finyk" | "fizruk" | "routine" | "nutrition";

/** Один спільний день у розгорнутій доказовій смузі. */
export interface CrossModuleLinkDay {
  /** Ключ дня `YYYY-MM-DD`. */
  key: string;
  /** Значення полюса А того дня, уже відформатоване. */
  valueA: string;
  valueB: string;
  /** Самі значення: координати точки на графіку. */
  a?: number;
  b?: number;
}

export interface CrossModuleLinkPole {
  module: CrossModuleLinkModule;
  metric?: DailyMetric;
  /** Канонічна назва модуля, як у налаштуваннях («Фінік», «Фізрук»…). */
  label: string;
  /** Головний факт полюса — велике число чи коротка фраза («3+», «−18%»). */
  value: string;
  /** Уточнення під значенням («тренування / тиждень»). */
  unit: string;
}

export interface CrossModuleLinkCardProps {
  poleA: CrossModuleLinkPole;
  poleB: CrossModuleLinkPole;
  /** `PairCorrelation.n` — спільні дні з обома метриками (pairwise-complete). */
  observations: number;
  /** `PairCorrelation.r` — -1..1, знак не впливає на ступінь. */
  strength: number;
  /**
   * Числа для ступеня певності, коли він нижчий за показані `observations` і
   * `strength`: пари з калоріями перевіряються на кількох вибірках днів, і
   * ступінь дає найслабша (`NotablePair.weakest`).
   */
  grade?: { n: number; r: number };
  /**
   * Людське формулювання звʼязку — ЄДИНЕ місце, де видно НАПРЯМОК
   * («…витрачаєш більше» проти «…менше»).
   *
   * AI-CONTEXT: додано 2026-08-05 після зауваження власника. До цього
   * картка показувала два полюси, місток і ступінь — але знак `r`
   * ніде не проявлявся, тож «Фізрук 1,3 × Фінік 412 ₴» читалось однаково
   * і при r = +0.74, і при r = −0.74. Два користувачі робили з однієї
   * картки протилежні висновки. Товщина містка несе ВПЕВНЕНІСТЬ, а не
   * напрямок — і не може нести обидва, бо це різні виміри.
   *
   * Напрямок навмисно віддано тексту, а не стрілці: стрілка читалась би
   * як причинність, а це кореляція (`product-overview.md` §6).
   *
   * Опційний із тієї ж причини, що й `weeks`: якщо викликач формулювання
   * не має, картка мовчить, а не вигадує.
   */
  phrase?: string;
  /**
   * Те саме у двох числах: середнє в дні, коли перша метрика фрази була
   * вищою, і в решту (`pairSplit`). Немає чесного поділу, немає й рядка:
   * одне середнє по всіх днях нічого не порівнює.
   */
  comparison?: string | undefined;
  /**
   * Ті самі спільні дні, які порахувала доказова смуга — щоб твердження
   * можна було перевірити, а не тільки прочитати.
   *
   * AI-CONTEXT: додано 2026-08-05 на прохання власника. Смуга показувала
   * `n` абстрактними позначками: «34 спостереження» — але які саме дні,
   * побачити було неможливо. Твердження про власні дані, яке не можна
   * перевірити, — це «повір мені» від моделі, тобто рівно та поведінка,
   * через яку не довіряють AI-фічам. Дні вже пораховані в
   * `pairwiseDays`, тож показ нічого не коштує.
   */
  days?: CrossModuleLinkDay[];
  /**
   * Скільки тижнів поспіль звʼязок тримається. Опційно і НЕ оцінюється з
   * `observations` (різні статистики — див. AI-CONTEXT у
   * `crossModuleLinkTiers.ts`): якщо викликач не порахував тижні окремо,
   * картка чесно опускає це число замість вигаданого.
   */
  weeks?: number;
  /**
   * Скільки тижневих перевірок поспіль пара пройшла
   * (`crossModuleLinkHistory.ts`). Без цього числа картка лишається на
   * першому ступені: другий і третій вимагають повторюваності, а не лише
   * сили (спека `link-evidence-standard.md`, ADR-0097).
   *
   * НЕ те саме, що `weeks`. `weeks` - скільки тижнів звʼязок тримається за
   * даними викликача; `checks` - скільки разів сам продукт перевірив пару
   * й побачив її. Друге ми рахуємо, перше нам передають.
   */
  checks?: number;
  /** Рівень заголовка: розгорнутий рядок стоїть під першим звʼязком. */
  headingAs?: "h2" | "h3";
}

/**
 * Акцент модуля для тексту. Експортований, бо компактний рядок
 * (`CrossModuleLinkRow`) фарбує полюси тим самим зіставленням — інакше
 * згорнутий і розгорнутий вигляд того самого звʼязку розійшлись би в
 * кольорі, і module-accent containment тримався б у двох місцях по-різному.
 */
export const MODULE_TEXT_CLASS: Record<CrossModuleLinkModule, string> = {
  finyk: "text-finyk",
  fizruk: "text-fizruk",
  routine: "text-routine",
  nutrition: "text-nutrition",
};

const MAX_EVIDENCE_DAY_ROWS = 14;

/** Назва пари метрик; без метрик (сторі, стара фікстура) стоять модулі. */
export function linkTitle(
  poleA: CrossModuleLinkPole,
  poleB: CrossModuleLinkPole,
): string {
  const copy = messages.crossModuleLink;
  const name = (p: CrossModuleLinkPole) =>
    p.metric ? copy.metricName[p.metric] : p.label;
  const title = copy.pairTitle
    .replace("{a}", name(poleA))
    .replace("{b}", name(poleB));
  return title.slice(0, 1).toUpperCase() + title.slice(1);
}

/** «10 днів із 60». */
export function daysOfWindow(observations: number): string {
  const n = Math.max(0, Math.round(observations));
  return messages.crossModuleLink.daysOfWindow
    .replace("{n}", String(n))
    .replace("{unit}", pluralDays(n))
    .replace("{window}", String(WINDOW_DAYS));
}

function formatDayLabel(key: string): string {
  // Канонічний парсер day-key (`dayKeyLabel.ts`) — таблиця доказової смуги
  // хоче стабільний абсолютний формат для всіх рядків, тож `relative: false`.
  return formatDayKeyUk(key, { todayKey: deviceDayKey(), relative: false });
}

/**
 * Розгорнутий список спільних днів під графіком.
 *
 * Спершу показуємо останні два тижні спостережень, решту на запит.
 */
function EvidenceDays({
  days,
  poleA,
  poleB,
}: {
  days: CrossModuleLinkDay[];
  poleA: CrossModuleLinkPole;
  poleB: CrossModuleLinkPole;
}) {
  const backToDay = evidenceReturn(poleA, poleB);
  const [limit, setLimit] = useState(() =>
    Math.max(
      MAX_EVIDENCE_DAY_ROWS,
      days.findIndex((day) => day.key === backToDay) + 1,
    ),
  );
  const shown = days.slice(0, limit);
  const truncated = days.length > shown.length;

  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-style-caption text-subtle">
        {messages.crossModuleLink.daysNote}
        {truncated
          ? ` · ${messages.crossModuleLink.daysTruncated
              .replace("{shown}", String(shown.length))
              .replace("{total}", String(days.length))}`
          : ""}
      </p>
      <table
        className="mt-2 w-full text-style-caption tabular-nums"
        aria-label={messages.crossModuleLink.daysAria}
      >
        <thead>
          <tr className="text-subtle">
            <th scope="col" className="text-left font-normal">
              {messages.crossModuleLink.date}
            </th>
            <th
              scope="col"
              className={cn(
                "text-right font-bold",
                MODULE_TEXT_CLASS[poleA.module],
              )}
            >
              {poleA.label}
              <span className="block font-normal text-muted">{poleA.unit}</span>
            </th>
            <th
              scope="col"
              className={cn(
                "text-right font-bold",
                MODULE_TEXT_CLASS[poleB.module],
              )}
            >
              {poleB.label}
              <span className="block font-normal text-muted">{poleB.unit}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => (
            <EvidenceDayRow
              key={d.key}
              day={d}
              label={formatDayLabel(d.key)}
              poleA={poleA}
              poleB={poleB}
              restore={d.key === backToDay}
            />
          ))}
        </tbody>
      </table>
      {truncated && (
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          onClick={() => setLimit((n) => n + MAX_EVIDENCE_DAY_ROWS)}
        >
          {messages.crossModuleLink.showMore.replace(
            "{count}",
            String(Math.min(MAX_EVIDENCE_DAY_ROWS, days.length - shown.length)),
          )}
        </Button>
      )}
    </div>
  );
}

/** «Мовчання з гідністю» — окремий стан, не порожній список. */
function SilentBody({
  poleA,
  poleB,
  observations,
}: {
  poleA: CrossModuleLinkPole;
  poleB: CrossModuleLinkPole;
  observations: number;
}) {
  const clamped = Math.max(0, Math.min(observations, MIN_N));
  const pct = Math.round((clamped / MIN_N) * 100);
  // Поріг пройдено: даних досить, звʼязку немає. Смуга «10 з 10» тут нічого
  // не додає, а «Даних ще замало» було б неправдою.
  const enough = observations >= MIN_N;

  return (
    <div>
      <div className="flex items-center gap-1.5 text-style-caption font-semibold">
        <span className={MODULE_TEXT_CLASS[poleA.module]}>{poleA.label}</span>
        <span className="text-subtle" aria-hidden="true">
          ×
        </span>
        <span className={MODULE_TEXT_CLASS[poleB.module]}>{poleB.label}</span>
      </div>
      <p className="mt-2 text-style-label font-bold text-text">
        {messages.crossModuleLink.silentTitle}
      </p>
      <p className="mt-1 text-style-body leading-relaxed text-muted">
        {enough
          ? messages.crossModuleLink.silentEnoughBody.replace(
              "{n}",
              formatObservationsUk(observations),
            )
          : messages.crossModuleLink.silentBody}
      </p>
      {!enough && (
        <div className="mt-3 flex items-center gap-2.5">
          <div className="h-[3px] flex-1 overflow-hidden rounded-lg bg-panelHi">
            <div
              className="h-full rounded-lg bg-muted"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="shrink-0 text-style-caption tabular-nums text-muted">
            {clamped} {messages.crossModuleLink.progressOf} {MIN_N}{" "}
            {observationsWordUk(MIN_N)}
          </span>
        </div>
      )}
    </div>
  );
}

export function CrossModuleLinkCard({
  poleA,
  poleB,
  observations,
  strength,
  grade,
  weeks,
  checks,
  phrase,
  comparison,
  days,
  headingAs = "h2",
}: CrossModuleLinkCardProps) {
  const tier = gradeCrossModuleLink(
    grade?.n ?? observations,
    grade?.r ?? strength,
    checks,
  );
  const consent = useSyncExternalStore(
    subscribeAnalyticsConsent,
    getAnalyticsConsent,
    () => false,
  );
  const focusThanks = useRef(false);
  const [rated, setRated] = useState(false);
  const rate = (helpful: boolean) => {
    if (rated || !getAnalyticsConsent()) return;
    focusThanks.current = true;
    setRated(true);
    trackEvent(ANALYTICS_EVENTS.CROSS_MODULE_LINK_RATED, { helpful });
  };
  const amountsHidden = useBalanceHidden();
  const axis = (pole: CrossModuleLinkPole) => ({
    unit: pole.unit,
    hidden: amountsHidden && pole.module === "finyk",
    scale:
      pole.metric === "wellbeing" || pole.metric === "energy"
        ? SCORE_SCALE
        : undefined,
    format: pole.metric === "last_meal_eve" ? formatClock : undefined,
  });
  const points = (days ?? []).flatMap((d) =>
    d.a === undefined || d.b === undefined
      ? []
      : [{ key: d.key, x: d.a, y: d.b }],
  );
  const [daysOpen, setDaysOpen] = useState(() =>
    Boolean(evidenceReturn(poleA, poleB)),
  );

  return (
    <div>
      {tier === null ? (
        <SilentBody poleA={poleA} poleB={poleB} observations={observations} />
      ) : (
        <>
          <SectionHeading
            as={headingAs}
            size="lg"
            meta={
              weeks === undefined
                ? daysOfWindow(observations)
                : tierMeta(tier, observations, weeks)
            }
          >
            {linkTitle(poleA, poleB)}
          </SectionHeading>
          {/* Напрямок («…більше» чи «…менше») несе лише це речення. */}
          {phrase && (
            <p className="mt-2 text-style-body leading-snug text-text">
              {phrase}
            </p>
          )}
          {points.length > 1 && (
            <div className="mt-3">
              <LinkScatter
                points={points}
                axisX={axis(poleA)}
                axisY={axis(poleB)}
                label={`${linkTitle(poleA, poleB)}: ${daysOfWindow(observations)}. ${phrase ?? ""}`.trim()}
              />
            </div>
          )}
          {comparison && (
            <p className="mt-2 text-style-label font-semibold tnum text-text">
              {comparison}
            </p>
          )}
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
            {days && days.length > 0 && (
              <Button
                variant="text"
                className="-ml-2"
                aria-expanded={daysOpen}
                onClick={() => setDaysOpen((v) => !v)}
              >
                {daysOpen
                  ? messages.crossModuleLink.daysToggleClose
                  : messages.crossModuleLink.daysToggleOpen}
              </Button>
            )}
            <span className="ml-auto text-style-label text-muted">
              {messages.crossModuleLink.notCause.replace(
                "{tier}",
                tierWord(tier),
              )}
            </span>
          </div>

          {days && days.length > 0 && (
            <>
              {daysOpen && (
                <EvidenceDays days={days} poleA={poleA} poleB={poleB} />
              )}
              {daysOpen &&
                consent &&
                (rated ? (
                  <p
                    role="status"
                    tabIndex={-1}
                    ref={(node) => {
                      if (node && focusThanks.current) {
                        focusThanks.current = false;
                        node.focus({ preventScroll: true });
                      }
                    }}
                    className="mt-2 text-style-label text-muted focus-ring"
                  >
                    {messages.crossModuleLink.rated}
                  </p>
                ) : (
                  <div
                    role="group"
                    aria-label={messages.crossModuleLink.ratePrompt}
                    className="mt-3 flex flex-wrap items-center gap-2"
                  >
                    <span className="text-style-label text-muted">
                      {messages.crossModuleLink.ratePrompt}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => rate(true)}
                    >
                      {messages.crossModuleLink.helpful}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => rate(false)}
                    >
                      {messages.crossModuleLink.notHelpful}
                    </Button>
                  </div>
                ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
