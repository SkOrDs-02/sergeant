import { Icon } from "@shared/components/ui/Icon";
/**
 * Купа «Зараз» — перша з двох куп осі дії (A1, спека `hub-action-axis.md`),
 * у формі мови H (redesign v3): кожен пункт це рядок 56 px на hairline —
 * чекбокс 22 px, назва 16 / 600, підзаголовок 14 другим сірим, праворуч
 * дія з тонкою рамкою (`Button variant="outline"`, рішення власника
 * 2026-12-14; до того тиха `text`) із назвою-результатом.
 * Без смужки, чипа «Сержант» і «×».
 *
 * Cap за рішенням власника 2026-09-17: **3 розгорнуто + «ще N»**; рядок із
 * `severity: "danger"` завжди пробивається в трійку. Чекбокс закриває пункт
 * до кінця доби, і він переходить у «Закрито» (`ClosedTodayPile`).
 *
 * Стан купи приходить пропом `now` з `HubDashboard`: «Закрито» читає той
 * самий стан.
 *
 * Last validated: 2026-11-18
 * Status: Active
 */
import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@shared/components/ui/Button";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useAnnounce } from "@shared/components/ui/ScreenReaderAnnouncer";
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
import { usePublishHubDayCount } from "./hubDayCounts";
import type { NowItem } from "./nowItems";
import { ChecklistNowRows, type ChecklistNowProps } from "./ChecklistNowRows";
import {
  countNowItems,
  DUE_CHARGES_ROW_ID,
  HABIT_ROW_ID_PREFIX,
  HABITS_MORE_ROW_ID,
} from "./hubNowRows";

/** Скільки рядків видно без «ще N». */
export const NOW_PILE_VISIBLE = 3;

/**
 * Перші `cap` рядків, але `danger` не лишається у хвості: стабільний
 * розділ на дві групи зберігає порядок пріоритетів усередині кожної.
 */
export function promoteDanger(
  items: readonly NowItem[],
  cap: number,
): NowItem[] {
  const danger = items.filter((i) => i.severity === "danger");
  const rest = items.filter((i) => i.severity !== "danger");
  return [...danger, ...rest].slice(0, cap);
}

/**
 * Розкладає купу на видиму трійку і хвіст. Рядок «ще N звичок» — підсумок
 * звичок, а не окрема справа: місця в трійці він не займає і ходить разом
 * зі своїми звичками. Усі рядки звичок у трійці — він стоїть одразу за
 * ними; хоч одна звичка в хвості — він теж у хвості (знахідка зйомки
 * 2026-11-18: рядок ховався під «ще 1» окремо від звичок).
 */
export function splitNowPile(
  items: readonly NowItem[],
  cap: number,
): { visible: NowItem[]; tail: NowItem[] } {
  const isHabit = (i: NowItem) => i.id.startsWith(HABIT_ROW_ID_PREFIX);
  // Без жодного рядка звички «ще N» нема до чого чіплятись: звичайний рядок.
  const moreRow = items.some(isHabit)
    ? items.find((i) => i.id === HABITS_MORE_ROW_ID)
    : undefined;
  const ranked = moreRow ? items.filter((i) => i !== moreRow) : items;
  const visible = promoteDanger(ranked, cap);
  if (moreRow) {
    const lastHabit = visible.reduce(
      (last, i, idx) => (isHabit(i) ? idx : last),
      -1,
    );
    const allHabitsVisible = ranked
      .filter(isHabit)
      .every((h) => visible.includes(h));
    if (lastHabit >= 0 && allHabitsVisible) {
      visible.splice(lastHabit + 1, 0, moreRow);
    }
  }
  const tail = items.filter((i) => !visible.includes(i));
  return { visible, tail };
}

/** Назва-результат дії рядка: «Додати витрату», «Відкрити Рутину». */
export function actionLabel(item: NowItem): string {
  const a = item.action;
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
 * Видимий підпис кнопки рядка. Перехід у модуль усюди «Відкрити», як у
 * рядках кроків онбордингу поруч (рішення власника 2026-12-14): «Відкрити»
 * і «Відкрити Рутину» в одному списку читались як дві різні дії. Повна
 * назва з модулем лишається в `aria-label`.
 */
export function visibleActionLabel(item: NowItem): string {
  const full = actionLabel(item);
  return Object.values(MODULE_OPEN_CTA).includes(full)
    ? coreMessages.hub.nowPile.open
    : full;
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

interface NowRowProps {
  item: NowItem;
  onRun: (item: NowItem) => void;
  onCheck: (item: NowItem) => void;
}

function NowRow({ item, onRun, onCheck }: NowRowProps) {
  const label = actionLabel(item);
  const box = item.checkbox;
  // Чекбокс звички ВІДМІЧАЄ її (П-16 (А) 2026-11-18), решти рядків — ховає
  // підказку до кінця доби: доступні імена різні. Рядок «ще N звичок»
  // чекбокса не має, на його місці порожня колонка тієї самої ширини.
  const checkLabel =
    box?.kind === "habit"
      ? `${coreMessages.hub.nowPile.checkHabit}: ${item.title}`
      : `${coreMessages.hub.nowPile.check}: ${item.title}`;
  return (
    <li data-testid="now-row" className="flex min-h-14 items-center gap-3 py-2">
      {box?.kind === "none" ? (
        <span aria-hidden className="-m-[11px] h-11 w-11 shrink-0" />
      ) : (
        <button
          type="button"
          role="checkbox"
          aria-checked={false}
          aria-label={checkLabel}
          onClick={() => onCheck(item)}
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
        className="min-w-11 min-h-[44px] flex flex-1 items-center gap-2 text-left rounded-lg focus-ring"
        onClick={() => onRun(item)}
        aria-label={`${box?.kind === "habit" ? coreMessages.hub.nowPile.habitHistory : label}: ${item.title}`}
      >
        <span className="min-w-0 flex-1 pl-2">
          <span
            className={
              item.severity === "danger"
                ? "block text-style-body font-semibold leading-snug text-danger-strong"
                : "block text-style-body font-semibold leading-snug text-text"
            }
          >
            {item.title}
          </span>
          {item.body && (
            <span className="mt-0.5 block text-style-label text-muted">
              {item.body}
            </span>
          )}
        </span>
        <span
          aria-hidden="true"
          className="max-w-[45%] text-style-label text-muted"
        >
          {item.action.kind === "open_module" ? (
            <Icon name="chevron-right" size="sm" aria-hidden />
          ) : (
            visibleActionLabel(item)
          )}
        </span>
      </button>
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
}

export function NowPile({
  now,
  onOpenTarget,
  checklist,
  onCheckHabit,
}: NowPileProps) {
  const { items, check } = now;
  const runAction = useRunAction(onOpenTarget);
  const { announce } = useAnnounce();
  const [tailOpen, setTailOpen] = useState(false);
  const total = countNowItems(
    items.filter(
      (item) =>
        item.checkbox?.kind === "habit" ||
        item.id === HABITS_MORE_ROW_ID ||
        item.id === DUE_CHARGES_ROW_ID,
    ),
  );
  const tips = countNowItems(items) - total;
  usePublishHubDayCount("now", total);

  const { visible, tail } = useMemo(
    () => splitNowPile(items, NOW_PILE_VISIBLE),
    [items],
  );
  // «ще N» рахує сховані справи, як «зараз N» у шапці: рядок «ще 2 звички»
  // у хвості — це дві справи.
  const hiddenCount = countNowItems(tail);

  // Подія і джерело колишньої картки «Зараз» лишаються на верхньому рядку:
  // дашборди осі дії рахують саме їх (`analyticsEvents.hubAxis.ts`).
  const run = useCallback(
    (item: NowItem) => {
      const top = item === visible[0];
      if (top) {
        trackEvent(ANALYTICS_EVENTS.TODAY_FOCUS_CTA_CLICKED, {
          rec_id: item.id,
          module: item.module,
          kind: "primary",
          has_pwa_action: item.action.kind === "module_action",
        });
      }
      runAction(item, top ? "today_focus_cta" : "now_pile");
    },
    [runAction, visible],
  );

  // Рядок зникає разом зі сфокусованим чекбоксом, тож фокус переносимо на
  // заголовок купи до розмонтування, інакше він падає на <body>.
  const onCheck = useCallback(
    (item: NowItem) => {
      document
        .getElementById("now-pile-heading")
        ?.focus({ preventScroll: true });
      if (item.checkbox?.kind === "habit") {
        // Звичка не йде в «Закрито»: вона відмічена, рядок зникає сам, а
        // результат каже тост із «Скасувати».
        onCheckHabit?.(item.checkbox.habitId);
        return;
      }
      check(item);
      announce(coreMessages.hub.nowPile.checked);
    },
    [check, announce, onCheckHabit],
  );

  const hasChecklist = Boolean(checklist && checklist.steps.length > 0);
  const rows = tailOpen ? [...visible, ...tail] : visible;

  return (
    <section aria-labelledby="now-pile-heading">
      <SectionHeading
        as="h2"
        size="lg"
        id="now-pile-heading"
        tabIndex={-1}
        className="focus:outline-none"
        meta={
          tips > 0
            ? `${coreMessages.hub.nowPile.tips} · ${tips}`
            : total > 0
              ? `${coreMessages.hub.nowPile.tasks} · ${total}`
              : undefined
        }
      >
        {coreMessages.hub.nowPile.heading}
      </SectionHeading>

      {rows.length === 0 && !hasChecklist ? (
        <p data-testid="now-empty" className="mt-2 text-style-body text-muted">
          {coreMessages.hub.nowPile.empty}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line border-y border-line">
          {rows.map((item) => (
            <NowRow key={item.id} item={item} onRun={run} onCheck={onCheck} />
          ))}
        </ul>
      )}

      {/* Спільний перемикач на обидва стани: той самий DOM-вузол, тож фокус
          клавіатури не губиться при перемиканні. Розгорнутий хвіст нічого
          не ховає, тож «ще N» зникає (зйомка 2026-11-18: «ще 1» після
          розгортання). Видимий текст стану заборонений UI-каноном
          (`textStateLabel`): стан несуть шеврон і `aria-expanded`, а
          «Згорнути» — лише доступне імʼя. */}
      {tail.length > 0 && (
        <Button
          variant="text"
          onClick={() => setTailOpen((open) => !open)}
          aria-expanded={tailOpen}
          aria-label={tailOpen ? coreMessages.actions.collapse : undefined}
          className="-ml-2 mt-1"
        >
          {!tailOpen && `${coreMessages.hub.nowPile.more} ${hiddenCount}`}
          <MorphChevron open={tailOpen} className="text-subtle" />
        </Button>
      )}
      {hasChecklist && checklist && (
        <details className="mt-2 border-t border-line">
          <summary className="focus-ring min-h-11 cursor-pointer py-3 text-style-label text-muted">
            {coreMessages.hub.nowPile.moduleSettings} · {checklist.steps.length}
          </summary>
          <ul className="divide-y divide-line">
            <ChecklistNowRows {...checklist} />
          </ul>
        </details>
      )}
    </section>
  );
}
