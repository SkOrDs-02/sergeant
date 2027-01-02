// Status: Active. Вимірювання локального стенда в мілісекундах.
type Span = { start: number; end: number | null; release: number | null };
/** Інтервали впорядковано за початком. null означає незавершену дію на момент відповіді. */
export function summarizePoolTrace(
  start: number,
  end: number,
  spans: readonly Span[],
) {
  // Враховуємо лише завершені до відповіді очікування. Інтервали в порядку початку.
  let cursor = start;
  let wait = 0;
  let pending = 0;
  let heldAtFinish = 0;
  let covered = 0;
  let coveredUntil = start;
  for (const span of spans) {
    if (span.end === null) {
      pending++;
      continue;
    }
    // Об’єднання від початку очікування до повернення клієнта в пул.
    // Якщо з’єднання ще зайняте, обрізаємо інтервал на момент відповіді.
    if (span.release === null) heldAtFinish++;
    const until = span.release ?? end;
    if (until > coveredUntil) {
      covered += until - Math.max(span.start, coveredUntil);
      coveredUntil = until;
    }
    if (span.end > cursor) {
      wait += span.end - Math.max(cursor, span.start);
      cursor = span.end;
    }
  }
  return {
    calls: spans.length,
    pending,
    totalMs: end - start,
    waitingMs: wait,
    otherMs: end - start - wait,
    heldAtFinish,
    heldWithoutWaitMs: covered - wait,
    outsidePoolMs: end - start - covered,
  };
}

// Найдовший відрізок запиту без спрацювання таймера понад його період.
// Міряє запізнення таймера, зокрема через планувальник ОС, а не час CPU.
export function maxTimerOverrun(
  start: number,
  end: number,
  ticks: readonly number[],
  period: number,
) {
  let last = start;
  let max = 0;
  for (const tick of ticks) {
    if (tick <= start) continue;
    if (tick >= end) break;
    max = Math.max(max, tick - last - period);
    last = tick;
  }
  return Math.max(max, end - last - period);
}
