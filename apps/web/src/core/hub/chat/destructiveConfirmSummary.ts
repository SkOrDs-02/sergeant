/**
 * Last validated: 2026-08-25
 * Status: Active
 *
 * Компактний людський опис аргументів деструктивного tool-виклику для
 * `DestructiveConfirmModal` (audit B39, canon `hub-coach` §8).
 *
 * AI-CONTEXT: до фіксу B39 діалог показував лише ІМʼЯ інструмента —
 * користувач погоджувався на «batch_categorize» не бачачи ні патерна, ні
 * скільки транзакцій воно зачепить. Ця функція рахує підсумок ЛИШЕ з уже
 * наявних аргументів моделі (`tc.input`), синхронно й без жодного читання
 * сховища чи повторного прогону пошуку/фільтра — модал стоїть ПЕРЕД
 * виконанням, а дублювати бізнес-логіку виконавця тут означало б два
 * місця, які можуть розійтись.
 *
 * Тому для `batch_categorize` число — це СТЕЛЯ запиту (`clampLimit` у
 * `finykActions/search.ts`, 1..50, дефолт 20), а не гарантована кількість
 * знайдених транзакцій: справжнє число зʼявиться лише в тексті результату
 * ПІСЛЯ виконання. Текст навмисно каже «до N», а не «N» — це чесна межа,
 * а не омана.
 */

import { peekUndoEntry } from "../../lib/chatActions/undoStack";
import {
  categoryLabelFor,
  habitNameFor,
} from "../../lib/hubChatActionCardsHelpers";
import {
  finykTransactionLabel,
  normalizeFinykId,
} from "../../lib/chatActions/finykActions/entityLookup";
import {
  resolveInjurySite,
  siteLabel,
} from "../../lib/chatActions/fizrukActions/injuries";
import { silpoCartConfirmSummary } from "../../lib/chatActions/silpoCartAction";

const BATCH_CATEGORIZE_DEFAULT_LIMIT = 20;

/**
 * Людська назва категорії Фініка за її id. Модель шле id (`transport`), і
 * діалог підтвердження показував «витрата 120 грн, transport» — англійський
 * ідентифікатор в українському UI (прогін `full-2026-11-19`). Невідомий id
 * (власна категорія, вже людський рядок) лишається як є.
 */
function categoryLabel(id: string): string {
  return categoryLabelFor(id)?.toLowerCase() ?? id;
}
const BATCH_CATEGORIZE_MAX_LIMIT = 50;

function clampBatchLimit(raw: unknown): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return BATCH_CATEGORIZE_DEFAULT_LIMIT;
  return Math.min(BATCH_CATEGORIZE_MAX_LIMIT, Math.max(1, Math.floor(parsed)));
}

/**
 * `undefined` — інструмент або не має аргументів, вартих показу
 * (`clear_pantry` не приймає жодних), або аргумент, потрібний для
 * підсумку, відсутній/невалідний. Модал у цьому разі просто не покаже
 * другий рядок під назвою інструмента.
 */
export function summarizeDestructiveToolInput(
  name: string,
  input: Record<string, unknown>,
): string | undefined {
  switch (name) {
    case "batch_categorize": {
      const rawPattern = input["pattern"];
      const pattern = typeof rawPattern === "string" ? rawPattern.trim() : "";
      const limit = clampBatchLimit(input["limit"]);
      return pattern
        ? `патерн «${pattern}», до ${limit} операцій`
        : `до ${limit} операцій`;
    }
    case "delete_transaction": {
      const rawTxId = input["tx_id"];
      const txId = typeof rawTxId === "string" ? rawTxId.trim() : "";
      // Людині показуємо підпис операції («Кава» на 150 грн), а не id:
      // діалог питав дозволу видалити «операція d23f22e8-7406-…» (прогін
      // full-2026-11-25). Це читання прогрітого кешу, а не повтор логіки
      // виконавця; операції немає в кеші → рядка немає, id не показуємо.
      const label = txId ? finykTransactionLabel(normalizeFinykId(txId)) : "";
      return label ? `операція ${label}` : undefined;
    }
    case "forget": {
      const rawFactId = input["fact_id"];
      const factId = typeof rawFactId === "string" ? rawFactId.trim() : "";
      return factId ? `запис ${factId}` : undefined;
    }
    case "import_monobank_range": {
      const rawFrom = input["from"];
      const rawTo = input["to"];
      const from = typeof rawFrom === "string" ? rawFrom.trim() : "";
      const to = typeof rawTo === "string" ? rawTo.trim() : "";
      // Коротке «–», а не довге «—»: тут тире несе граматику діапазону,
      // а не паузу в реченні (канон §9а). Довге лишалось би ШІ-тиром і
      // тепер червонить `sergeant-design/ukrainian-copy`.
      return from && to ? `період ${from} – ${to}` : undefined;
    }
    case "remember": {
      const rawFact = input["fact"];
      const fact = typeof rawFact === "string" ? rawFact.trim() : "";
      if (!fact) return undefined;
      return `«${fact.length > 80 ? `${fact.slice(0, 79)}…` : fact}»`;
    }
    case "set_one_time_reminder": {
      // Людина бачить і текст пушу, і момент: саме текст міг прийти з чужого
      // тексту (аудит безпеки 2026-12), тож показуємо його до згоди.
      const rawText = input["text"];
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text) return undefined;
      const shown = `«${text.length > 80 ? `${text.slice(0, 79)}…` : text}»`;
      const rawDue = input["due_at"];
      const due =
        typeof rawDue === "string" ? rawDue.trim().replace("T", " ") : "";
      return due ? `${shown} на ${due}` : shown;
    }
    case "add_to_silpo_cart":
      // Зовнішній запис: людина бачить ТОЙ САМИЙ перелік, який візьме
      // виконавець (спільний `resolveSilpoCartItems`), а не переказ моделі.
      return silpoCartConfirmSummary(input);
    case "create_transaction": {
      const amount = Number(input["amount"]);
      if (!Number.isFinite(amount)) return undefined;
      const kind = input["type"] === "income" ? "дохід" : "витрата";
      const rawCat = input["category"];
      const category = typeof rawCat === "string" ? rawCat.trim() : "";
      return category
        ? `${kind} ${amount} грн, ${categoryLabel(category)}`
        : `${kind} ${amount} грн`;
    }
    case "export_module_data": {
      const rawModule = input["module"];
      const mod = typeof rawModule === "string" ? rawModule.trim() : "";
      if (!mod) return undefined;
      const rawFormat = input["format"];
      const format =
        typeof rawFormat === "string" && rawFormat.trim()
          ? rawFormat.trim()
          : "text";
      return `модуль ${mod}, формат ${format}`;
    }
    case "mark_injury": {
      const rawSite = input["site"];
      const site = typeof rawSite === "string" ? rawSite.trim() : "";
      const verb = input["action"] === "clear" ? "зняти позначку" : "позначити";
      if (!site) return verb;
      const id = resolveInjurySite(site);
      const rawNote = input["note"];
      const note = typeof rawNote === "string" ? rawNote.trim() : "";
      return `${verb}: ${id ? siteLabel(id) : site}${note ? `, нотатка «${note}»` : ""}`;
    }
    case "log_workout": {
      const rawDate = input["date"];
      const date = typeof rawDate === "string" ? rawDate.trim() : "";
      const names = (
        Array.isArray(input["exercises"]) ? input["exercises"] : []
      )
        .map((e: { name?: unknown } | null) =>
          typeof e?.name === "string" ? e.name.trim() : "",
        )
        .filter(Boolean);
      const shown = names.slice(0, 4).join(", ");
      const more = names.length > 4 ? ` і ще ${names.length - 4}` : "";
      return [date, `${shown}${more}`].filter(Boolean).join(": ") || undefined;
    }
    case "log_meal": {
      const rawName = input["name"];
      const mealName = typeof rawName === "string" ? rawName.trim() : "";
      const kcal = Number(input["kcal"]);
      const energy =
        Number.isFinite(kcal) && kcal > 0 ? `${Math.round(kcal)} ккал` : "";
      return [mealName, energy].filter(Boolean).join(", ") || undefined;
    }
    case "delete_habit": {
      const rawId = input["habit_id"];
      const id = typeof rawId === "string" ? rawId.trim() : "";
      // Назва звички з локального стану; сирий id людині не показуємо.
      const label = id ? habitNameFor(id) : undefined;
      return label ? `звичка «${label}» разом з історією` : undefined;
    }
    case "clear_pantry":
      return "усі позиції комори, у всіх місцях";
    case "undo_last_action": {
      // Показуємо, ЩО саме відкотиться: людина бачить дію, а не слово «скасувати».
      const top = peekUndoEntry();
      return top && !top.consumed ? `скасувати: ${top.summary}` : undefined;
    }
    default:
      return undefined;
  }
}
