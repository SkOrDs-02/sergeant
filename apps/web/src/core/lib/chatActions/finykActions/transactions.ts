// Chat-action executors run outside React. Стан читається з SQLite warm
// cache (`warmFinykCache`), а не з kv — див. warmCache.ts (data-08).
import { finykChatWrite } from "./dualWriteBridge";
import { validateTransactionInput } from "./transactionInputValidation";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import {
  finykCategoryExists,
  finykExpenseAmountUah,
  finykTransactionExists,
  finykTransactionLabel,
  normalizeFinykId,
  unknownCategoryMessage,
  unknownTransactionMessage,
} from "./entityLookup";
import { resolveExpenseCategoryMeta } from "../../../../modules/finyk/utils";
import {
  triggerHiddenTransactionSqliteMirror,
  triggerManualExpenseDeleteSqliteMirror,
} from "../../../../modules/finyk/lib/sqliteWriter";
import { emitFinykExpenseRoutineAutoMark } from "../../../../modules/finyk/lib/routineAutoMark";
import { chatExpenseDayKey, chatExpenseInstant } from "./chatExpenseInstant";
import { resolveManualExpenseId } from "./manualCategory";
import { setTransactionVisibility } from "./visibility";
import { formatNumberUk } from "@sergeant/shared";
import { manualLinkKey } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import type {
  CreateTransactionAction,
  DeleteTransactionAction,
  HideTransactionAction,
  SplitTransactionAction,
  UpdateTransactionAction,
  ChatActionResult,
} from "../types";

type ManualExpenseRow = {
  id: string;
  date: string;
  description?: string;
  amount: number;
  category?: string;
  type?: string;
};

/**
 * Підказка моделі в результаті запису (людині її не показують,
 * `chatDisplayText.ts`): id ручного запису буває будь-якого формату, тож без
 * неї модель на «видали ту, що щойно додав» приймала серверний UUID за
 * банківську операцію і ховала її замість видалити (prod-2026-11-30, P7c).
 */
export const MANUAL_RECORD_MODEL_HINT =
  " (для моделі: це ручний запис, на «видали» бери delete_transaction з цим id, не hide_transaction)";

/**
 * Подія «записана витрата» для автовідмітки Рутини (рішення founder-а
 * 2026-11-18): витрата з чату записана самою людиною, як і з форми. Явна дата
 * `YYYY-MM-DD` уже є день-ключем, без неї день бере годинник пристрою
 * (ADR-0078), а не київську північ із `isoDate`. Спільна для серверного шляху
 * і локального фолбеку; дохід, збій запису і відкат її не викликають.
 */
export function emitChatExpenseRoutineAutoMark(
  date: string | undefined,
  recordedAt: Date = new Date(),
): void {
  emitFinykExpenseRoutineAutoMark(chatExpenseDayKey(date) ?? recordedAt);
}

export function createTransaction(
  action: CreateTransactionAction,
): ChatActionResult {
  const { type, category, description, date } = action.input;
  // Ті самі межі, що на сервері (сума, довжина опису, діапазон дати): цей шлях
  // — дохід і офлайн-фолбек витрати — не проходить `ManualExpenseCreateSchema`.
  const checked = validateTransactionInput(action.input);
  if (!checked.ok) return checked.message;
  const amt = checked.amount;
  const txType = type === "income" ? "income" : "expense";
  // Мить запису фіксуємо тут, а не в `.then` після SQLite: день події для
  // Рутини має бути днем, коли людина записала витрату, а не днем, коли
  // відпрацював запис (різниця видна біля півночі).
  const recordedAt = new Date();
  // Як форма ручної витрати: сьогодні — час запису, не київська північ.
  const isoDate = chatExpenseInstant(date, recordedAt);
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const customC = cache.customCategories;
  let categoryLabel = "";
  if (category && category.trim()) {
    const meta = resolveExpenseCategoryMeta(category.trim(), customC);
    categoryLabel = meta?.label || category.trim();
  }
  const manualId = `m_${crypto.randomUUID()}`;
  const manualExpenses: ManualExpenseRow[] = [...cache.manualExpenses];
  const entry = {
    id: manualId,
    date: isoDate,
    description: description?.trim() || "",
    amount: Math.abs(amt),
    category: category?.trim() || "",
    type: txType,
  };
  manualExpenses.unshift(entry);
  const write = finykChatWrite("finyk_manual_expenses_v1", manualExpenses);
  if (txType === "expense") {
    // Лише коли запис ліг: відмова чи тайм-аут SQLite не відмічає звичку.
    void write.then(
      (ok) => {
        if (ok) emitChatExpenseRoutineAutoMark(date, recordedAt);
      },
      () => undefined,
    );
  }
  const label = categoryLabel ? ` (${categoryLabel})` : "";
  const human = txType === "income" ? "Дохід" : "Витрату";
  const result = `${human} ${formatNumberUk(amt)} грн${description ? ` "${description.trim()}"` : ""}${label} записано (id:${manualId})${MANUAL_RECORD_MODEL_HINT}`;
  // Undo видаляє щойно додану транзакцію за `manualId`. Якщо юзер
  // паралельно встиг видалити її іншим шляхом — ідемпотентно
  // нічого не робимо (а не throw): двічі натиснений undo не має
  // дати "не вдалось повернути".
  return {
    result,
    undo: () => undoManualExpenseCreate(manualId),
  };
}

/**
 * Відкат щойно створеного ручного запису: той самий шлях, що й
 * `delete_transaction` (LS-рядок геть, soft-delete у SQLite, далі sync доносить
 * `deleted_at` на сервер). Спільний для офлайн-фолбеку і серверного шляху
 * `create_transaction`.
 */
export function undoManualExpenseCreate(manualId: string): void {
  const current = warmFinykCache()?.manualExpenses ?? [];
  const next = current.filter((tx) => tx.id !== manualId);
  if (next.length !== current.length) {
    void finykChatWrite("finyk_manual_expenses_v1", next);
  }
  // Keep SQLite in step with the LS undo so the row stops showing up
  // in the overlay read. Soft-delete is idempotent — safe to fire
  // even if the LS entry was already removed elsewhere.
  triggerManualExpenseDeleteSqliteMirror(manualId);
}

/** ` «Кава» на 120 грн` для речення «Операцію… видалено»; порожньо без підпису. */
function labelPart(id: string): string {
  const label = finykTransactionLabel(id);
  return label ? ` ${label}` : "";
}

export function hideTransaction(
  action: HideTransactionAction,
): ChatActionResult {
  const txId = normalizeFinykId(action.input.tx_id);
  const mode = String(action.input.mode ?? "hide")
    .trim()
    .toLowerCase();
  if (mode === "restore" || mode === "exclude") {
    if (!txId) return "Потрібен tx_id.";
    return setTransactionVisibility(txId, mode);
  }
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  if (!finykTransactionExists(txId)) return unknownTransactionMessage(txId);
  // Ручний запис ховаємо під `manual_<id>`: так його шукають Огляд, Операції
  // і канонічний excluded-set; сирий id там ніхто не звіряє.
  const isManual = cache.manualExpenses.some(
    (tx) => String(tx.id ?? "") === txId,
  );
  const key = isManual ? manualLinkKey(txId) : txId;
  const hidden = [...cache.hiddenTransactions];
  if (!hidden.includes(key)) {
    hidden.push(key);
    void finykChatWrite("finyk_hidden_txs", hidden);
  }
  // Mirror into `finyk_hidden_transactions` — the hidden-tx read
  // (search / analytics / report) overlays from SQLite. Idempotent.
  triggerHiddenTransactionSqliteMirror(key);
  return `Операцію${labelPart(txId)} приховано зі статистики (id:${txId})`;
}

export function deleteTransaction(
  action: DeleteTransactionAction,
): ChatActionResult {
  const id = normalizeFinykId(action.input.tx_id);
  if (!id) return "Потрібен tx_id для видалення.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const list = cache.manualExpenses;
  const idx = list.findIndex((t) => String(t.id ?? "") === id);
  if (idx < 0) {
    // «Ручний» визначає сховище, а не префікс id. Перевірка `m_` пускала
    // лише записи офлайн-шляху чату: ручні записи з форми (`mx_…`) і з
    // сервера (голий UUID) відхилялись як «не ручні», тож Сержант не міг
    // видалити витрату, яку сам щойно записав (прогін full-2026-11-25).
    if (finykTransactionExists(id)) {
      return `Операцію${labelPart(id)} не видалено (id:${id}): це операція з банку, її можна лише приховати. (для моделі: запропонуй hide_transaction)`;
    }
    return unknownTransactionMessage(id);
  }
  // Підпис рахуємо до запису: після нього операції в кеші вже немає.
  const label = labelPart(id);
  const next = list.slice();
  next.splice(idx, 1);
  void finykChatWrite("finyk_manual_expenses_v1", next);
  triggerManualExpenseDeleteSqliteMirror(id);
  return `Операцію${label} видалено (id:${id})`;
}

/**
 * Правка РУЧНОГО запису (сума, опис, дата, категорія). Банківські операції
 * не редагуються: для них `change_category`, `hide_transaction`,
 * `split_transaction`. Усе пишеться одним записом `finyk_manual_expenses_v1`;
 * undo повертає попередній рядок і зняті override-и категорії.
 */
export function updateTransaction(
  action: UpdateTransactionAction,
): ChatActionResult {
  const input = action.input;
  const id = normalizeFinykId(input.tx_id);
  if (!id) return "Потрібен tx_id для правки.";
  const hasAmount = input.amount != null && input.amount !== "";
  const hasDescription = typeof input.description === "string";
  const hasDate = typeof input.date === "string" && input.date.trim() !== "";
  const category = normalizeFinykId(input.category);
  if (!hasAmount && !hasDescription && !hasDate && !category) {
    return "Не вказано, що змінити: потрібне хоч одне з amount, description, date, category.";
  }
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const rowId = resolveManualExpenseId(cache, id);
  if (rowId === null) {
    if (finykTransactionExists(id)) {
      return `Операцію${labelPart(id)} не змінено (id:${id}): це операція з банку, редагуються лише ручні записи. (для моделі: для банківської є change_category, split_transaction, hide_transaction)`;
    }
    return unknownTransactionMessage(id);
  }
  const prev = cache.manualExpenses.find((e) => String(e.id ?? "") === rowId);
  if (!prev) return unknownTransactionMessage(id);
  const newDescription =
    typeof input.description === "string" ? input.description.trim() : null;
  const newDate = hasDate ? String(input.date).trim() : null;
  // Ті самі межі, що при створенні (сума, довжина опису, діапазон дати).
  const checked = validateTransactionInput({
    amount: hasAmount ? Number(input.amount) : Number(prev.amount),
    description: newDescription ?? prev.description,
    ...(newDate ? { date: newDate } : {}),
  });
  if (!checked.ok) return checked.message;
  if (category && !finykCategoryExists(category)) {
    return unknownCategoryMessage(category);
  }
  const label = labelPart(rowId);
  const next: ManualExpenseRow = {
    ...(prev as ManualExpenseRow),
    ...(hasAmount ? { amount: Math.abs(checked.amount) } : {}),
    ...(newDescription !== null ? { description: newDescription } : {}),
    ...(newDate ? { date: chatExpenseInstant(newDate) } : {}),
    ...(category ? { category } : {}),
  };
  void finykChatWrite(
    "finyk_manual_expenses_v1",
    cache.manualExpenses.map((e) => (String(e.id ?? "") === rowId ? next : e)),
  );
  // Ручна категорія в самому рядку; override-и під сирим і `manual_<id>`
  // ключами перебили б її (див. manualCategory.ts), тож знімаємо й
  // повертаємо в undo.
  const removedOverrides: Record<string, string> = {};
  if (category) {
    const cats = { ...cache.txCategories } as Record<string, string>;
    for (const key of [rowId, manualLinkKey(rowId)]) {
      if (cats[key] === undefined) continue;
      removedOverrides[key] = cats[key];
      delete cats[key];
    }
    if (Object.keys(removedOverrides).length > 0) {
      void finykChatWrite("finyk_tx_cats", cats);
    }
  }
  const changed = [
    hasAmount ? `сума ${formatNumberUk(Math.abs(checked.amount))} грн` : "",
    hasDescription ? "опис" : "",
    hasDate ? "дата" : "",
    category
      ? `категорія ${resolveExpenseCategoryMeta(category, cache.customCategories)?.label || category}`
      : "",
  ].filter(Boolean);
  return {
    result: `Операцію${label} оновлено: ${changed.join(", ")} (id:${rowId})`,
    undo: () => {
      const current = warmFinykCache();
      if (!current) return;
      void finykChatWrite(
        "finyk_manual_expenses_v1",
        current.manualExpenses.map((e) =>
          String(e.id ?? "") === rowId ? prev : e,
        ),
      );
      if (Object.keys(removedOverrides).length > 0) {
        void finykChatWrite("finyk_tx_cats", {
          ...current.txCategories,
          ...removedOverrides,
        });
      }
    },
  };
}

export function splitTransaction(
  action: SplitTransactionAction,
): ChatActionResult {
  const { tx_id, parts: splitParts } = action.input;
  const id = normalizeFinykId(tx_id);
  if (!id) return "Потрібен tx_id.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  if (!finykTransactionExists(id)) return unknownTransactionMessage(id);
  if (!Array.isArray(splitParts) || splitParts.length < 2)
    return "Потрібно мінімум 2 частини для розділення.";
  const splits: Record<
    string,
    Array<{ categoryId: string; amount: number }>
  > = { ...(cache.txSplits as Record<string, never>) };
  // Сума частин ЗАМІНЮЄ суму операції в статистиці й лімітах
  // (`getTxStatAmount`), тож, як і редактор спліту в UI, приймаємо лише
  // розподіл витрати рівно на її суму.
  const total = finykExpenseAmountUah(id);
  if (total === null)
    return `Операцію${labelPart(id)} не розділено (id:${id}): розділити можна лише витрату.`;
  const customC = cache.customCategories;
  const newSplits = splitParts.map((p) => ({
    categoryId: normalizeFinykId(p.category_id),
    amount: Math.abs(Number(p.amount)),
  }));
  if (newSplits.some((s) => !Number.isFinite(s.amount) || s.amount <= 0))
    return "Кожна частина має бути сумою в гривнях, більшою за 0.";
  const partsSum = newSplits.reduce((sum, s) => sum + s.amount, 0);
  if (Math.round(partsSum * 100) !== Math.round(total * 100))
    return `Операцію${labelPart(id)} не розділено (id:${id}): частини дають ${formatNumberUk(partsSum)} грн, а операція на ${formatNumberUk(total)} грн. Сума частин має дорівнювати сумі операції.`;
  const unknownPart = newSplits.find((s) => !finykCategoryExists(s.categoryId));
  if (unknownPart) return unknownCategoryMessage(unknownPart.categoryId);
  // Спліти для tx_id перезаписуються цілком: знімок попередніх потрібен
  // для undo (`undefined` — спліту не було, тож undo прибирає ключ).
  const prevSplit = (
    cache.txSplits as Record<
      string,
      Array<{ categoryId: string; amount: number }> | undefined
    >
  )[id];
  splits[id] = newSplits;
  void finykChatWrite("finyk_tx_splits", splits);
  const desc = newSplits
    .map((s) => {
      const cat = resolveExpenseCategoryMeta(s.categoryId, customC);
      return `${cat?.label || s.categoryId}: ${formatNumberUk(s.amount)} грн`;
    })
    .join(", ");
  return {
    result: `Операцію${labelPart(id)} розділено на ${newSplits.length} частин: ${desc} (id:${id})`,
    // Читає свіжий кеш і чіпає лише ключ цього tx, щоб не затерти спліти
    // інших операцій, змінені між дією й відкатом.
    undo: () => {
      const cur: Record<string, unknown> = {
        ...((warmFinykCache()?.txSplits as Record<string, unknown>) ?? {}),
      };
      if (prevSplit === undefined) delete cur[id];
      else cur[id] = prevSplit;
      void finykChatWrite("finyk_tx_splits", cur);
    },
  };
}
