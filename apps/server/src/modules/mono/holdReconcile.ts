/**
 * Звірка скасованих холдів зі випискою Monobank.
 *
 * AI-CONTEXT: холд (`hold = true`) потрапляє в `mono_transaction` вебхуком або
 * бекфілом. Якщо банк скасовує холд, подія про це, за памʼяттю про поведінку
 * Monobank (у репо НЕ підтверджено), не приходить: операція просто зникає з
 * виписки. Без звірки такий рядок лишався витратою назавжди. Тому після
 * ПОВНОГО завантаження вікна виписки рахунку холди цього вікна, яких у виписці
 * немає, позначаються `deleted_at` (soft delete, міграція 024; читачі
 * фільтрують `deleted_at IS NULL`).
 *
 * Звірка свідомо консервативна: помилитись можна лише в бік «лишити холд».
 *   - лише вікно, завантажене ПОВНІСТЮ (викликач передає `complete`: без
 *     помилок, без обрізання `MAX_PAGES`, без відкинутих схемою рядків);
 *   - лише `hold IS TRUE`: проведені операції не чіпаємо ніколи;
 *   - лише старші за {@link HOLD_RECONCILE_MIN_AGE_DAYS} діб: свіжий холд міг
 *     ще не потрапити у виписку;
 *   - порожня виписка вікна не звіряється: порожня відповідь від хворого
 *     upstream не повинна стерти всі холди.
 * Операція, що зʼявилась у виписці знову, повертається (`deleted_at = NULL`):
 * виписка банку первинна.
 */

/** Не чіпаємо холди свіжіші за цей вік (доби). */
export const HOLD_RECONCILE_MIN_AGE_DAYS = 3;

type RunSql = (
  sql: string,
  params: unknown[],
) => Promise<{ rowCount?: number | null }>;

export interface HoldReconcileInput {
  userId: string;
  accountId: string;
  /** Межі вікна виписки, Unix-секунди, включно. */
  windowFrom: number;
  windowTo: number;
  /** id усіх операцій, що прийшли у виписці цього вікна. */
  seenIds: ReadonlySet<string>;
  /** Вікно завантажено повністю (див. шапку файлу). */
  complete: boolean;
}

/** Повертає кількість холдів, позначених скасованими. */
export async function reconcileCancelledHolds(
  run: RunSql,
  input: HoldReconcileInput,
): Promise<number> {
  if (!input.complete || input.seenIds.size === 0) return 0;
  const ids = [...input.seenIds];

  await run(
    `UPDATE mono_transaction
        SET deleted_at = NULL
      WHERE user_id = $1
        AND mono_account_id = $2
        AND mono_tx_id = ANY($3::text[])
        AND deleted_at IS NOT NULL`,
    [input.userId, input.accountId, ids],
  );

  const res = await run(
    `UPDATE mono_transaction
        SET deleted_at = NOW()
      WHERE user_id = $1
        AND mono_account_id = $2
        AND hold IS TRUE
        AND deleted_at IS NULL
        AND time >= to_timestamp($3::double precision)
        AND time <= to_timestamp($4::double precision)
        AND time < NOW() - make_interval(days => $5::int)
        AND NOT (mono_tx_id = ANY($6::text[]))`,
    [
      input.userId,
      input.accountId,
      input.windowFrom,
      input.windowTo,
      HOLD_RECONCILE_MIN_AGE_DAYS,
      ids,
    ],
  );
  return res.rowCount ?? 0;
}
