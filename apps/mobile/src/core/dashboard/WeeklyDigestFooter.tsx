/**
 * Sergeant Hub — WeeklyDigestFooter (mobile).
 *
 * Thin pressable link rendered at the bottom of the hub. Opens the
 * current week's cached digest, or the previous week's if it is fresh.
 * Monday still shows the ready-to-generate indicator without a cache.
 *
 * Visibility rules — mirror the web footer:
 *   - always visible on Monday / Tuesday (so the user spots the
 *     "ready-to-generate" CTA),
 *   - otherwise visible only when fresh.
 *
 * The footer is intentionally chromeless (no border, muted text):
 * the full-card variant only shows up in the hero slot of the
 * dashboard on live weeks; this stays out of the way on quiet days.
 */

import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { getWeekKey } from "@sergeant/shared";

import { getLiveWeeklyDigestWeekKey } from "./weeklyDigestStorage";
import { WeeklyDigestCard } from "./WeeklyDigestCard";

export interface WeeklyDigestFooterProps {
  /**
   * Optional clock injection — `useMondayAutoDigest` and tests want
   * a deterministic "now", product code doesn't need to supply this.
   */
  now?: Date;
  testID?: string;
}

function shouldRenderFooter(now: Date, fresh: boolean): boolean {
  const dow = now.getDay();
  // Monday or Tuesday: always render so the "ready to generate" CTA
  // surfaces even when the user hasn't tapped yet.
  if (dow === 1 || dow === 2) return true;
  return fresh;
}

export const WeeklyDigestFooter = memo(function WeeklyDigestFooter({
  now,
  testID,
}: WeeklyDigestFooterProps) {
  const resolvedNow = now ?? new Date();
  const liveWeekKey = getLiveWeeklyDigestWeekKey(resolvedNow);
  const fresh = resolvedNow.getDay() === 1 || liveWeekKey !== null;
  const render = shouldRenderFooter(resolvedNow, fresh);

  const [openWeekKey, setOpenWeekKey] = useState<string | null>(null);
  const handleOpen = () => {
    const openedAt = now ?? new Date();
    // Звіт може з'явитися в кеші, коли футер уже на екрані.
    setOpenWeekKey(
      getLiveWeeklyDigestWeekKey(openedAt) ?? getWeekKey(openedAt),
    );
  };

  if (!render) return null;

  return (
    <View testID={testID ?? "weekly-digest-footer"}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={
          fresh
            ? "Відкрити тижневий дайджест, свіжий"
            : "Відкрити тижневий дайджест"
        }
        onPress={handleOpen}
        className="flex-row items-center justify-center gap-2 px-3 py-2 active:opacity-70"
        testID="weekly-digest-footer-link"
      >
        {fresh ? (
          <View
            className="h-2 w-2 rounded-full bg-brand-500"
            testID="weekly-digest-footer-fresh-dot"
          />
        ) : null}
        <Text className="text-xs font-medium text-fg-muted">
          Тижневий дайджест
        </Text>
        <Text className="text-xs text-fg-subtle">›</Text>
      </Pressable>
      <WeeklyDigestCard
        open={openWeekKey !== null}
        weekKey={openWeekKey ?? liveWeekKey ?? getWeekKey(resolvedNow)}
        onClose={() => setOpenWeekKey(null)}
      />
    </View>
  );
});
