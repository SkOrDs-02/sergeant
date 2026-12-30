/**
 * Last validated: 2026-05-21
 * Status: Active
 *
 * Phase 6.7 — persistent PR summary for the Fizruk Dashboard hero badge.
 *
 * Returns the most-recent personal record (max raw `weightKg` per
 * `exerciseId`) across all completed workouts within the last
 * {@link PR_WINDOW_DAYS} days. The companion to
 * `usePrPendingInsight` — that hook fires *during/after* a session
 * when the user is *close* to a PR, this one persists a small badge
 * on the hero that says "PR · {exercise} · {weightKg} кг" after the
 * fact so the achievement stays visible until it goes stale.
 *
 * Why this lives next to `usePrPendingInsight` (and not as a reuse of
 * it): they answer different questions. `usePrPendingInsight` looks at
 * the *current/last* session and a proximity threshold to drive a
 * nudge; this hook scans *all* sessions in the window for the actual
 * date a PR was set. The two pieces of data don't compose cleanly, so
 * a small dedicated derivation reads better than overloading the
 * insight hook.
 *
 * Uses DEVICE day boundaries (ADR-0078) via `deviceDayKey` so "сьогодні / 2
 * дні тому" matches the calendar the user sees on their phone, also
 * abroad.
 */

import { useMemo } from "react";
import { isWorkingSet } from "@sergeant/fizruk-domain";
import type { Workout } from "@sergeant/fizruk-domain/domain";
import { deviceDayKey } from "@sergeant/shared";

/**
 * Cap the lookback window so a 6-month-old PR doesn't sit on the hero
 * forever. Anything older than 30 days fades from the recency cache
 * entirely (the consumer additionally hides the badge past 14 days to
 * keep the surface fresh; the larger 30-day store leaves room for a
 * future "PR history" view without a second pass over the data).
 */
const PR_WINDOW_DAYS = 30;

export interface PrLatest {
  /** Display name (Ukrainian), e.g. "Жим лежачи". */
  readonly exerciseName: string;
  /** Raw weight in kilograms — already validated finite and > 0. */
  readonly weightKg: number;
  /** Whole days between the PR's device-local day and today (device). */
  readonly daysAgo: number;
}

/**
 * Difference in whole days between two `YYYY-MM-DD` day keys.
 * Returns `0` when both keys are the same day, positive when `b` is
 * older. Falls back to `Number.POSITIVE_INFINITY` on malformed input so
 * the caller's window check still filters the entry out.
 */
function diffDaysKeys(today: string, past: string): number {
  // `YYYY-MM-DD` parses safely at noon UTC to dodge DST edge cases; we
  // only care about whole-day deltas so the small UTC drift never
  // crosses a day boundary.
  const a = Date.parse(`${today}T12:00:00Z`);
  const b = Date.parse(`${past}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.round((a - b) / 86_400_000);
}

interface PrCandidate {
  readonly exerciseId: string;
  readonly exerciseName: string;
  readonly weightKg: number;
  readonly dayKey: string;
  readonly endedAtMs: number;
  /** Перевищив раніший результат: перший запис вправи рекордом не є. */
  readonly beaten: boolean;
}

/**
 * Walk completed workouts once, return the PR-setting set per exercise
 * (the first time the all-time max was reached). Iterating from oldest
 * to newest means we keep the *original* PR date, not a later session
 * that merely matched the same weight. The first logged weight of an
 * exercise has nothing to beat, so it is kept but not marked `beaten`.
 */
function collectPrSets(workouts: readonly Workout[]): PrCandidate[] {
  // Sort oldest → newest so the first time a weight is set wins ties.
  const sorted = [...workouts]
    .filter((w) => !!w.endedAt)
    .sort((a, b) => {
      const ta = Date.parse(a.endedAt ?? "");
      const tb = Date.parse(b.endedAt ?? "");
      const sa = Number.isFinite(ta) ? ta : 0;
      const sb = Number.isFinite(tb) ? tb : 0;
      return sa - sb;
    });

  const byExercise = new Map<string, PrCandidate>();
  for (const w of sorted) {
    const endedAtMs = Date.parse(w.endedAt ?? "");
    if (!Number.isFinite(endedAtMs)) continue;
    const dayKey = deviceDayKey(new Date(endedAtMs));
    for (const item of w.items ?? []) {
      if (item.type !== "strength" || !item.exerciseId) continue;
      const nameUk =
        typeof (item as { nameUk?: unknown }).nameUk === "string"
          ? (item as { nameUk: string }).nameUk
          : null;
      const exerciseName = nameUk ?? item.exerciseId;
      let bestThisSession: number | null = null;
      for (const s of item.sets ?? []) {
        // Те саме правило, що й рекорди на «Прогресі» (`topPRs`): лише
        // робочі підходи (є повторення, не `done: false`, не розминка).
        if (!isWorkingSet(s)) continue;
        const kg = Number(s.weightKg);
        if (!Number.isFinite(kg) || kg <= 0) continue;
        if (bestThisSession === null || kg > bestThisSession) {
          bestThisSession = kg;
        }
      }
      if (bestThisSession === null) continue;
      const prev = byExercise.get(item.exerciseId);
      if (!prev || bestThisSession > prev.weightKg) {
        byExercise.set(item.exerciseId, {
          exerciseId: item.exerciseId,
          exerciseName,
          weightKg: bestThisSession,
          dayKey,
          endedAtMs,
          beaten: prev !== undefined,
        });
      }
    }
  }
  return [...byExercise.values()];
}

export interface UsePrLatestOptions {
  readonly workouts: readonly Workout[];
  readonly loaded: boolean;
}

/**
 * Most-recent PR summary for the hero badge, or `null` when the user
 * has no qualifying lifts in the lookback window. The hook is read-only
 * — it never mutates storage, never schedules effects; pure derivation
 * memoized on the input list.
 */
export function usePrLatest({
  workouts,
  loaded,
}: UsePrLatestOptions): PrLatest | null {
  // Read the current device day key outside the memo: it is an impure
  // wall-clock read, so keeping it inside would give the memo a hidden
  // dependency the React Compiler cannot preserve. As an explicit
  // dependency the memo also correctly re-evaluates when the day rolls over.
  const today = deviceDayKey();
  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- React Compiler inlines this thin derivation hook and elects not to re-memoize the result ("memoized in source but not in compilation output"); the memo body is pure and its deps are exhaustive. Compiler is not enabled at runtime, so this useMemo genuinely caches an O(workouts) scan on every Dashboard render — removing it is a real perf regression.
  return useMemo(() => {
    if (!loaded) return null;
    if (!workouts.length) return null;

    const candidates = collectPrSets(workouts).filter((c) => c.beaten);
    if (candidates.length === 0) return null;

    // Most-recent first; tie-break on weight to surface the bigger lift
    // when two PRs landed the same day.
    candidates.sort((a, b) => {
      if (b.endedAtMs !== a.endedAtMs) return b.endedAtMs - a.endedAtMs;
      return b.weightKg - a.weightKg;
    });

    for (const c of candidates) {
      const daysAgo = diffDaysKeys(today, c.dayKey);
      if (daysAgo < 0) continue; // future-dated session → clock skew, skip
      if (daysAgo > PR_WINDOW_DAYS) continue;
      return {
        exerciseName: c.exerciseName,
        weightKg: c.weightKg,
        daysAgo,
      };
    }
    return null;
  }, [workouts, loaded, today]);
}
