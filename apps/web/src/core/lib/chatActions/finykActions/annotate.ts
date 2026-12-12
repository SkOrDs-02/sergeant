// Нотатки, теги й правила мерчантів з чату (L15 аудиту 2026-12-03). Стан
// читається з SQLite warm cache; запис іде через `finykChatWrite`, тож
// «збережено» підтверджується лише коли рядок ліг у SQLite.
import { manualLinkKey } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import {
  addTxTag,
  listTags,
  MAX_TAGS_PER_TX,
  setTxTags,
} from "@sergeant/finyk-domain/domain/tags";
import {
  applyMerchantRule,
  merchantKeyOfTransaction,
  merchantRuleKindOf,
  merchantRuleLabelOf,
  removeMerchantRule,
  restoreMerchantRules,
  revertMerchantRuleChange,
} from "@sergeant/finyk-domain/lib/merchantRules";
import { resolveManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";
import { NOTE_MAX_LEN } from "@shared/lib/text/limits";
import { getVisibleFinykMonoMirrorState } from "../../../../modules/finyk/lib/monoMirrorReader";
import { resolveExpenseCategoryMeta } from "../../../../modules/finyk/utils";
import { finykChatWrite } from "./dualWriteBridge";
import {
  finykCategoryExists,
  finykTransactionExists,
  finykTransactionLabel,
  normalizeFinykId,
  unknownCategoryMessage,
  unknownTransactionMessage,
} from "./entityLookup";
import { resolveManualExpenseId } from "./manualCategory";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import type {
  AnnotateTransactionAction,
  ChatActionResult,
  MerchantRuleAction,
} from "../types";

/** Ключ нотатки й тегів: ручний запис живе під `manual_<id>`, банківський під своїм id. */
function annotationKey(txId: string): string | null {
  const cache = warmFinykCache();
  if (!cache) return null;
  const manualId = resolveManualExpenseId(cache, txId);
  return manualId ? manualLinkKey(manualId) : txId;
}

export function annotateTransaction(
  action: AnnotateTransactionAction,
): ChatActionResult {
  const { note, tags } = action.input;
  const txId = normalizeFinykId(action.input.tx_id);
  if (!txId) return "Потрібен tx_id.";
  const hasNote = typeof note === "string";
  const hasTags = Array.isArray(tags);
  if (!hasNote && !hasTags) {
    return "Не вказано, що записати: потрібне note або tags (порожнє значення прибирає).";
  }
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  if (!finykTransactionExists(txId)) return unknownTransactionMessage(txId);
  if (hasTags && tags.length > MAX_TAGS_PER_TX) {
    return `Забагато тегів: на операцію не більше ${MAX_TAGS_PER_TX}.`;
  }
  const key = annotationKey(txId) ?? txId;
  const label = finykTransactionLabel(txId);
  const prevNote = cache.txNotes[key];
  const prevTags = cache.txTags[key];
  const changed: string[] = [];

  if (hasNote) {
    const next = { ...cache.txNotes } as Record<string, string | undefined>;
    const trimmed = note.trim().slice(0, NOTE_MAX_LEN).trim();
    if (trimmed) next[key] = trimmed;
    else delete next[key];
    void finykChatWrite("finyk_tx_notes", next);
    changed.push(trimmed ? "нотатку" : "нотатку прибрано");
  }
  if (hasTags) {
    let list: readonly string[] = [];
    const known = listTags(cache.txTags);
    for (const raw of tags) list = addTxTag(list, String(raw), known);
    void finykChatWrite("finyk_tx_tags", setTxTags(cache.txTags, key, list));
    changed.push(
      list.length > 0 ? `теги (${list.join(", ")})` : "теги прибрано",
    );
  }
  return {
    result: `Операція${label ? ` ${label}` : ""}: ${changed.join(", ")} (id:${txId})`,
    undo: () => {
      const cur = warmFinykCache();
      if (!cur) return;
      if (hasNote) {
        const notes = { ...cur.txNotes } as Record<string, string | undefined>;
        if (prevNote) notes[key] = prevNote;
        else delete notes[key];
        void finykChatWrite("finyk_tx_notes", notes);
      }
      if (hasTags) {
        void finykChatWrite(
          "finyk_tx_tags",
          setTxTags(cur.txTags, key, prevTags ?? []),
        );
      }
    },
  };
}

/** Банківська операція для правила: сума зі знаком у копійках, опис мерчанта. */
function ruleTxLike(
  txId: string,
): { description: string; amount: number; manual: boolean } | null {
  const cache = warmFinykCache();
  if (!cache) return null;
  const manual = cache.manualExpenses.find((e) => String(e.id ?? "") === txId);
  if (manual) {
    const minor = Math.abs(Math.round(Number(manual.amount || 0) * 100));
    return {
      description: String(manual.description ?? ""),
      amount: resolveManualExpenseKind(manual) === "income" ? minor : -minor,
      manual: true,
    };
  }
  const bank = getVisibleFinykMonoMirrorState().transactions.find(
    (t) => String(t.id ?? "") === txId,
  );
  if (!bank) return null;
  return {
    description: String(bank.description || bank.merchant || ""),
    amount: Number(bank.amount),
    manual: false,
  };
}

export function merchantRule(action: MerchantRuleAction): ChatActionResult {
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const rules = cache.merchantRules ?? [];
  const ruleId = normalizeFinykId(action.input.rule_id);

  if (action.input.remove === true || (ruleId && !action.input.tx_id)) {
    if (!ruleId) return "Потрібен rule_id (id правила з list_finyk_items).";
    const { list, removed } = removeMerchantRule(rules, ruleId);
    if (removed.length === 0) {
      return `Не знайшов правило (id:${ruleId}). (для моделі: перелічи правила через list_finyk_items і візьми id звідти)`;
    }
    void finykChatWrite("finyk_merchant_rules", list);
    return {
      result: `Правило «${removed[0]?.label ?? ruleId}» прибрано: нові операції цього магазину знову категоризуються як раніше (id:${ruleId})`,
      undo: () => {
        const cur = warmFinykCache()?.merchantRules ?? [];
        void finykChatWrite(
          "finyk_merchant_rules",
          restoreMerchantRules(cur, removed),
        );
      },
    };
  }

  const txId = normalizeFinykId(action.input.tx_id);
  const categoryId = normalizeFinykId(action.input.category_id);
  if (!txId || !categoryId) {
    return "Потрібні tx_id (операція цього магазину) і category_id.";
  }
  if (!finykTransactionExists(txId)) return unknownTransactionMessage(txId);
  if (!finykCategoryExists(categoryId)) {
    return unknownCategoryMessage(categoryId);
  }
  const tx = ruleTxLike(txId);
  if (!tx) return unknownTransactionMessage(txId);
  if (tx.manual) {
    return `Для ручного запису правило не діє: його категорію ти вибираєш сам (id:${txId}). (для моделі: правила бувають лише для банківських операцій; для ручного є update_transaction)`;
  }
  const kind = merchantRuleKindOf(tx);
  const merchantKey = merchantKeyOfTransaction(tx);
  if (!kind || !merchantKey) {
    return `З цієї операції не вийде правило: в описі немає назви магазину (id:${txId}).`;
  }
  const change = applyMerchantRule(
    rules,
    { kind, merchantKey, categoryId, label: merchantRuleLabelOf(tx) },
    {
      now: new Date().toISOString(),
      newId: () => `mr_${Date.now().toString(36)}_${crypto.randomUUID()}`,
    },
  );
  if (!change) {
    return "Правило не створено: або категорія не підходить (внутрішній переказ), або вже 200 правил.";
  }
  void finykChatWrite("finyk_merchant_rules", change.list);
  const cat =
    resolveExpenseCategoryMeta(categoryId, cache.customCategories)?.label ||
    categoryId;
  return {
    result: `Правило збережено: «${change.rule.label}» тепер завжди «${cat}», якщо ти не виберешеш іншу категорію вручну (id:${change.rule.id})`,
    undo: () => {
      const cur = warmFinykCache()?.merchantRules ?? [];
      void finykChatWrite(
        "finyk_merchant_rules",
        revertMerchantRuleChange(cur, change),
      );
    },
  };
}
