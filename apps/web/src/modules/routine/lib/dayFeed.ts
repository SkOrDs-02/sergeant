/**
 * Status: Active
 *
 * Порядок стрічки одного дня: невиконане першим, далі «Не зміг» і виконане,
 * потім тренування й підписки власними групами (рішення власника 2026-12-22).
 * Для тижня й місяця діють групи домену (`groupEventsForList`).
 */
import type { HabitSkip } from "@sergeant/routine-domain";
import { messages } from "@shared/i18n/uk";
import type { HubCalendarEvent } from "./types";

export type FeedItem =
  | { kind: "header"; label: string; count?: number }
  | { kind: "event"; e: HubCalendarEvent };

type Skips = Record<string, Record<string, HabitSkip>> | undefined;

export function isSkipped(e: HubCalendarEvent, skips: Skips): boolean {
  return Boolean(e.habitId && !e.completed && skips?.[e.habitId]?.[e.date]);
}

export function groupedFeed(
  grouped: readonly (readonly [string, HubCalendarEvent[]])[],
): FeedItem[] {
  return grouped.flatMap(([label, rows]) => [
    { kind: "header" as const, label },
    ...rows.map((e) => ({ kind: "event" as const, e })),
  ]);
}

export function singleDayFeed(
  grouped: readonly (readonly [string, HubCalendarEvent[]])[],
  skips: Skips,
  day: { dayKey: string; todayKey: string },
): FeedItem[] {
  const copy = messages.routine.dayFeed;
  const habits = grouped.flatMap(([, rows]) => rows.filter((e) => e.habitId));
  const open = habits.filter((e) => !e.completed && !isSkipped(e, skips));
  const closed = [
    ...habits.filter((e) => isSkipped(e, skips)),
    ...habits.filter((e) => e.completed),
  ];
  const openLabel =
    day.dayKey > day.todayKey
      ? copy.planned
      : day.dayKey < day.todayKey
        ? copy.unmarked
        : copy.left;

  const items: FeedItem[] = [];
  const push = (label: string, rows: HubCalendarEvent[], count?: number) => {
    if (rows.length === 0) return;
    items.push({
      kind: "header",
      label,
      ...(count !== undefined ? { count } : {}),
    });
    for (const e of rows) items.push({ kind: "event", e });
  };
  push(openLabel, open, open.length);
  push(open.length > 0 ? copy.rest : copy.all, closed);
  for (const [label, rows] of grouped)
    push(
      label,
      rows.filter((e) => !e.habitId),
    );
  return items;
}
