import { monoWebhookApi, type MonoTransactionDto } from "@shared/api";
import { logger } from "@shared/lib";

const PAGE_LIMIT = 200;
// 50 pages × 200 items = 10 000 — same upper bound as legacy
// Monobank statement API window. Захист від нескінченного циклу
// якщо сервер раптом поверне сам себе як `nextCursor`.
const MAX_PAGES = 50;

export interface MonoTransactionsRange {
  from?: string | undefined;
  to?: string | undefined;
  accountId?: string | undefined;
}

export interface MonoTransactionsPage {
  transactions: MonoTransactionDto[];
  /**
   * `true`, якщо досягнуто `MAX_PAGES`, а сервер ще мав `nextCursor`: список
   * обрізаний, старіші операції діапазону не завантажені.
   */
  truncated: boolean;
  /**
   * Надгробки: id операцій, які сервер позначив видаленими (скасований холд),
   * зібрані з усіх прочитаних сторінок без дублів. Поле відсутнє на сторінці
   * = жодного. Дзеркало на пристрої мусить їх видалити.
   */
  deletedIds: string[];
}

/** Id, які сервер водночас віддав у `data`, не надгробок. */
function dropReturned(
  deleted: ReadonlySet<string>,
  rows: readonly MonoTransactionDto[],
): string[] {
  if (deleted.size === 0) return [];
  const live = new Set(rows.map((r) => r.monoTxId));
  return [...deleted].filter((id) => !live.has(id));
}

/**
 * Як {@link fetchAllMonoTransactions}, але з сигналом обрізання й надгробками.
 */
export async function fetchAllMonoTransactionsWithMeta(
  params: MonoTransactionsRange,
  opts?: { signal?: AbortSignal },
): Promise<MonoTransactionsPage> {
  const all: MonoTransactionDto[] = [];
  const deleted = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await monoWebhookApi.transactions(
      {
        limit: PAGE_LIMIT,
        ...(params.from !== undefined ? { from: params.from } : {}),
        ...(params.to !== undefined ? { to: params.to } : {}),
        ...(params.accountId !== undefined
          ? { accountId: params.accountId }
          : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      },
      { ...(opts?.signal !== undefined ? { signal: opts.signal } : {}) },
    );
    if (result.data.length > 0) all.push(...result.data);
    for (const id of result.deletedIds ?? []) deleted.add(id);
    // Операція, що «воскресла», приходить у `data`: надгробок із сусідньої
    // сторінки її не перекриває, бо інтервали сторінок не перетинаються.
    if (!result.nextCursor) {
      return {
        transactions: all,
        truncated: false,
        deletedIds: dropReturned(deleted, all),
      };
    }
    cursor = result.nextCursor;
  }

  return {
    transactions: all,
    truncated: true,
    deletedIds: dropReturned(deleted, all),
  };
}

/**
 * Fetches all transactions for the given range by following the
 * `nextCursor` pagination of `GET /api/mono/transactions`. Server caps
 * `limit` at 200 (default 50) — without cursor consumption a user with
 * >50 tx/місяць silently втрачав видимість старіших операцій.
 *
 * Returns a flat array sorted server-side by `(time DESC, monoTxId DESC)`.
 * На обрізанні (`MAX_PAGES`) логує попередження без даних операцій; тим, кому
 * потрібен сам прапорець, — {@link fetchAllMonoTransactionsWithMeta}.
 */
export async function fetchAllMonoTransactions(
  params: MonoTransactionsRange,
  opts?: { signal?: AbortSignal },
): Promise<MonoTransactionDto[]> {
  const { transactions, truncated } = await fetchAllMonoTransactionsWithMeta(
    params,
    opts,
  );
  if (truncated) {
    logger.warn("[finyk.monoTransactions] list truncated at page limit", {
      pages: MAX_PAGES,
      loaded: transactions.length,
    });
  }
  return transactions;
}
