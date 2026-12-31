/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Фоновий крок 5 каскаду категорій (спека
 * `docs/work/specs/finyk-smart-categorization.md`, етап 2): після першого
 * рендера Фініка збирає банківські витрати, які каскад лишив «Іншим», і
 * надходження від компаній, які лишились «Надходженням» (2026-12-16), і
 * питає про їхніх мерчантів сервер. Мережа ніколи не на шляху рендера:
 * відповідь лише додає рішення в локальний стор, і категорія з'являється
 * при наступному перерахунку.
 *
 * Анонім, офлайн і стан до готовності сховища нічого не шлють.
 */
import { useEffect, useMemo, useRef } from "react";
import {
  isIncomeMerchantModelKey,
  merchantKeyNeedingModel,
} from "@sergeant/finyk-domain/lib/merchantModelCategory";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { useAuthOptional } from "../../../core/auth/AuthContext";
import { useOnlineStatus } from "@shared/hooks/useOnlineStatus";
import { useStorageReady } from "../../../core/db/storageReady";
import { useFinykMirrorTransactions } from "./useFinykStatTransactions";
import type {
  MerchantAskItem,
  MerchantCategoryRefiner,
} from "../lib/merchantCategoryRefiner";

type IdleHandle = { cancel: () => void };

function whenIdle(fn: () => void): IdleHandle {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: 3_000 });
    return { cancel: () => window.cancelIdleCallback(id) };
  }
  const id = window.setTimeout(fn, 500);
  return { cancel: () => window.clearTimeout(id) };
}

interface Options {
  transactions: readonly Transaction[];
  txCategories: Readonly<Record<string, string | undefined>> | undefined;
  merchantRuleIndex: MerchantRuleIndex | null | undefined;
  customCategories: readonly unknown[] | undefined;
}

/** Мерчанти для моделі: один запис на ключ, перший опис і MCC. */
export function collectMerchantAskItems({
  transactions,
  txCategories,
  merchantRuleIndex,
  customCategories,
}: Options): MerchantAskItem[] {
  const seen = new Map<string, MerchantAskItem>();
  for (const tx of transactions) {
    const key = merchantKeyNeedingModel(
      tx,
      txCategories?.[tx.id],
      merchantRuleIndex,
      customCategories ?? [],
    );
    if (!key || seen.has(key)) continue;
    const description = String(tx.description ?? "").trim();
    if (!description) continue;
    const mcc = Number(tx.mcc);
    seen.set(key, {
      merchantKey: key,
      description,
      mcc: Number.isInteger(mcc) && mcc > 0 && mcc <= 9999 ? mcc : null,
      ...(isIncomeMerchantModelKey(key) ? { kind: "income" as const } : {}),
    });
  }
  return [...seen.values()];
}

export function useMerchantCategoryRefine(options: Options): void {
  const auth = useAuthOptional();
  const online = useOnlineStatus();
  const storageReady = useStorageReady();
  const sessionUserId = auth?.user?.id ?? null;
  const sessionRef = useRef(sessionUserId);
  const onlineRef = useRef(online);
  const refinerRef = useRef<MerchantCategoryRefiner | null>(null);

  const { transactions, txCategories, merchantRuleIndex, customCategories } =
    options;
  const items = useMemo(
    () =>
      collectMerchantAskItems({
        transactions,
        txCategories,
        merchantRuleIndex,
        customCategories,
      }),
    [transactions, txCategories, merchantRuleIndex, customCategories],
  );
  const itemsKey = items.map((i) => i.merchantKey).join("\u0001");

  useEffect(() => {
    sessionRef.current = sessionUserId;
    onlineRef.current = online;
  }, [sessionUserId, online]);

  useEffect(() => {
    if (
      !storageReady ||
      sessionUserId === null ||
      !online ||
      items.length === 0
    )
      return;
    let cancelled = false;
    const handle = whenIdle(() => {
      void import("../lib/merchantCategoryRefiner")
        .then(async (mod) => {
          if (cancelled) return;
          if (!refinerRef.current) {
            const { apiClient } = await import("@shared/api");
            if (cancelled) return;
            refinerRef.current = mod.createMerchantCategoryRefiner({
              resolve: (body) =>
                apiClient.finyk.resolveMerchantCategories(body),
              isOnline: () => onlineRef.current,
              hasSession: () => sessionRef.current === sessionUserId,
            });
          }
          refinerRef.current.enqueue(items);
        })
        .catch(() => {
          // Чанк не завантажився: лишаємось на «Іншому».
        });
    });
    return () => {
      cancelled = true;
      handle.cancel();
    };
    // `items` відстежується через `itemsKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, sessionUserId, online, storageReady]);

  // Одна черга належить одному акаунту, навіть коли обидві сесії авторизовані.
  useEffect(
    () => () => {
      refinerRef.current?.dispose();
      refinerRef.current = null;
    },
    [sessionUserId],
  );
}

/**
 * Обгортка для `FinykApp`: уся банківська історія з SQLite-дзеркала (не
 * лише поточний місяць) і слоти сховища модуля.
 */
export function useFinykMerchantCategoryRefine(storage: {
  txCategories?: Readonly<Record<string, string | undefined>> | undefined;
  merchantRuleIndex?: MerchantRuleIndex | null | undefined;
  customCategories?: readonly unknown[] | undefined;
}): void {
  const transactions = useFinykMirrorTransactions();
  useMerchantCategoryRefine({
    transactions,
    txCategories: storage.txCategories,
    merchantRuleIndex: storage.merchantRuleIndex,
    customCategories: storage.customCategories,
  });
}
