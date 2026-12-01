/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Пропозиції «Схоже на повернення» в «Операціях» (IW1), за зразком
 * `useTransferSuggestions`. Домен (`suggestRefundLinks`) лише пропонує пару
 * «повернення ↔ витрата»; тут: черга з урахуванням відповідей і дії.
 *
 * «Так» використовує наявні механізми, нової сутності синку немає (рішення
 * власника 2026-11-29, закриває OD-29-4): повернення виключається зі
 * статистики (`toggleExcludeFromStats`), тож перестає рахуватись доходом, і
 * водночас у `finyk_tx_cats` лягає маркер `refund:<категорія>`
 * (`encodeRefundCategory`). Разом вони дають кредит (`collectRefundCredits`):
 * витрата категорії у місяці повернення зменшується на суму повернення.
 * Категорія - оригінальної витрати (`resolveRefundCategoryId`). «Повернути у
 * статистику» знімає виключення, і кредит зникає разом з ним.
 * «Ні, не пропонувати» памʼятає ключ пари (`refundSuggestionPairKey`) на
 * пристрої: нове поле prefs означало б синк, а відмова не варта цього.
 *
 * Гонка з bootstrap `kv_store` (`useStorageReady`) та сама, що в переказів:
 * до прогріву відмов ще не прочитано, тож пропозицій немає.
 */
import { useCallback, useMemo, useState } from "react";
import {
  refundSuggestionPairKey,
  suggestRefundLinks,
  type RefundLinkSuggestion,
} from "@sergeant/finyk-domain/domain/refundMatching";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { getExpenseCategoryForTransaction } from "@sergeant/finyk-domain/lib/categories";
import {
  encodeRefundCategory,
  resolveRefundCategoryId,
} from "@sergeant/finyk-domain/lib/refundCredits";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";
import { useStorageReady } from "../../../core/db/storageReady";

/** Ключ відмов на пристрої; не в `STORAGE_KEYS`, щоб не потрапити до списку синку. */
export const REFUND_SUGGESTION_REJECTED_KEY =
  "finyk_refund_suggestion_rejected_v1";

export interface RefundSuggestionView extends RefundLinkSuggestion {
  original: Transaction;
  refund: Transaction;
}

export interface UseRefundSuggestionsArgs {
  storageReady: boolean;
  /** Операції, з яких шукаємо пару (повний локальний набір). */
  pool: readonly Transaction[];
  /** Повернення показуємо лише для операцій поточного вигляду. */
  visibleTx: readonly Transaction[];
  hiddenTxIds: readonly string[];
  /** Усі виключені зі статистики (явні, скасовані, перекази): такі не пропонуємо. */
  excludedTxIds: ReadonlySet<string>;
  /** Ноги ще не підтверджених пар «схоже на переказ». */
  skipTxIds: ReadonlySet<string>;
  excludedStatTxIds: readonly string[] | undefined;
  toggleExcludeFromStats: (id: string) => void;
  /** Пише маркер `refund:<категорія>` у `finyk_tx_cats` для повернення. */
  overrideCategory?: ((id: string, catId: string | null) => void) | undefined;
  txSplits?: Readonly<Record<string, unknown>> | undefined;
  /**
   * Ручні категорії, правила магазинів і власні категорії: домен виключає
   * перекази за ефективною категорією (`categoryId`), тож «переказ людині»,
   * яку людина або правило так позначили, не пропонується як повернення.
   */
  txCategories?: Readonly<Record<string, string | undefined>> | undefined;
  merchantRules?: MerchantRuleIndex | null | undefined;
  customCategories?: readonly unknown[] | undefined;
}

function readRejected(): Set<string> {
  return new Set(
    safeReadLS<string[]>(REFUND_SUGGESTION_REJECTED_KEY, []) ?? [],
  );
}

export function useRefundSuggestions({
  storageReady,
  pool,
  visibleTx,
  hiddenTxIds,
  excludedTxIds,
  skipTxIds,
  excludedStatTxIds,
  toggleExcludeFromStats,
  overrideCategory,
  txSplits,
  txCategories,
  merchantRules,
  customCategories,
}: UseRefundSuggestionsArgs) {
  const kvReady = useStorageReady();
  const [rejected, setRejected] = useState<Set<string>>(readRejected);
  const [readWithKv, setReadWithKv] = useState(kvReady);
  if (kvReady && !readWithKv) {
    setReadWithKv(true);
    setRejected(readRejected());
  }

  const suggestions = useMemo<RefundSuggestionView[]>(() => {
    if (!storageReady || !readWithKv) return [];
    const hidden = new Set(hiddenTxIds);
    const visibleIds = new Set(visibleTx.map((t) => t.id));
    const usable = pool.filter((t) => !hidden.has(t.id));
    const byId = new Map(usable.map((t) => [t.id, t]));
    const out: RefundSuggestionView[] = [];
    // Домену потрібні `mcc`, `type` (вони вже в операції) і ефективна
    // категорія з урахуванням ручного override та правил магазинів.
    const forDomain = usable.map((t) => ({
      ...t,
      categoryId: getExpenseCategoryForTransaction(
        t,
        txCategories?.[t.id] ?? null,
        (customCategories ?? []) as never,
        merchantRules,
      ).id,
    }));
    for (const s of suggestRefundLinks(forDomain)) {
      if (!visibleIds.has(s.refundTxId)) continue;
      if (
        excludedTxIds.has(s.refundTxId) ||
        skipTxIds.has(s.refundTxId) ||
        skipTxIds.has(s.originalTxId)
      ) {
        continue;
      }
      if (rejected.has(refundSuggestionPairKey(s))) continue;
      const refund = byId.get(s.refundTxId);
      const original = byId.get(s.originalTxId);
      if (refund && original) out.push({ ...s, refund, original });
    }
    return out;
  }, [
    storageReady,
    readWithKv,
    pool,
    visibleTx,
    hiddenTxIds,
    excludedTxIds,
    skipTxIds,
    rejected,
    txCategories,
    merchantRules,
    customCategories,
  ]);

  const confirm = useCallback(
    (s: RefundLinkSuggestion & Partial<RefundSuggestionView>) => {
      if (!(excludedStatTxIds ?? []).includes(s.refundTxId)) {
        toggleExcludeFromStats(s.refundTxId);
      }
      if (overrideCategory && s.refund) {
        const categoryId = resolveRefundCategoryId({
          original: s.original,
          refund: s.refund,
          txCategories,
          txSplits: txSplits as Record<string, unknown> | undefined,
          customCategories,
          merchantRules,
        });
        // Явну категорію, яку людина вже поставила на надходження, маркер
        // перекриває: тримаємо її в маркері, «Повернути у статистику»
        // віддасть її назад.
        overrideCategory(
          s.refundTxId,
          encodeRefundCategory(categoryId, txCategories?.[s.refundTxId]),
        );
      }
    },
    [
      excludedStatTxIds,
      toggleExcludeFromStats,
      overrideCategory,
      txCategories,
      txSplits,
      customCategories,
      merchantRules,
    ],
  );

  const reject = useCallback((s: RefundLinkSuggestion) => {
    setRejected((current) => {
      const next = new Set(current);
      next.add(refundSuggestionPairKey(s));
      safeWriteLS(REFUND_SUGGESTION_REJECTED_KEY, Array.from(next));
      return next;
    });
  }, []);

  return { suggestions, confirm, reject };
}
