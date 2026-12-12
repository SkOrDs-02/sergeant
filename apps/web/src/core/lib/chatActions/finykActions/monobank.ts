/**
 * Last validated: 2026-12-04
 * Status: Active
 *
 * Чат-дія «оновити Монобанк за період».
 *
 * AI-CONTEXT (2026-12-04, L11 аудиту 2026-12-03): раніше дія лише диспатчила
 * подію `hub:finyk-mono-import-range`, слухача якої не було, і чесно казала
 * «автоматично не запускається». Тепер вона робить те саме, що `fetchRange`
 * в `useMonobankWebhook`: перевіряє підключення, тягне операції періоду з
 * сервера (`GET /api/mono/transactions`, усі сторінки), застосовує надгробки
 * скасованих холдів, пише в локальне дзеркало й сповіщає споживачів.
 *
 * Межа, про яку результат каже людині: сервер віддає те, що вже отримав від
 * банку (вебхук і запит історії при підключенні). Нову історію з банку ця дія
 * НЕ просить: `monoWebhookApi.backfill()` довантажує лише останній період,
 * його кнопка живе у Фініку. Якщо за період на сервері порожньо, це й
 * повідомляється, без обіцянки, що банк щось ще пришле.
 *
 * Історія: тут жив цикл чищення кешу `finyk_tx_cache_<рік>_<місяць0>`, який
 * нічого не чистив (ключа ніхто не пише; знахідка PR-T7, аудит 2026-09-13).
 */
import { monoWebhookApi } from "@shared/api";
import { logger } from "@shared/lib";
import { parseKyivDate } from "@shared/lib/time/kyivTime";
import { formatNumberUk } from "@sergeant/shared";
import { getSqliteDb, readActiveSqliteUserId } from "../../../db/sqlite";
import { isSyncableUserId } from "../../../syncEngine/syncableUserId";
import { fetchAllMonoTransactionsWithMeta } from "../../../../modules/finyk/hooks/monoTransactionsLoader";
import { webhookTxToNormalized } from "../../../../modules/finyk/hooks/monoTxNormalize";
import { refreshMirrorIfChanged } from "../../../../modules/finyk/hooks/useMonoMirrorTombstones";
import { migrateFinyk } from "../../../../modules/finyk/lib/clientMigrate";
import {
  deleteMonoTransactionsByIds,
  writeMonoTransactions,
} from "../../../../modules/finyk/lib/monoMirror";
import { notifyFinykMonoMirrorRefresh } from "../../../../modules/finyk/lib/monoMirrorGate";
import type { ImportMonobankRangeAction, ChatActionResult } from "../types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Стеля періоду за один виклик: далі вибірка впирається в ліміт сторінок. */
const MAX_RANGE_DAYS = 366;

/** Наступний календарний день `YYYY-MM-DD` (верхня межа вибірки виключна). */
function nextDayKey(day: string): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export async function importMonobankRange(
  action: ImportMonobankRangeAction,
): Promise<ChatActionResult> {
  const { from, to } = action.input;
  const fromStr = String(from || "").trim();
  const toStr = String(to || "").trim();
  if (!DATE_RE.test(fromStr) || !DATE_RE.test(toStr))
    return "Дати мають бути у форматі YYYY-MM-DD.";
  const fromDate = parseKyivDate(fromStr);
  const toDate = parseKyivDate(nextDayKey(toStr));
  if (!fromDate || !toDate || fromDate >= toDate) {
    return "Некоректний діапазон дат.";
  }
  const days = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000);
  if (days > MAX_RANGE_DAYS) {
    return `Період завеликий (${days} дн.): бери не більше ${MAX_RANGE_DAYS} днів за раз.`;
  }

  const userId = readActiveSqliteUserId();
  if (!userId || !isSyncableUserId(userId)) {
    return "Monobank підключається в акаунті, а ти зараз без входу. Увійди й підключи банк у Фініку.";
  }

  let status: string;
  try {
    status = (await monoWebhookApi.syncState()).status;
  } catch {
    return "Не вдалося перевірити підключення Monobank. Спробуй ще раз за кілька хвилин.";
  }
  if (status === "disconnected") {
    return "Monobank не підключено. Підключи банк у Фініку, і тоді я підтягну операції.";
  }
  if (status === "invalid") {
    return "Токен Monobank більше не діє. Онови його в налаштуваннях Фініка, і тоді я підтягну операції.";
  }

  let page;
  try {
    page = await fetchAllMonoTransactionsWithMeta({
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
    });
  } catch {
    return "Сервер не віддав операції Monobank. Спробуй ще раз за кілька хвилин.";
  }

  try {
    const handle = await getSqliteDb();
    const client = handle.migrationClient();
    await migrateFinyk(client);
    if (page.deletedIds.length > 0) {
      await deleteMonoTransactionsByIds(client, userId, page.deletedIds);
    }
    const normalized = page.transactions.map(webhookTxToNormalized);
    await writeMonoTransactions(client, userId, normalized);
    const refreshed = await refreshMirrorIfChanged(client, userId, {
      transactions: normalized,
      deletedTransactionIds: page.deletedIds,
    });
    if (refreshed) notifyFinykMonoMirrorRefresh();
  } catch (err) {
    logger.warn(
      "[finyk.chatMonoImport] write to mirror failed",
      err instanceof Error ? err.message : err,
    );
    return "Операції отримав, але не зберіг на пристрої. Спробуй ще раз.";
  }

  const range = `${fromStr} - ${toStr}`;
  const count = page.transactions.length;
  const cut = page.truncated
    ? " Список обрізано на ліміті сторінок: старіші операції періоду не підтягнулись, звузь період."
    : "";
  if (count === 0) {
    return `За ${range} сервер не має операцій Monobank. Нову історію з банку ця дія не запитує: довантаження періоду робить кнопка в Фініку.${cut}`;
  }
  return `Підтягнув ${formatNumberUk(count)} операцій Monobank за ${range} із сервера у Фінік. Це те, що банк уже передав серверу; нову історію ця дія не запитує.${cut}`;
}
