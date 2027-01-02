/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * «Запитати про це» на картці звʼязку: чернетка для чату. Усі числа й дні в
 * ній порахував код, тож модель пояснює, а не рахує.
 */
import { isFinykBalanceHidden } from "@finyk/lib/balanceVisibility";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { messages } from "@shared/i18n/uk";
import { deviceDayKey } from "@sergeant/shared";
import { rank } from "../lib/chatActions/crossActions/dailySeriesStats";
import type {
  CrossModuleLinkCardProps,
  CrossModuleLinkDay,
  CrossModuleLinkPole,
} from "./CrossModuleLinkCard";
import { daysOfWindow, linkTitle } from "./crossModuleLinkCopy";

const MAX_ODD_DAYS = 3;

/**
 * Дні, що найбільше суперечать напрямку збігу: одна величина серед вищих, а
 * друга не там, де її чекає `r`. Рахуються на рангах, як і сам збіг.
 */
export function oddDays(
  days: readonly CrossModuleLinkDay[],
  r: number,
  today: string,
): CrossModuleLinkDay[] {
  const closed = days.flatMap((day) =>
    day.key === today || day.a === undefined || day.b === undefined
      ? []
      : [{ day, a: day.a, b: day.b }],
  );
  const mid = (closed.length + 1) / 2;
  const ra = rank(closed.map((d) => d.a));
  const rb = rank(closed.map((d) => d.b));
  return closed
    .map(({ day }, i) => ({
      day,
      against: -Math.sign(r) * ((ra[i] ?? mid) - mid) * ((rb[i] ?? mid) - mid),
    }))
    .filter((d) => d.against > 0)
    .sort((x, y) => y.against - x.against)
    .slice(0, MAX_ODD_DAYS)
    .map((d) => d.day);
}

export function linkDraft(
  link: Pick<
    CrossModuleLinkCardProps,
    | "poleA"
    | "poleB"
    | "observations"
    | "strength"
    | "phrase"
    | "comparison"
    | "days"
  >,
  hideMoney: boolean,
): string {
  const copy = messages.crossModuleLink;
  const { poleA, poleB } = link;
  const hidden =
    hideMoney && (poleA.module === "finyk" || poleB.module === "finyk");
  const value = (pole: CrossModuleLinkPole, v: string) =>
    pole.metric
      ? copy.metricAverage[pole.metric].replace("{v}", v)
      : `${v} ${pole.unit}`;
  const odd = oddDays(link.days ?? [], link.strength, deviceDayKey()).map(
    (d) => {
      const date = formatDayKeyUk(d.key, { relative: false });
      return hidden
        ? date
        : `${date} (${value(poleA, d.valueA)}, ${value(poleB, d.valueB)})`;
    },
  );
  return [
    copy.askIntro.replace("{title}", linkTitle(poleA, poleB)),
    `${link.phrase ?? ""}. ${copy.askDays.replace("{days}", daysOfWindow(link.observations))}`,
    ...(link.comparison && !hidden ? [`${link.comparison}.`] : []),
    ...(odd.length > 0 ? [copy.askOdd.replace("{days}", odd.join("; "))] : []),
    copy.askQuestion,
  ].join("\n");
}

export function discussLink(link: Parameters<typeof linkDraft>[0]): void {
  emitHubBus("openChat", {
    message: linkDraft(link, isFinykBalanceHidden()),
    autoSend: false,
  });
}
