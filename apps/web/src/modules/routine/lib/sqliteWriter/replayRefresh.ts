import { ROUTINE_EVENT } from "@sergeant/routine-domain";
import { emitHubBus } from "@shared/lib/modules/hubBus";

import { recordReadFallback } from "../../../../core/observability/dualWriteTelemetry.js";
import {
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "../sqliteReader.js";
import type { RoutineDualWriteContext } from "./index.js";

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
  if (!userId) return;
  try {
    const client = await ctx.getMigrationClient();
    if (!client) return;
    await refreshSqliteRoutineState(client, userId);
    await refreshSqliteCompletions(client, userId);
  } catch (err) {
    recordReadFallback(
      "routine",
      err instanceof Error
        ? `replay-refresh-failed: ${err.message}`
        : "replay-refresh-failed",
    );
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent(ROUTINE_EVENT));
  } catch {
    /* noop — без window (тести, воркер) сповіщати нікого */
  }
  emitHubBus("storageUpdated", undefined);
}
