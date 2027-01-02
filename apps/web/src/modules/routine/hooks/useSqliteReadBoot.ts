/**
 * React hook that boots the SQLite read path for routine completions.
 *
 * PR #025 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. When the
 * `feature.routine.sqlite_v2.read_sqlite` flag is on, this hook runs
 * `bootSqliteReadPath()` once after mount so that subsequent
 * `loadRoutineState()` calls overlay completions from the local
 * `routine_entries` table instead of from the LS blob.
 *
 * The hook is intentionally fire-and-forget — boot failures fall back
 * to LS silently (console warning only). The caller does NOT need to
 * gate rendering on the boot promise.
 */

import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useLocalUserId } from "../../../core/auth/useLocalUserId";
import {
  bootSqliteReadPath,
  prepareRoutineReadPathForUser,
} from "../lib/sqliteReadBoot";
import { emitRoutineStorage } from "../lib/routineStorage";
import { isRoutineSqliteReadUser } from "../lib/sqliteReader";
import {
  expectRoutineReadBootNow,
  markRoutineReadBootStarted,
  settleRoutineReadBoot,
} from "../lib/readBootState";

// AI-CONTEXT: модуль вантажиться разом із хуком, тож з першого рендера екрани
// Рутини вже знають, що read-boot очікується, і не малюють «Звичок ще немає»
// до першого читання бази (див. `lib/readBootState.ts`).
expectRoutineReadBootNow();

export function useSqliteReadBoot(): void {
  // AI-CONTEXT: demo and anonymous sessions both bypass auth (no user
  // id), but the SQLite read-boot + residual `hub_routine_v1`
  // LS->SQLite drain are userId-gated. `useLocalUserId` hands out a
  // synthetic id for both, so the seeded demo payload reaches the read
  // cache (QA D-001) and an anonymous visitor reads back what
  // `useRoutineDualWriteBoot` wrote under the same id.
  const userId = useLocalUserId();
  const activeRead = useRef<{ userId: string } | null>(null);

  useEffect(() => {
    if (!userId) {
      activeRead.current = null;
      return;
    }
    if (activeRead.current?.userId === userId) return;
    const request = { userId };
    activeRead.current = request;

    // Інший користувач без reload: спершу скидання read-path гостя, потім boot.
    // Кеш очищено: екрани перечитують стан і до першого читання показують
    // «Завантажую…», а не дані гостя.
    if (prepareRoutineReadPathForUser(userId)) emitRoutineStorage();
    markRoutineReadBootStarted();
    const isCurrent = () =>
      activeRead.current === request && isRoutineSqliteReadUser(userId);
    void bootSqliteReadPath(userId)
      .then((activated) => {
        if (activated && isCurrent()) {
          // Re-emit so any mounted useRoutineState hooks re-read with
          // the SQLite-overlaid completions.
          // AI-CONTEXT: `setState` слухачів `ROUTINE_EVENT` поза подією React
          // має DefaultLane і рендериться пізніше, а `useSyncExternalStore`
          // гейта (`settleRoutineReadBoot` -> notify) завжди SyncLane, тож без
          // `flushSync` гейт відпускався на кадр раніше за дані: «Звичок ще
          // немає» блимало ~15-20 мс. `flushSync` комітить стан із прочитаним
          // диском синхронно, і лише потім `settle` відпускає гейт.
          flushSync(() => {
            emitRoutineStorage();
          });
        }
      })
      // Рішення є і на збої: читати нема звідки, порожній стан правдивий.
      // Після синхронно зафіксованого `emit`: гейт ніколи не відпускається
      // раніше за рендер із прочитаними даними.
      .finally(() => {
        if (isCurrent()) settleRoutineReadBoot();
      });
  }, [userId]);
}
