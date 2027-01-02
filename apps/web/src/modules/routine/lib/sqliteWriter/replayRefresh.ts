import { ROUTINE_EVENT } from "@sergeant/routine-domain";
import { emitHubBus } from "@shared/lib/modules/hubBus";

import { recordReadFallback } from "../../../../core/observability/dualWriteTelemetry.js";
import { whenRoutineLocalWritesIdle } from "../localWriteWindow.js";
import {
  isRoutineSqliteReadUser,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
  type RefreshOutcome,
} from "../sqliteReader.js";
import type { RoutineDualWriteContext } from "./index.js";

/** Скільки разів перечитуємо, якщо знімок відкинуто через запис у польоті. */
const REPLAY_REFRESH_ATTEMPTS = 5;
/** Скільки максимум чекаємо тиші записів: завислий запис не тримає реплей. */
const REPLAY_REFRESH_IDLE_CEILING_MS = 3_000;

/**
 * Перечитати кеш і сповістити екран після реплею журналу на старті.
 *
 * AI-CONTEXT (прогін `full-2026-11-19`): запис, чия сторінка померла до
 * коміту в SQLite, доїжджає в базу реплеєм, але read-boot до того вже
 * прогрів кеш порожнім знімком. Write-through-у в реплею немає, тож
 * Рутина показувала «Звичок ще немає» до наступного перезавантаження. У
 * залогіненого це маскував pull-refresh sync-рушія
 * (`refreshCachesAfterPull`), а в аноніма рушія немає. Фінік, Їжа й Фізрук
 * перечитують кеш після КОЖНОГО застосування; Рутина — лише тут, бо на
 * звичайному шляху теплий кеш уже тримає оптимістичний стан.
 */
export async function refreshAfterReplay(
  ctx: RoutineDualWriteContext,
): Promise<void> {
  const userId = ctx.getUserId();
  if (!userId || !isRoutineSqliteReadUser(userId)) return;
  const isCurrent = () =>
    ctx.getUserId() === userId && isRoutineSqliteReadUser(userId);
  try {
    const client = await ctx.getMigrationClient();
    if (!client) return;
    for (let attempt = 0; attempt < REPLAY_REFRESH_ATTEMPTS; attempt += 1) {
      // Знімок диска, прочитаний доки інший запис у польоті, гвард теплого
      // кеша відкидає (`./localWriteWindow.ts`). На старті кеш уже «теплий»
      // порожнім знімком read-boot-а, а реплей запускає кілька записів і
      // корекцію порядку одразу: перший refresh майже завжди влучав у вікно
      // чужого запису й мовчки не публікував, тож звичка була на диску, а на
      // екрані «Звичок ще немає» до наступного перезавантаження. Тому
      // чекаємо тиші й повторюємо, доки знімок не опублікується.
      await whenRoutineLocalWritesIdle(REPLAY_REFRESH_IDLE_CEILING_MS);
      if (!isCurrent()) return;
      const state: RefreshOutcome = { published: true };
      const completions: RefreshOutcome = { published: true };
      await refreshSqliteRoutineState(client, userId, state);
      if (!isCurrent()) return;
      await refreshSqliteCompletions(client, userId, completions);
      if (state.published && completions.published) break;
    }
  } catch (err) {
    if (!isCurrent()) return;
    recordReadFallback(
      "routine",
      err instanceof Error
        ? `replay-refresh-failed: ${err.message}`
        : "replay-refresh-failed",
    );
    return;
  }
  if (!isCurrent()) return;
  try {
    window.dispatchEvent(new CustomEvent(ROUTINE_EVENT));
  } catch {
    /* noop — без window (тести, воркер) сповіщати нікого */
  }
  emitHubBus("storageUpdated", undefined);
}
