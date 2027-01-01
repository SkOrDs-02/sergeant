/**
 * Перша купа осі дії (A1, спека `hub-action-axis.md`), розведена на дві
 * секції (рішення власника 2026-12-22): «Зараз» і «Варто знати».
 *
 * Один знак для одного стану: квадрат має лише справа, яку можна зробити
 * (звичка дня). Порада чи майбутнє списання квадрата не мають: рядок веде
 * до дії, хрестик ховає нагадування до завтра, і воно стоїть унизу в
 * «Закрито» без галочки (`ClosedTodayPile`). Перевищений ліміт це стан, а
 * не нагадування: сховати його не можна.
 *
 * «Варто знати» показує два рядки + «Ще N»; рядки з `severity: "danger"`
 * видно всі, навіть коли їх більше двох.
 *
 * Стан купи приходить пропом `now` з `HubDashboard`: «Закрито» читає той
 * самий стан.
 *
 * Last validated: 2026-12-22
 * Status: Active
 */
import { Icon } from "@shared/components/ui/Icon";
import { useCallback, useEffect, useRef, useState } from "react";
import { pluralHabits } from "@sergeant/shared";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { Button } from "@shared/components/ui/Button";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { NavRow } from "@shared/components/ui/NavRow";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useAnnounce } from "@shared/components/ui/ScreenReaderAnnouncer";
import { cn } from "@shared/lib/ui/cn";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import {
  openHubModuleWithAction,
  isHubModuleId,
  type HubModuleAction,
} from "@shared/lib/modules/hubNav";
import { getModulePrimaryAction } from "@shared/lib/modules/moduleQuickActions";
import { coreMessages } from "@shared/i18n/uk.core";
import { MODULE_OPEN_CTA } from "../../insights/dashboardFocus";
import { ANALYTICS_EVENTS, trackEvent } from "../../observability/analytics";
import type { UseNowItemsResult } from "./useNowItems";
import type { NowItem } from "./nowItems";
import { ChecklistNowRows, type ChecklistNowProps } from "./ChecklistNowRows";
import {
  countNowItems,
  HABIT_ROW_ID_PREFIX,
  HABITS_MORE_ROW_ID,
} from "./hubNowRows";

/** Скільки рядків «Варто знати» видно без «Ще N». */
export const TIPS_VISIBLE = 2;

/**
 * Перші `cap` рядків, але жоден `danger` не лишається у хвості: стабільний
 * розділ на дві групи зберігає порядок пріоритетів усередині кожної.
 */
export function promoteDanger(
  items: readonly NowItem[],
  cap: number,
): NowItem[] {
  const danger = items.filter((i) => i.severity === "danger");
  const rest = items.filter((i) => i.severity !== "danger");
  return [...danger, ...rest].slice(0, Math.max(cap, danger.length));
}

/** Справа (звичка дня чи підсумок «ще N звичок»), а не порада. */
function isTask(item: NowItem): boolean {
  return (
    item.id.startsWith(HABIT_ROW_ID_PREFIX) || item.id === HABITS_MORE_ROW_ID
  );
}

/** Назва-результат дії рядка: «Додати витрату», «Відкрити Рутину». */
export function actionLabel(item: NowItem): string {
  const a = item.action;
  if (a.kind === "navigate" && a.label) return a.label;
  if (a.kind === "choose_muscle") return "Обрати групу мʼязів";
  if (a.kind === "module_action") {
    return (
      getModulePrimaryAction(a.module)?.label ??
      MODULE_OPEN_CTA[a.module] ??
      coreMessages.hub.nowPile.open
    );
  }
  if (a.kind === "open_module") {
    return MODULE_OPEN_CTA[a.module] ?? coreMessages.hub.nowPile.open;
  }
  if (a.kind === "open_week_report") {
    return coreMessages.hub.nowPile.openWeekReport;
  }
  return coreMessages.hub.nowPile.open;
}

/**
 * Куди веде рядок. `open_module` іде через проп із головної (той самий
 * `openInsightTarget`, що обслуговував акордеон): він знає про hash, але
 * лише для id МОДУЛЯ. Вид хабу, не модуль, — це окремі види дії:
 * `open_week_report` (подія шини) і `navigate` (`/?tab=reports`).
 * Імперативна дія — через шину з джерелом `now_pile`.
 */
function useRunAction(onOpenTarget: (module: string, hash?: string) => void) {
  const navigate = useNavigate();
  return useCallback(
    (item: NowItem, source: "today_focus_cta" | "now_pile") => {
      const a = item.action;
      switch (a.kind) {
        case "module_action":
          if (isHubModuleId(a.module)) {
            openHubModuleWithAction(
              a.module,
              a.action as HubModuleAction,
              source,
            );
          }
          return;
        case "open_module":
          onOpenTarget(a.module, a.hash);
          return;
        case "open_week_report":
          // Слухач — `HubInsightsBlock`: розгортає блок і веде до рядків
          // тижня. Коли блок вимкнено в налаштуваннях, `useNowItems`
          // підміняє дію ще до цього місця.
          emitHubBus("openWeekReport", undefined);
          return;
        case "navigate":
          void navigate(a.path);
          return;
        case "open_chat":
          emitHubBus("openChat", { message: a.prompt, autoSend: false });
          return;
        case "callback":
          a.fn();
          return;
      }
    },
    [navigate, onOpenTarget],
  );
}

interface RowProps {
  item: NowItem;
  onRun: (item: NowItem) => void;
}

/** Рядок звички: квадрат відмічає її (П-16 (А)), тап по назві веде в історію. */
function TaskRow({
  item,
  onRun,
  onCheck,
}: RowProps & { onCheck: (item: NowItem, habitId: string) => void }) {
  const copy = coreMessages.hub.nowPile;
  const habitId =
    item.checkbox?.kind === "habit" ? item.checkbox.habitId : null;
  return (
    <li data-testid="now-row" className="flex min-h-14 items-center gap-3 py-1">
      {habitId === null ? (
        <span aria-hidden className="-m-[11px] h-11 w-11 shrink-0" />
      ) : (
        <button
          type="button"
          role="checkbox"
          aria-checked={false}
          aria-label={`${copy.checkHabit}: ${item.title}`}
          onClick={() => onCheck(item, habitId)}
          className="-m-[11px] flex h-11 w-11 shrink-0 items-center justify-center rounded-lg focus-ring"
        >
          <span
            aria-hidden
            className="h-[22px] w-[22px] rounded-[5px] border-2 border-control"
          />
        </button>
      )}
      <button
        type="button"
        className="flex min-h-[44px] min-w-11 flex-1 items-center gap-2 rounded-lg text-left focus-ring"
        onClick={() => onRun(item)}
        aria-label={`${habitId === null ? actionLabel(item) : copy.habitHistory}: ${item.title}`}
      >
        <span className="min-w-0 flex-1 pl-2">
          <span className="block text-style-body font-semibold leading-snug text-text">
            {item.title}
          </span>
          {item.body && (
            <span className="mt-0.5 block text-style-label text-muted">
              {item.body}
            </span>
          )}
        </span>
        <Icon
          name="chevron-right"
          size="sm"
          className="text-muted"
          aria-hidden
        />
      </button>
    </li>
  );
}

// Повертаємо фокус лише для того самого запису Головної в історії.
let checklistReturn: { key: string; id: string } | undefined;
let tipReturn: { key: string; id: string; expanded: boolean } | undefined;

/** Рядок поради: весь рядок веде до дії, хрестик ховає до завтра. */
function TipRow({
  item,
  onRun,
  onHide,
  restore,
}: RowProps & { restore: boolean; onHide: (item: NowItem) => void }) {
  const [choosing, setChoosing] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const choices =
    item.action.kind === "choose_muscle" ? item.action.choices : null;
  useEffect(() => {
    if (!restore || !tipReturn) return;
    tipReturn = undefined;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [restore]);
  return (
    <li data-testid="tip-row" className="flex min-h-14 items-center gap-2 py-1">
      <div className="min-w-0 flex-1">
        <button
          ref={ref}
          aria-expanded={choices ? choosing : undefined}
          type="button"
          className="min-h-[44px] w-full rounded-lg text-left focus-ring"
          onClick={() => (choices ? setChoosing(!choosing) : onRun(item))}
          aria-label={`${actionLabel(item)}: ${item.title}`}
        >
          <span
            className={cn(
              "block text-style-body font-semibold leading-snug",
              item.severity === "danger" ? "text-danger-strong" : "text-text",
            )}
          >
            {item.title}
          </span>
          {item.body && (
            <span className="mt-0.5 block text-style-label text-muted">
              {item.body}
            </span>
          )}
          {(choices ||
            (item.action.kind === "navigate" && item.action.label)) && (
            <span className="mt-1 flex items-center gap-1 text-style-label font-semibold text-text">
              {actionLabel(item)}
              {choices ? (
                <MorphChevron open={choosing} />
              ) : (
                <Icon name="chevron-right" size="sm" aria-hidden />
              )}
            </span>
          )}
        </button>
        {choosing &&
          choices?.map((choice) => (
            <button
              type="button"
              key={choice.path}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg text-left text-style-body text-text focus-ring"
              onClick={() =>
                onRun({ ...item, action: { kind: "navigate", ...choice } })
              }
            >
              {choice.label}
              <Icon name="chevron-right" size="sm" aria-hidden />
            </button>
          ))}
      </div>
      {item.checkbox?.kind !== "none" && (
        <button
          type="button"
          onClick={() => onHide(item)}
          aria-label={`${item.pauseSince !== undefined ? coreMessages.hub.nowPile.hidePause : coreMessages.hub.nowPile.hide}: ${item.title}`}
          className="-mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted focus-ring"
        >
          <Icon name="close" size="sm" aria-hidden />
        </button>
      )}
    </li>
  );
}

export interface NowPileProps {
  /** Стан купи з `useNowItems`, піднятий у `HubDashboard`. */
  now: UseNowItemsResult;
  /** `openInsightTarget` з `useHubDashboardState` — id модуля й, за потреби, hash усередині нього. */
  onOpenTarget: (module: string, hash?: string) => void;
  /** Незроблені кроки онбордингу - рядки над рештою купи. */
  checklist?: ChecklistNowProps | undefined;
  /**
   * Відмітка звички з рядка (П-16 (А)): `checkInHabitFromHub` з тостом
   * «Скасувати» і тією самою винагородою моменту, що в модулі (П-17 (А)).
   */
  onCheckHabit?: ((habitId: string) => void) | undefined;
  /** Непрочитаний випуск «Що нового»: останній рядок «Варто знати». */
  news?: { title: string; onOpen: () => void } | undefined;
}

/**
 * Рядок зникає разом зі сфокусованою кнопкою, тож фокус переносимо на
 * заголовок до розмонтування, інакше він падає на <body>.
 */
function focusPileHeading() {
  document.getElementById("now-pile-heading")?.focus({ preventScroll: true });
}

export function NowPile({
  now,
  onOpenTarget,
  checklist,
  onCheckHabit,
  news,
}: NowPileProps) {
  const copy = coreMessages.hub.nowPile;
  const { items, check, habitsClosed } = now;
  const runAction = useRunAction(onOpenTarget);
  const { announce } = useAnnounce();
  const location = useLocation();
  const navigationType = useNavigationType();
  const [returnTo] = useState(() =>
    navigationType === "POP" && tipReturn?.key === location.key
      ? tipReturn
      : undefined,
  );
  const [tailOpen, setTailOpen] = useState(returnTo?.expanded ?? false);
  const { collapse } = coreMessages.actions;

  const tasks = items.filter(isTask);
  const taskCount = countNowItems(tasks);
  const tips = items.filter((item) => !isTask(item));
  const visibleTips = promoteDanger(tips, TIPS_VISIBLE);
  const tail = tips.filter((item) => !visibleTips.includes(item));
  const topItem = tasks[0] ?? visibleTips[0];

  // Подія і джерело колишньої картки «Зараз» лишаються на верхньому рядку:
  // дашборди осі дії рахують саме їх (`analyticsEvents.hubAxis.ts`).
  const topId = topItem?.id;
  const run = (item: NowItem) => {
    const top = item.id === topId;
    if (top) {
      trackEvent(ANALYTICS_EVENTS.TODAY_FOCUS_CTA_CLICKED, {
        rec_id: item.id,
        module: item.module,
        kind: "primary",
        has_pwa_action: item.action.kind === "module_action",
      });
    }
    if (item.action.kind === "navigate" && item.action.label)
      tipReturn = { key: location.key, id: item.id, expanded: tailOpen };
    runAction(item, top ? "today_focus_cta" : "now_pile");
  };

  // Звичка-лічильник нижче цілі лишається у списку, і фокус лишається на її
  // квадраті. На заголовок він іде, лише коли рядок зник разом із кнопкою.
  const checkedId = useRef<string | null>(null);
  useEffect(() => {
    const id = checkedId.current;
    if (id === null || items.some((item) => item.id === id)) return;
    checkedId.current = null;
    if (document.activeElement === document.body) focusPileHeading();
  }, [items]);

  const onCheck = useCallback(
    (item: NowItem, habitId: string) => {
      checkedId.current = item.id;
      // Звичка не йде в «Закрито»: вона відмічена, рядок зникає сам, а
      // результат каже тост із «Скасувати».
      onCheckHabit?.(habitId);
    },
    [onCheckHabit],
  );

  const onHide = useCallback(
    (item: NowItem) => {
      focusPileHeading();
      check(item);
      announce(item.pauseSince !== undefined ? copy.hiddenPause : copy.hidden);
    },
    [check, announce, copy],
  );

  const stepsRef = useRef<HTMLDetailsElement>(null);
  const waitingForSteps = useRef<typeof checklistReturn>(undefined);
  const hasChecklist = Boolean(checklist && checklist.steps.length > 0);
  useEffect(() => {
    if (navigationType !== "POP") return;
    const pending = waitingForSteps.current;
    const origin = pending ?? checklistReturn;
    if (!origin || origin.key !== location.key) return;
    checklistReturn = undefined;
    waitingForSteps.current = undefined;
    // Дані можуть надійти після першого кадру. Не забираємо фокус,
    // якщо людина за цей час уже перейшла до іншої дії.
    if (pending && document.activeElement?.id !== "now-pile-heading") return;
    const details = stepsRef.current;
    if (!details) {
      waitingForSteps.current = origin;
      focusPileHeading();
      return;
    }
    const { id } = origin;
    details.open = true;
    const target =
      details.querySelector<HTMLButtonElement>(
        `[data-step-id="${id}"] button`,
      ) ?? details.querySelector("summary");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  }, [location.key, navigationType, hasChecklist]);

  return (
    <div className="space-y-6">
      <section aria-labelledby="now-pile-heading">
        <SectionHeading
          as="h2"
          size="lg"
          id="now-pile-heading"
          tabIndex={-1}
          className="focus:outline-none"
          meta={
            taskCount > 0
              ? `${taskCount} ${pluralHabits(taskCount)}`
              : undefined
          }
        >
          {copy.heading}
        </SectionHeading>
        {tasks.length > 0 ? (
          <ul className="mt-1 divide-y divide-line">
            {tasks.map((item) => (
              <TaskRow
                key={item.id}
                item={item}
                onRun={run}
                onCheck={onCheck}
              />
            ))}
          </ul>
        ) : (
          <p
            data-testid="now-empty"
            className="mt-2 text-style-body text-muted"
          >
            {habitsClosed ? copy.habitsClosed : copy.empty}
          </p>
        )}
      </section>

      {(tips.length > 0 || news) && (
        <section aria-labelledby="tips-pile-heading">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <h2
              id="tips-pile-heading"
              className="text-style-body font-bold text-text"
            >
              {copy.tips}
            </h2>
            {/* Той самий DOM-вузол на обидва стани, тож фокус клавіатури не
                губиться. Стан несуть шеврон і `aria-expanded`, «Згорнути»
                лише доступне імʼя (`textStateLabel`). */}
            {tail.length > 0 && (
              <Button
                variant="text"
                onClick={() => setTailOpen((open) => !open)}
                aria-expanded={tailOpen}
                aria-label={tailOpen ? collapse : undefined}
                className="-mr-2 shrink-0"
              >
                {!tailOpen &&
                  `${copy.more} ${countNowItems(tail) || tail.length}`}
                <MorphChevron open={tailOpen} className="text-subtle" />
              </Button>
            )}
          </div>
          <ul className="divide-y divide-line">
            {(tailOpen ? [...visibleTips, ...tail] : visibleTips).map(
              (item) => (
                <TipRow
                  restore={returnTo?.id === item.id}
                  key={item.id}
                  item={item}
                  onRun={run}
                  onHide={onHide}
                />
              ),
            )}
            {news && (
              <li data-testid="whats-new-row">
                <NavRow
                  title={copy.whatsNew}
                  // Розмір пояснення як у порад над цим рядком.
                  caption={
                    <span className="text-style-label">{news.title}</span>
                  }
                  onClick={news.onOpen}
                />
              </li>
            )}
          </ul>
        </section>
      )}

      {hasChecklist && checklist && (
        <details ref={stepsRef} className="group border-t border-line">
          <summary className="focus-ring flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-3 text-style-label text-text [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 text-balance wrap-break-word">
              {copy.firstSteps[checklist.moduleId]}&nbsp;·&nbsp;
              {checklist.steps.length}
            </span>
            <Icon
              name="chevron-right"
              size="sm"
              className="shrink-0 group-open:rotate-90"
              aria-hidden
            />
          </summary>
          <ul className="divide-y divide-line">
            <ChecklistNowRows
              {...checklist}
              onNavigate={(id) => {
                checklistReturn = { key: location.key, id };
              }}
            />
          </ul>
        </details>
      )}
    </div>
  );
}
