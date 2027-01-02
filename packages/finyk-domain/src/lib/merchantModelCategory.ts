/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Крок 5 каскаду категорій: модель для мерчантів, яких лишила «Іншим» уся
 * автоматика (спека `docs/work/specs/finyk-smart-categorization.md`, етап 2).
 *
 * Рішення моделі приходять із сервера як дані (спільний кеш на ключ мерчанта)
 * і лежать у локальному сторі клієнта. Тут лише чисті правила, коли рішення
 * діє:
 *
 *   - лише банківська операція: ручні записи несуть явну категорію людини;
 *   - витрата за ключем мерчанта; надходження лише від компанії чи ФОП
 *     («Від: ТОВ …»), за ключем платника з префіксом `in:` (рішення власника
 *     2026-12-16). Переказ від людини моделі не йде;
 *   - без явного override-а і без правила мерчанта: обидва сильніші;
 *   - лише коли каскад без моделі дав «Інше»: модель не перебиває MCC і слова;
 *   - впевненість ≥ 0,8 ставить категорію з позначкою «авто», нижче лише
 *     підказка (рішення власника 2026-12-14, варіант А).
 */
import {
  ASSET_INCOME_CATEGORY_ID,
  MCC_CATEGORIES,
  INTERNAL_TRANSFER_ID,
  P2P_TRANSFER_ID,
} from "../constants.js";
import {
  getExpenseCategoryForTransaction,
  getIncomeCategoryForTransaction,
  getMerchantRuleCategoryId,
  type CategorizedTransactionLike,
} from "./categories.js";
import { startsWithLegalForm } from "./legalForms.js";
import { normalizeMerchantKey } from "./recurringDetect.js";
import {
  merchantKeyOfTransaction,
  merchantRuleKindOf,
  type MerchantRuleIndex,
  type MerchantRuleTxLike,
} from "./merchantRules.js";

/**
 * Версія питання до моделі: набір категорій і промпт. Зміна набору піднімає
 * число, і старі рішення кешу (сервер) та стору (клієнт) перестають діяти.
 * 2: додано категорію `ai` (2026-12-14).
 * 3: додано категорію `delivery` (2026-12-16).
 * 4: додано категорії `rent` і `taxes` (2027-01-02).
 */
export const MERCHANT_MODEL_CATALOG_VERSION = 4;

/** Від цієї впевненості модель ставить категорію сама (варіант А). */
export const MERCHANT_MODEL_AUTO_CONFIDENCE = 0.8;

/**
 * Слабка відповідь моделі: «не знаю» (`other`) або впевненість нижче 0,5.
 * Такі відповіді не закріплюються назавжди, а перепитуються (рішення
 * власника 2026-12-16): модель на тому самому мерчанті відповідає по-різному,
 * і випадкове «Інше» не має лишатись у спільному кеші на все життя ключа.
 */
export const MERCHANT_MODEL_WEAK_CONFIDENCE = 0.5;

/** Слабку відповідь перепитуємо не раніше, ніж через стільки. */
export const MERCHANT_MODEL_WEAK_REASK_MS = 14 * 24 * 60 * 60_000;

/** Після стількох слабких відповідей поспіль мерчанта більше не питаємо. */
export const MERCHANT_MODEL_MAX_WEAK_ATTEMPTS = 3;

export function isWeakMerchantModelDecision(d: {
  categoryId: string;
  confidence: number;
}): boolean {
  return (
    d.categoryId === "other" || d.confidence < MERCHANT_MODEL_WEAK_CONFIDENCE
  );
}

/**
 * Категорії, які модель може назвати. Без «Іншого» (це відмова, не
 * відповідь), без переказів (внутрішній і людям визначає парний матчер і
 * MCC 4829, не опис) і без боргів: борг визначається доказом, а не здогадом
 * (AI-DANGER біля `debt` у `constants.ts`).
 */
const EXCLUDED_IDS: ReadonlySet<string> = new Set([
  "other",
  "debt",
  INTERNAL_TRANSFER_ID,
  P2P_TRANSFER_ID,
]);

export const MERCHANT_MODEL_CATEGORY_IDS: readonly string[] =
  MCC_CATEGORIES.map((c) => c.id).filter((id) => !EXCLUDED_IDS.has(id));

export function isMerchantModelCategoryId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    (MERCHANT_MODEL_CATEGORY_IDS as readonly string[]).includes(id)
  );
}

/**
 * Префікс ключа платника надходження. Ключ витрат і ключ надходжень живуть
 * в одному кеші й одному сторі рішень, а «тов нова пошта» як продавець і як
 * платник це різні питання з різними відповідями.
 */
export const MERCHANT_MODEL_INCOME_KEY_PREFIX = "in:";

/**
 * Категорії надходжень, які модель може назвати (id вибору категорії
 * надходження). Без «Надходження» (це відмова, модель каже `other`), без
 * боргу (доказ, не здогад) і без повернення (його ставить людина з
 * привʼязкою до покупки). «Дохід з активів» для фондів, дивідендів і
 * відсотків (рішення власника 2026-12-16).
 */
export const MERCHANT_MODEL_INCOME_CATEGORY_IDS: readonly string[] = [
  "salary",
  "freelance",
  "cashback",
  "pension",
  ASSET_INCOME_CATEGORY_ID,
];

export function isMerchantModelIncomeCategoryId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    (MERCHANT_MODEL_INCOME_CATEGORY_IDS as readonly string[]).includes(id)
  );
}

export function isIncomeMerchantModelKey(key: string): boolean {
  return key.startsWith(MERCHANT_MODEL_INCOME_KEY_PREFIX);
}

const PAYER_MARKER = /(?:^|[^\p{L}])(?:від|відправник|платник|from)\s*:\s*/iu;

/**
 * Ключ платника надходження для моделі або `""`. Лише компанія чи ФОП: назва
 * після маркера («Від: ТОВ "Х"») чи сам опис мусять починатись із правової
 * форми. Так імʼя людини у спільний кеш не потрапляє.
 */
export function incomePayerModelKey(
  description: string | null | undefined,
): string {
  const text = String(description ?? "");
  const marker = PAYER_MARKER.exec(text);
  const payer = marker ? text.slice(marker.index + marker[0].length) : text;
  if (!startsWithLegalForm(payer)) return "";
  const key = normalizeMerchantKey(payer);
  return key ? `${MERCHANT_MODEL_INCOME_KEY_PREFIX}${key}` : "";
}

/** Ключ, під яким лежить рішення моделі про цю операцію (`""`, якщо нема). */
export function merchantModelKeyOfTransaction(tx: MerchantRuleTxLike): string {
  const kind = merchantRuleKindOf(tx);
  if (kind === "income") return incomePayerModelKey(tx.description);
  if (kind === "expense") return merchantKeyOfTransaction(tx);
  return "";
}

export interface MerchantModelDecision {
  /** Id з `MERCHANT_MODEL_CATEGORY_IDS` або `"other"` (модель не знає). */
  categoryId: string;
  confidence: number;
  /** Коли клієнт отримав рішення (мс); для перепитування слабких. */
  receivedAt?: number;
}

/**
 * Чи пора клієнту перепитати локальне рішення: слабке і старше за
 * `MERCHANT_MODEL_WEAK_REASK_MS`. Рішення без часу (записане до появи
 * поля) вважається старим.
 */
export function isMerchantModelDecisionDue(
  d: MerchantModelDecision,
  now: number,
): boolean {
  return (
    isWeakMerchantModelDecision(d) &&
    now - (d.receivedAt ?? 0) >= MERCHANT_MODEL_WEAK_REASK_MS
  );
}

/** Рішення за ключем мерчанта (`normalizeMerchantKey`). */
export type MerchantModelDecisions = Readonly<
  Record<string, MerchantModelDecision | undefined>
>;

export interface MerchantModelVerdict {
  kind: "expense" | "income";
  categoryId: string;
  confidence: number;
  /** `true`: категорія ставиться сама; `false`: лише підказка. */
  auto: boolean;
}

type TxLike = MerchantRuleTxLike & { id?: string | undefined };

function isManual(tx: TxLike): boolean {
  return tx.manual === true || tx._manual === true || tx.source === "manual";
}

/**
 * Ключ, про який варто спитати модель, або `""`. Банківська операція без
 * override-а і правила, яку каскад лишив «Іншим» (витрата) чи
 * «Надходженням» (надходження від компанії чи ФОП).
 */
export function merchantKeyNeedingModel(
  tx: TxLike,
  explicitOverrideId: string | null | undefined,
  merchantRules: MerchantRuleIndex | null | undefined,
  customCategories: readonly unknown[] = [],
): string {
  if (!tx || isManual(tx) || explicitOverrideId) return "";
  const kind = merchantRuleKindOf(tx);
  if (!kind) return "";
  const key = merchantModelKeyOfTransaction(tx);
  if (!key) return "";
  if (getMerchantRuleCategoryId(tx, merchantRules, kind, customCategories))
    return "";
  if (kind === "income") {
    const income = getIncomeCategoryForTransaction(
      tx as CategorizedTransactionLike,
      null,
      customCategories,
      null,
    );
    return income.id === "other-income" ? key : "";
  }
  const base = getExpenseCategoryForTransaction(
    tx as CategorizedTransactionLike,
    null,
    customCategories,
    null,
  );
  return base.id === "other" ? key : "";
}

/**
 * Що каже модель про цю операцію, або `null`, коли рішення немає чи воно не
 * діє (операція вже має категорію сильнішим доказом).
 */
export function merchantModelVerdict(
  tx: TxLike,
  decisions: MerchantModelDecisions | null | undefined,
  explicitOverrideId: string | null | undefined,
  merchantRules: MerchantRuleIndex | null | undefined,
  customCategories: readonly unknown[] = [],
): MerchantModelVerdict | null {
  if (!decisions) return null;
  // Дешевий відсів спершу: ключ без рішення не вартий повного каскаду.
  const quickKey = merchantModelKeyOfTransaction(tx);
  const decision = quickKey ? decisions[quickKey] : undefined;
  if (!decision) return null;
  const kind = isIncomeMerchantModelKey(quickKey) ? "income" : "expense";
  const known =
    kind === "income"
      ? isMerchantModelIncomeCategoryId(decision.categoryId)
      : isMerchantModelCategoryId(decision.categoryId);
  if (!known) return null;
  const key = merchantKeyNeedingModel(
    tx,
    explicitOverrideId,
    merchantRules,
    customCategories,
  );
  if (!key) return null;
  return {
    kind,
    categoryId: decision.categoryId,
    confidence: decision.confidence,
    auto: decision.confidence >= MERCHANT_MODEL_AUTO_CONFIDENCE,
  };
}
