/**
 * Mobile port of `useMondayAutoDigest` (see
 * `apps/web/src/core/hub/HubDashboard.tsx`).
 *
 * Mobile schedules the completed week on Monday when opted in via
 * `WEEKLY_DIGEST_MONDAY_AUTO` and the report is missing. The delay lets
 * the user navigate away before the request.
 *
 * `generate` надає `useWeeklyDigest().generate` з `HubDashboard`.
 */

import { useEffect, useRef } from "react";

import { STORAGE_KEYS, getWeekKey } from "@sergeant/shared";

import { safeReadStringLS } from "@/lib/storage";

import { loadDigest } from "./weeklyDigestStorage";

const AUTO_DIGEST_DELAY_MS = 3000;

export interface UseMondayAutoDigestOptions {
  /**
   * Fires once when the Monday-auto rule passes. Supplied by the
   * caller so the hook stays independent of the mutation layer.
   */
  generate: (weekKey: string) => void;
  /** Clock injection for tests. Defaults to `new Date()` per tick. */
  now?: Date;
  /**
   * Disables the effect entirely (useful in tests or when the hook
   * is mounted on a non-hub screen).
   */
  enabled?: boolean;
}

export function useMondayAutoDigest({
  generate,
  now,
  enabled = true,
}: UseMondayAutoDigestOptions): void {
  const firedRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    if (firedRef.current) return;

    const current = now ?? new Date();
    // Rule 1: must be Monday.
    if (current.getDay() !== 1) return;

    // Rule 2: user has the preference opted in.
    // AIDigestSection зберігає сирі рядки "1" і "0".
    const autoEnabled =
      safeReadStringLS(STORAGE_KEYS.WEEKLY_DIGEST_MONDAY_AUTO) === "1";
    if (!autoEnabled) return;

    const previousWeek = new Date(current);
    previousWeek.setDate(previousWeek.getDate() - 7);
    const weekKey = getWeekKey(previousWeek);
    if (loadDigest(weekKey)) return;

    const timer = setTimeout(() => {
      if (loadDigest(weekKey)) return;
      firedRef.current = true;
      generate(weekKey);
    }, AUTO_DIGEST_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, generate, now]);
}
