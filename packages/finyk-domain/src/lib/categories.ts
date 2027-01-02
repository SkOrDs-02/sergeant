import {
  BRAND_FIRST_KEYWORDS,
  CATEGORY_RESOLUTION_ORDER,
  INCOME_CATEGORIES,
  INCOME_FIRST_KEYWORDS,
  LEFT_BOUNDARY_KEYWORDS,
  MCC_CATEGORIES,
  P2P_TRANSFER_ID,
  P2P_TRANSFER_MCCS,
  RIGHT_BOUNDARY_KEYWORDS,
  SPECIFIC_FIRST_IDS,
} from "../constants";
import {
  findMerchantRule,
  type MerchantRuleIndex,
  type MerchantRuleKind,
  type MerchantRuleTxLike,
} from "./merchantRules.js";
import { REFUND_CATEGORY_PREFIX } from "./refundNet.js";
import {
  legacyManualCategoryId,
  MANUAL_EXPENSE_TAXONOMY,
  MANUAL_INCOME_TAXONOMY,
} from "./manualTaxonomy.js";

/**
 * Мінімальний тип кастомної категорії: достатньо для overlay-пошуку
 * у `resolveExpenseOverride`. Поля додаткові (`color`, `emoji`) не
 * використовуються цим резолвером — тому лишаємо open-ended.
 */
export interface CategoryLike {
  id: string;
  label: string;
  mccs?: number[];
  keywords?: string[];
  color?: string;
  emoji?: string;
  kind?: "expense" | "income" | undefined;
}

/**
 * Канонічні categoryId, записані на самій транзакції, мають перевагу над
 * повторною евристикою за MCC/описом. Користувацький override лишається
 * найвищим пріоритетом.
 */
export interface CategorizedTransactionLike {
  description?: string | undefined;
  mcc?: number | undefined;
  categoryId?: string | undefined;
  manual?: boolean | undefined;
  _manual?: boolean | undefined;
  source?: string | undefined;
  time?: string | number | undefined;
  date?: string | number | undefined;
}

const DETAILED_CATEGORY_CUTOVER_MS = Date.parse("2026-08-31T21:00:00.000Z");

function preservePreCutoverTechCategory(
  category: CategoryLike,
  transaction: CategorizedTransactionLike,
): CategoryLike {
  const rawDate = transaction.time ?? transaction.date;
  if (category.id !== "tech" || rawDate == null) return category;
  const timestamp =
    typeof rawDate === "number"
      ? rawDate > 1e10
        ? rawDate
        : rawDate * 1000
      : new Date(rawDate).getTime();
  if (!Number.isFinite(timestamp) || timestamp >= DETAILED_CATEGORY_CUTOVER_MS)
    return category;
  return resolveExpenseOverride("shopping") ?? category;
}

/**
 * Широкий вхідний тип: і strict `CategoryLike[]` (мобільний), і легасі
 * `unknown[]` / `{ id: string; label?: string }[]` з `apps/web` повинні
 * прийматись без змін у web. Вузьке звуження відбувається всередині
 * функцій.
 */
type CategoryLikeInput = readonly unknown[];

// Ручна форма історично має дещо детальнішу таксономію за MCC-каталог.
// Ці id уже лежать у persisted blobs, тому їх не можна зводити до `other`
// або перейменовувати міграцією під час читання. Джерело правди —
// `manualTaxonomy.ts`; тут лише проєкція «id + підпис».
const MANUAL_EXPENSE_CATEGORIES: readonly CategoryLike[] =
  MANUAL_EXPENSE_TAXONOMY.map((d) => ({ id: d.id, label: d.label }));

const MANUAL_INCOME_CATEGORIES: readonly CategoryLike[] =
  MANUAL_INCOME_TAXONOMY.map((d) => ({ id: d.id, label: d.label }));

function isCategoryLike(v: unknown): v is CategoryLike {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { id?: unknown }).id === "string"
  );
}

function resolveExpenseOverride(
  overrideId: string | null | undefined,
  customCategories: CategoryLikeInput = [],
): CategoryLike | null {
  if (!overrideId) return null;
  const fromMcc = MCC_CATEGORIES.find((c: CategoryLike) => c.id === overrideId);
  if (fromMcc) return fromMcc;
  const fromManual = MANUAL_EXPENSE_CATEGORIES.find((c) => c.id === overrideId);
  if (fromManual) return fromManual;
  const custom = customCategories
    .filter(isCategoryLike)
    .find((c) => c.id === overrideId);
  if (custom) {
    return {
      id: custom.id,
      label: custom.label ?? "",
      mccs: [],
      keywords: [],
    };
  }
  return null;
}

/** Мітка категорії витрат за id (базові + користувацькі). */
export function resolveExpenseCategoryMeta(
  id: string | null | undefined,
  customCategories: CategoryLikeInput = [],
): CategoryLike | null {
  return resolveExpenseOverride(id, customCategories);
}

/**
 * Категорія за точною фразою надходження або `null`. `other-income` тут це
 * свідоме «Інше», а не брак доказів: імпорт не має ставити свій дефолт.
 */
export function incomeCategoryByPhrase(desc: string): CategoryLike | null {
  const d = desc.toLowerCase();
  const rule = INCOME_FIRST_KEYWORDS.find((r) =>
    r.keywords.some((k) => keywordMatches(d, k)),
  );
  return rule ? getIncomeCategory("", rule.id) : null;
}

export function getIncomeCategory(
  desc = "",
  overrideId: string | null = null,
  customCategories: CategoryLikeInput = [],
): CategoryLike {
  if (overrideId) {
    const found =
      MANUAL_INCOME_CATEGORIES.find((c: CategoryLike) => c.id === overrideId) ||
      INCOME_CATEGORIES.find((c: CategoryLike) => c.id === overrideId) ||
      MCC_CATEGORIES.find((c: CategoryLike) => c.id === overrideId);
    if (found) {
      const canonicalIncomeIds: Record<string, string> = {
        in_salary: "salary",
        in_freelance: "freelance",
        in_cashback: "cashback",
        in_pension: "pension",
        in_debt: "debt-income",
        in_other: "other-income",
      };
      const canonicalId = canonicalIncomeIds[found.id];
      return canonicalId
        ? (MANUAL_INCOME_CATEGORIES.find((c) => c.id === canonicalId) ?? found)
        : found;
    }
    const custom = customCategories
      .filter(isCategoryLike)
      .find((c) => c.kind === "income" && c.id === overrideId);
    if (custom)
      return { id: custom.id, label: custom.label ?? "", keywords: [] };
  }
  const d = desc.toLowerCase();
  const byPhrase = incomeCategoryByPhrase(desc);
  if (byPhrase) return byPhrase;
  for (const cat of INCOME_CATEGORIES as readonly CategoryLike[]) {
    if ((cat.keywords ?? []).some((k: string) => keywordMatches(d, k)))
      return getIncomeCategory("", cat.id, customCategories);
  }
  return getIncomeCategory("", "in_other", customCategories);
}

/**
 * «Поповнення «Назва»» (інколи «Поповнення банки «Назва»») — переказ у банку
 * Monobank. Те, що стоїть у лапках, — ІМʼЯ банки, яке дала людина (збір, ціль
 * накопичення), а не опис покупки й не імʼя людини-отримувача.
 *
 * AI-CONTEXT (2026-10-01): ключові слова категорій шукалися по всьому опису,
 * тож «Поповнення «На закриття боргів🙏»» ловило «борг» і їхало в «Борги та
 * кредити»: імʼя чужої банки (збір) читалось як ознака боргу людини. Тому імʼя
 * банки не матчиться ключовими словами (`keywordHaystack`), а саме поповнення
 * чужої банки — це «Перекази людям» (рішення власника 4Б, 2026-10-01; див.
 * фолбек наприкінці `getCategory`). Пари картка ↔ ВЛАСНА банка окремо закриває
 * парний матчер переказів (`transferMatching.ts`).
 */
const JAR_TOP_UP_RE = /^\s*поповнення\s+(?:банки\s+)?[«"“„]/iu;

/**
 * Опис у нижньому регістрі, яким можна матчити ключові слова. Для поповнення
 * банки порожній: імʼя в лапках не є описом покупки. MCC-мапа це не
 * стосується — вона працює окремо.
 */
function keywordHaystack(desc: string): string {
  return JAR_TOP_UP_RE.test(desc) ? "" : desc.toLowerCase();
}

const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;
// Лише літери: цифри після кореня («WOG123») межі слова не ламають.
const LETTER_RUN_RE = /^\p{L}*/u;

/** Ключове слово до цієї довжини (символів) має закінчуватись на межі слова. */
const SHORT_KEYWORD_MAX_LENGTH = 3;

/** Ключове слово до цієї довжини має починатись на межі слова. */
const LEFT_BOUNDARY_MAX_LENGTH = 4;

/**
 * Закінчення, які дозволені після короткого кореня («газ» → «газу», «газом»),
 * але не дають чужих слів («газета», «газон»).
 */
const SHORT_KEYWORD_SUFFIXES: ReadonlySet<string> = new Set([
  "",
  "а",
  "у",
  "и",
  "і",
  "е",
  "є",
  "ї",
  "ю",
  "м",
  "ом",
  "ем",
  "ам",
  "ах",
  "ів",
  "ою",
  "ові",
  "s",
]);

/**
 * Чи містить `haystack` (уже в нижньому регістрі) ключове слово.
 *
 * AI-CONTEXT (2026-11-29): `includes` ловив слово всередині чужого: «Газета»
 * → «газ» (комунальні), «Асоціація» → «соц» (пенсія), «Виноград» → «вино»,
 * «Кафедра» → «кафе». Тому для КОРОТКИХ коренів (до 4 символів) обовʼязкова
 * ЛІВА межа (перед збігом не літера й не цифра). ПРАВА межа (далі лише
 * дозволене відмінкове закінчення, див. `SHORT_KEYWORD_SUFFIXES`) потрібна
 * кореням до 3 символів і явному списку `RIGHT_BOUNDARY_KEYWORDS`. Довші
 * корені межі не мають і ловляться всередині складеного слова («Нафтогаз»,
 * «Київводоканал»), а закінчення приймають («продукт» → «продукти»). Короткі
 * корені, що мусять ловити складені назви, мають у каталозі явні довші слова
 * («нафтогаз», «київгаз»). Цифри після кореня не міняють правої межі
 * («WOG123»). `\b` тут не працює: під прапорцем `u` він бачить кирилицю як
 * не-слово, тож межі міряються Unicode-класами. Ключове слово, що саме
 * починається чи закінчується пробілом/пунктуацією («зп », «h&m»), відповідну
 * межу вже несе в собі.
 */
export function keywordMatches(haystack: string, keyword: string): boolean {
  if (!keyword) return false;
  const length = Array.from(keyword).length;
  const first = keyword.charAt(0);
  const last = keyword.charAt(keyword.length - 1);
  const needLeft =
    LETTER_OR_DIGIT_RE.test(first) &&
    (length <= LEFT_BOUNDARY_MAX_LENGTH || LEFT_BOUNDARY_KEYWORDS.has(keyword));
  const needRight =
    LETTER_OR_DIGIT_RE.test(last) &&
    (length <= SHORT_KEYWORD_MAX_LENGTH ||
      RIGHT_BOUNDARY_KEYWORDS.has(keyword));
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(keyword, from);
    if (at < 0) return false;
    from = at + 1;
    if (
      needLeft &&
      at > 0 &&
      LETTER_OR_DIGIT_RE.test(haystack.charAt(at - 1))
    ) {
      continue;
    }
    if (needRight) {
      const rest = haystack.slice(at + keyword.length);
      const run = LETTER_RUN_RE.exec(rest)?.[0] ?? "";
      if (!SHORT_KEYWORD_SUFFIXES.has(run)) continue;
    }
    return true;
  }
}

export function getCategory(
  desc = "",
  mcc = 0,
  overrideId: string | null = null,
  customCategories: CategoryLikeInput = [],
): CategoryLike {
  if (overrideId) {
    const fromCustom = resolveExpenseOverride(overrideId, customCategories);
    if (fromCustom) return fromCustom;
    const found = MCC_CATEGORIES.find((c: CategoryLike) => c.id === overrideId);
    if (found) return found;
  }
  const haystack = keywordHaystack(desc);
  // Два проходи: MCC банку — сильніший доказ за слово в описі, тож спершу
  // MCC по ВСІХ категоріях, і лише потім слова («Apple Store» з MCC 5732 —
  // «Покупки», а не «Підписки» за словом «apple»; «Магазин одягу» з MCC 5651
  // — «Покупки», а не «Продукти» за словом «магазин»). Порядок категорій
  // `CATEGORY_RESOLUTION_ORDER` лишається тай-брейком усередині кожного проходу.
  //
  // Виняток: вужчі категорії (`SPECIFIC_FIRST_IDS`: тварини, дім, подарунки)
  // несуть докази точніші за широкий MCC супермаркету чи аптеки, тож їхні
  // ключові слова йдуть ПЕРЕД MCC («Зоомагазин» з MCC 5411 — «Тварини»).
  const resolutionOrder = CATEGORY_RESOLUTION_ORDER as readonly CategoryLike[];
  const hasKeyword = (cat: CategoryLike) =>
    (cat.keywords ?? []).some((k: string) => keywordMatches(haystack, k));
  for (const cat of resolutionOrder) {
    if (SPECIFIC_FIRST_IDS.has(cat.id) && hasKeyword(cat)) return cat;
  }
  // Точні брендові слова (підписки) сильніші за широкий MCC магазину ПЗ.
  for (const brand of BRAND_FIRST_KEYWORDS) {
    if (!brand.keywords.some((k) => keywordMatches(haystack, k))) continue;
    const cat = resolutionOrder.find((c) => c.id === brand.id);
    if (cat) return cat;
  }
  for (const cat of resolutionOrder) {
    if ((cat.mccs ?? []).includes(mcc)) return cat;
  }
  for (const cat of resolutionOrder) {
    if (hasKeyword(cat)) return cat;
  }
  // Слабка підказка в самому кінці: код card-to-card переказу без жодного
  // іншого доказу (ні MCC каталогу, ні ключового слова) — це «Перекази
  // людям». Не з `mccs` каталогу: див. AI-DANGER біля `P2P_TRANSFER_MCCS`.
  // Поповнення чужої банки теж сюди, і незалежно від коду: гроші пішли в
  // банку іншої людини (рішення 4Б, 2026-10-01). Імʼя банки ключовими словами
  // не читається (`keywordHaystack`), тож збір «На закриття боргів» не стає
  // «Боргами»; MCC каталогу, якщо він є, перемагає вище.
  if (P2P_TRANSFER_MCCS.includes(mcc) || JAR_TOP_UP_RE.test(desc)) {
    const p2p = MCC_CATEGORIES.find(
      (c: CategoryLike) => c.id === P2P_TRANSFER_ID,
    );
    if (p2p) return p2p;
  }
  return { id: "other", label: "Інше", mccs: [], keywords: [] };
}

/**
 * Id категорії зі збереженого правила мерчанта — або `null`.
 *
 * `null` і тоді, коли правило є, але його категорія вже не існує (власну
 * категорію видалено): тоді правило мовчки не діє, а операція дістає те, що
 * мала б без нього, включно із серверним слагом. Підставити «осиротілий» id
 * означало б зʼїсти слаг, а `getCategory` усе одно не знайшов би за ним
 * категорії.
 */
export function getMerchantRuleCategoryId(
  transaction: MerchantRuleTxLike,
  merchantRules: MerchantRuleIndex | null | undefined,
  kind: MerchantRuleKind,
  customCategories: CategoryLikeInput = [],
): string | null {
  const rule = findMerchantRule(merchantRules, transaction, kind);
  if (!rule) return null;
  const known =
    kind === "income"
      ? isKnownIncomeCategoryId(rule.categoryId, customCategories)
      : resolveExpenseOverride(rule.categoryId, customCategories) !== null;
  return known ? rule.categoryId : null;
}

/**
 * Категорія, на яку вказує правило (id + підпис), або `null`, якщо її вже нема
 * (власну категорію видалили). Для списку правил у Налаштуваннях і для
 * підписів у тостах: резолвер сам показує категорію операції, а тут потрібна
 * категорія САМОГО правила, без операції.
 */
export function resolveMerchantRuleCategory(
  kind: MerchantRuleKind,
  categoryId: string,
  customCategories: CategoryLikeInput = [],
): CategoryLike | null {
  if (kind === "income") {
    return isKnownIncomeCategoryId(categoryId, customCategories)
      ? getIncomeCategory("", categoryId, customCategories)
      : null;
  }
  return resolveExpenseOverride(categoryId, customCategories);
}

function isKnownIncomeCategoryId(
  id: string,
  customCategories: CategoryLikeInput,
): boolean {
  if (MANUAL_INCOME_CATEGORIES.some((c) => c.id === id)) return true;
  if (INCOME_CATEGORIES.some((c: CategoryLike) => c.id === id)) return true;
  return customCategories
    .filter(isCategoryLike)
    .some((c) => c.kind === "income" && c.id === id);
}

/**
 * Категорія ВИТРАТИ. Порядок джерел (сильніше → слабше):
 *
 *   1. `overrideId` — явний вибір людини на цій операції;
 *   2. правило мерчанта (`merchantRules`, 2026-10-01) — лише для банківських
 *      витрат; ручні записи несуть власну явну категорію;
 *   3. `transaction.categoryId` — серверний слаг із MCC;
 *   4. MCC і ключові слова опису.
 */
export function getExpenseCategoryForTransaction(
  transaction: CategorizedTransactionLike,
  overrideId: string | null | undefined = null,
  customCategories: CategoryLikeInput = [],
  merchantRules?: MerchantRuleIndex | null,
): CategoryLike {
  const ruleId = overrideId
    ? null
    : getMerchantRuleCategoryId(
        transaction,
        merchantRules,
        "expense",
        customCategories,
      );
  const explicitId = overrideId || ruleId || transaction.categoryId || null;
  const isManual =
    transaction.manual === true ||
    transaction._manual === true ||
    transaction.source === "manual";
  if (isManual && explicitId) {
    const manualCategory = MANUAL_EXPENSE_CATEGORIES.find(
      (category) => category.id === explicitId,
    );
    if (manualCategory)
      return preservePreCutoverTechCategory(manualCategory, transaction);
    // Ери 1–2: у сховищі лежить український підпис (`"їжа"`, `"🍴 їжа"`),
    // а не слаг. Без цієї гілки такий запис не матчив ані ручну
    // таксономію, ані MCC-каталог, ані ключові слова — і рядок малювався
    // як «Інше» з нейтральним сірим, хоча форма редагування того ж
    // запису показувала правильну категорію (`upgradeCategory` живе
    // лише в ній). Знайдено браузерною перевіркою 2026-08-13.
    //
    // Порядок важливий: спершу `resolveExpenseOverride` (MCC → ручні →
    // ВЛАСНІ), і лише потім легасі-підписи. Інакше власна категорія з
    // id на кшталт «їжа» була б зʼїдена мапою — та сама підміна даних,
    // від якої застерігає `upgradeCategoryAllowingCustom`.
    const fromOverride = resolveExpenseOverride(explicitId, customCategories);
    if (fromOverride) return fromOverride;
    const legacySlug = legacyManualCategoryId(explicitId);
    if (legacySlug) {
      const upgraded = MANUAL_EXPENSE_CATEGORIES.find(
        (category) => category.id === legacySlug,
      );
      if (upgraded) return upgraded;
    }
  }
  return preservePreCutoverTechCategory(
    getCategory(
      transaction.description ?? "",
      transaction.mcc ?? 0,
      explicitId,
      customCategories,
    ),
    transaction,
  );
}

/**
 * Мітка підтвердженого повернення. Не категорія зі списку вибору: маркер
 * `refund:<кат>` у `finyk_tx_cats` позначає надходження, яке не дохід, і без
 * цієї гілки його опис («повернення») матчився б на «Кешбек».
 */
const REFUND_INCOME_CATEGORY: CategoryLike = MANUAL_INCOME_CATEGORIES.find(
  (c) => c.id === "refund",
) ?? {
  id: "refund",
  label: "Повернення",
};

/** Категорія НАДХОДЖЕННЯ; порядок джерел той самий, що у витрати. */
export function getIncomeCategoryForTransaction(
  transaction: CategorizedTransactionLike,
  overrideId: string | null | undefined = null,
  customCategories: CategoryLikeInput = [],
  merchantRules?: MerchantRuleIndex | null,
): CategoryLike {
  if (overrideId?.startsWith(REFUND_CATEGORY_PREFIX)) {
    return REFUND_INCOME_CATEGORY;
  }
  const ruleId = overrideId
    ? null
    : getMerchantRuleCategoryId(
        transaction,
        merchantRules,
        "income",
        customCategories,
      );
  const explicitId = overrideId || ruleId || transaction.categoryId || null;
  const isManual =
    transaction.manual === true ||
    transaction._manual === true ||
    transaction.source === "manual";
  if (isManual && explicitId) {
    const manualCategory = MANUAL_INCOME_CATEGORIES.find(
      (category) => category.id === explicitId,
    );
    if (manualCategory) return manualCategory;
  }
  return getIncomeCategory(
    transaction.description ?? "",
    explicitId,
    customCategories,
  );
}
