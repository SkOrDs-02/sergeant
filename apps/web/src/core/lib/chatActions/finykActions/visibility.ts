// Повернення прихованої операції і «не враховувати в статистиці» для
// `hide_transaction`. Стан читається з SQLite warm cache (`warmFinykCache`).
//
// AI-CONTEXT (2026-12-04, L15 аудиту): у Фініку є два окремі стани: приховані
// операції (`hiddenTransactions`, зникають зі списків і статистики) і
// «не враховувати» (`excludedStatTxIds`, лишаються у списку, але не йдуть у
// статистику). Обидва знімає `restore`. Ключ ручного запису в обох списках
// буває сирий (старий чат) і `manual_<id>` (список Операцій), тож знімаємо й
// додаємо з урахуванням обох форм.
import {
  manualLinkKey,
  rawManualId,
} from "@sergeant/finyk-domain/domain/debtLinkKeys";
import {
  parseRefundCategory,
  parseRefundPreviousCategory,
} from "@sergeant/finyk-domain/lib/refundCredits";
import { finykChatWrite } from "./dualWriteBridge";
import {
  finykTransactionExists,
  finykTransactionLabel,
  unknownTransactionMessage,
} from "./entityLookup";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import type { ChatActionResult } from "../types";

function keyForms(id: string): string[] {
  const raw = rawManualId(id);
  return [...new Set([id, raw, manualLinkKey(raw)])];
}

function labelPart(id: string): string {
  const label = finykTransactionLabel(id);
  return label ? ` ${label}` : "";
}

/** `exclude` або `restore` для `hide_transaction`; `hide` лишається в `transactions.ts`. */
export function setTransactionVisibility(
  txId: string,
  mode: "exclude" | "restore",
): ChatActionResult {
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const raw = rawManualId(txId);
  const isManual = cache.manualExpenses.some((e) => String(e.id ?? "") === raw);
  const forms = new Set(keyForms(txId));
  const hidden = cache.hiddenTransactions.filter((k) => forms.has(k));
  const excluded = (cache.excludedStatTxIds ?? []).filter((k) => forms.has(k));
  // Прихована операція зникає зі списків, тож існування звіряємо ще й за
  // ключем у списку прихованих.
  if (
    !finykTransactionExists(txId) &&
    !finykTransactionExists(raw) &&
    hidden.length === 0 &&
    excluded.length === 0
  ) {
    return unknownTransactionMessage(txId);
  }
  const label = labelPart(isManual ? raw : txId);
  const canonical = isManual ? manualLinkKey(raw) : txId;

  if (mode === "exclude") {
    if (excluded.length > 0) {
      return `Операцію${label} уже не враховано в статистиці (id:${txId})`;
    }
    if (hidden.length > 0) {
      return `Операцію${label} приховано, у статистику вона й так не йде. Щоб повернути її, режим restore (id:${txId})`;
    }
    const prev = cache.excludedStatTxIds ?? [];
    void finykChatWrite("finyk_excluded_stat_txs", [...prev, canonical]);
    return {
      result: `Операцію${label} більше не враховано в статистиці, у списку вона лишилась (id:${txId})`,
      undo: () => {
        const cur = warmFinykCache()?.excludedStatTxIds ?? [];
        void finykChatWrite(
          "finyk_excluded_stat_txs",
          cur.filter((k) => k !== canonical),
        );
      },
    };
  }

  if (hidden.length === 0 && excluded.length === 0) {
    return `Операція${label} і так видима й рахується в статистиці (id:${txId})`;
  }
  if (excluded.length > 0) {
    void finykChatWrite(
      "finyk_excluded_stat_txs",
      (cache.excludedStatTxIds ?? []).filter((k) => !forms.has(k)),
    );
  }
  if (hidden.length > 0) {
    void finykChatWrite(
      "finyk_hidden_txs",
      cache.hiddenTransactions.filter((k) => !forms.has(k)),
    );
  }
  // Як `toggleExcludeFromStats` в UI: повернення у статистику знімає маркер
  // повернення коштів і вертає категорію, яку він перекривав.
  let markerCat: { key: string; prev: string | undefined } | null = null;
  if (excluded.length > 0) {
    for (const key of forms) {
      const marker = cache.txCategories[key];
      if (parseRefundCategory(marker) === null) continue;
      const cats = { ...cache.txCategories } as Record<string, string>;
      const previous = parseRefundPreviousCategory(marker);
      if (previous) cats[key] = previous;
      else delete cats[key];
      void finykChatWrite("finyk_tx_cats", cats);
      markerCat = { key, prev: marker };
      break;
    }
  }
  const what =
    hidden.length > 0 ? "повернуто зі схованих" : "знову в статистиці";
  return {
    result: `Операцію${label} ${what} (id:${txId})`,
    undo: () => {
      const cur = warmFinykCache();
      if (!cur) return;
      if (excluded.length > 0) {
        void finykChatWrite("finyk_excluded_stat_txs", [
          ...(cur.excludedStatTxIds ?? []),
          ...excluded,
        ]);
      }
      if (hidden.length > 0) {
        void finykChatWrite("finyk_hidden_txs", [
          ...cur.hiddenTransactions,
          ...hidden,
        ]);
      }
      if (markerCat) {
        void finykChatWrite("finyk_tx_cats", {
          ...cur.txCategories,
          [markerCat.key]: markerCat.prev,
        });
      }
    },
  };
}
