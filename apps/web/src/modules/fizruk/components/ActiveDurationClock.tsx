/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Годинник тривалості активного тренування. Тік (раз на секунду) живе ТУТ,
 * у листовому компоненті: раніше `setNow` стояв у корені
 * `useWorkoutsOrchestrator`, і щосекунди перемальовувалась уся сесія (рядки
 * підходів, каталог). Для завершеної сесії чи ретро-режиму (кінець відомий,
 * тривалість стала) інтервалу немає зовсім.
 */
import { useEffect, useState } from "react";
import { formatActiveDuration } from "../pages/Workouts.helpers";

export interface ActiveDurationClockProps {
  readonly startedAt: string | null | undefined;
  /** Відомий кінець (завершено або ретро) — тоді тривалість стала й без тіку. */
  readonly endedAt: string | null | undefined;
}

export function ActiveDurationClock(props: ActiveDurationClockProps) {
  const ticking = Boolean(props.startedAt) && !props.endedAt;
  // `key` по стану тіку: перехід «без тіку -> живий» перемонтовує годинник, і
  // початкове `now` свіже одразу, а не застаріле до першої секунди.
  return (
    <Clock key={ticking ? "live" : "static"} {...props} ticking={ticking} />
  );
}

function Clock({
  startedAt,
  endedAt,
  ticking,
}: ActiveDurationClockProps & { ticking: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  return <>{formatActiveDuration(startedAt, endedAt, now) ?? "00:00"}</>;
}
