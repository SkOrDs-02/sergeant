/**
 * Чиста логіка кухонної техніки (спека nutrition-kitchen-equipment), спільна
 * для сервера (нормалізація запиту й відповіді моделі) і `nutrition-domain`
 * (prefs, UI). Сервер не залежить від `nutrition-domain`, тож логіка живе
 * тут, а домен її реекспортує.
 */
import {
  KITCHEN_EQUIPMENT_CUSTOM_MAX,
  KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
  KITCHEN_EQUIPMENT_IDS,
  type KitchenEquipmentId,
} from "../schemas/api";

/** Підписи приладів у списку вибору. */
export const KITCHEN_EQUIPMENT_LABELS: Readonly<
  Record<KitchenEquipmentId, string>
> = {
  stove: "Плита",
  oven: "Духовка",
  microwave: "Мікрохвильовка",
  multicooker: "Мультиварка",
  airfryer: "Аерогриль",
  blender: "Блендер",
  grill: "Гриль",
  steamer: "Пароварка",
  toaster: "Тостер",
  sandwich_maker: "Сендвічниця або вафельниця",
  bread_maker: "Хлібопічка",
  sous_vide: "Су-від",
  food_processor: "Кухонний комбайн",
};

/** Прилад страви плану (відповідь сервера). Єдине оголошення для сервера й `api-client`. */
export interface PlanMealEquipment {
  id: KitchenEquipmentId | "other";
  /** Назва приладу для `"other"`, інакше `null`. */
  label: string | null;
  /** Рахує сервер за списком із запиту. */
  missing: boolean;
}

/** Прилад рецепта: плюс режим, температура (30..300) і час (1..600). */
export interface RecipeEquipment extends PlanMealEquipment {
  mode: string | null;
  temperatureC: number | null;
  minutes: number | null;
}

const KNOWN_IDS: ReadonlySet<string> = new Set(KITCHEN_EQUIPMENT_IDS);

export function isKitchenEquipmentId(v: unknown): v is KitchenEquipmentId {
  return typeof v === "string" && KNOWN_IDS.has(v);
}

/** Довільний ввід → унікальні відомі id, порядок першого входження. */
export function normalizeKitchenEquipment(
  input: unknown,
): KitchenEquipmentId[] {
  if (!Array.isArray(input)) return [];
  const out: KitchenEquipmentId[] = [];
  for (const v of input) {
    if (isKitchenEquipmentId(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

// eslint-disable-next-line no-control-regex -- свідомо чистимо керівні символи
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
// Лапки всіх видів і бектик: назва йде в промпт у блоці «…», тож вона не
// має вміти його закрити. Подвійні `"`, кутові й «ялинки», `„“”`. Одинарні
// лапки й апострофи (`'’‘ʼ`) обробляє `foldApostrophes`: між двома літерами
// вони стають `ʼ` (U+02BC), в інших позиціях зникають. `ʼ` не закриває «…».
const PROMPT_UNSAFE_CHARS = /[{}[\]<>"`\\«»„“”]/g;
const APOSTROPHE_RUN = /['’‘ʼ]+/g;

function foldApostrophes(text: string): string {
  return text.replace(APOSTROPHE_RUN, (run, offset: number) => {
    const before = text.slice(0, offset);
    const after = text.slice(offset + run.length);
    return /[\p{L}\p{M}]$/u.test(before) && /^\p{L}/u.test(after) ? "ʼ" : "";
  });
}

/**
 * Спільна чистка назви (без обрізання): NFC, непарні сурогати, невидимі й
 * керівні символи, небезпечні для промпту лапки, апострофи, стиснуті пробіли.
 */
function sanitizeName(v: string): string {
  const stripped = v
    .normalize("NFC")
    .replace(LONE_SURROGATES, "")
    .replace(INVISIBLE_CHARS, "")
    .replace(CONTROL_CHARS, " ")
    .replace(PROMPT_UNSAFE_CHARS, "");
  return foldApostrophes(stripped.normalize("NFC"))
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

const TRAILING_PUNCT = /[.,;:!\s]+$/;

/**
 * Ключ порівняння назв приладу: чистка, без кінцевої пунктуації `.,;:!`,
 * нижній регістр. Однаковий ключ означає «той самий прилад».
 */
export function equipmentNameKey(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return sanitizeName(raw).replace(TRAILING_PUNCT, "").toLowerCase();
}
// Невидимі керівні символи (Cf: ZWSP, bidi-керування, BOM тощо) обходили б
// дедуплікацію й ховали текст від людини.
const INVISIBLE_CHARS = /\p{Cf}/gu;
// Непарні сурогати роблять рядок невалідним UTF-16.
const LONE_SURROGATES =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Обрізання за кодовими точками; результат ≤ max одиниць UTF-16 (схема рахує `.length`). */
function clipCodePoints(text: string, max: number): string {
  const points = Array.from(text).slice(0, max);
  while (points.length > 0 && points.join("").length > max) points.pop();
  return points.join("");
}

/**
 * Підпис, склеєний через « або » («Сендвічниця або вафельниця»), дає
 * псевдоніми з частин: кожна частина окремо вказує на той самий прилад.
 */
const LABEL_ALIASES: ReadonlyMap<string, KitchenEquipmentId> = (() => {
  const m = new Map<string, KitchenEquipmentId>();
  for (const id of KITCHEN_EQUIPMENT_IDS) {
    const label = equipmentNameKey(KITCHEN_EQUIPMENT_LABELS[id]);
    m.set(label, id);
    const parts = label.split(" або ");
    if (parts.length > 1) {
      for (const part of parts) if (part && !m.has(part)) m.set(part, id);
    }
  }
  return m;
})();

/**
 * Id зі списку за id, підписом з `KITCHEN_EQUIPMENT_LABELS` або псевдонімом
 * частини підпису. Ввід чистимо як назву (лапки, пробіли, NFC), без кінцевої
 * пунктуації, регістр не важливий; інакше `null`.
 */
export function matchKitchenEquipment(raw: unknown): KitchenEquipmentId | null {
  const t = equipmentNameKey(raw);
  if (!t) return null;
  if (isKitchenEquipmentId(t)) return t;
  return LABEL_ALIASES.get(t) ?? null;
}

/** Стеля сирого входу для канонізації: далі й так нічого не читаємо. */
const RAW_SCAN_MAX = 100;

/**
 * Свій прилад іде в промпт як дані, тож чистимо: керівні й невидимі (Cf)
 * символи, непарні сурогати, `{}[]<>`, усі лапки й бектик, зворотна коса,
 * стиснуті пробіли, ≤40 кодових точок (і ≤40 одиниць UTF-16); порожнє
 * і дублікати за `equipmentNameKey` (регістр і кінцева пунктуація не важливі) відкидаємо, лишаємо перші 5.
 */
export function normalizeCustomEquipment(input: unknown): string[] {
  return cleanCustomNames(input, KITCHEN_EQUIPMENT_CUSTOM_MAX);
}

function cleanCustomNames(input: unknown, limit: number): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of input) {
    if (typeof v !== "string") continue;
    // Обрізання може лишити `ʼ` в кінці: він має сенс лише між літерами.
    const name = clipCodePoints(
      sanitizeName(v),
      KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
    )
      .trim()
      .replace(/ʼ+$/, "")
      .trim();
    if (!name) continue;
    // Порівняння по `equipmentNameKey` (без кінцевої пунктуації, регістр):
    // «Тандир», «Тандир.» і «тандир!» це один прилад; назва без літер і цифр
    // («...», «!») має порожній ключ і відкидається.
    const key = equipmentNameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Список приладів + свої назви → канонічна пара. Назва свого приладу, яка без
 * урахування регістру дорівнює id або підпису зі списку («Духовка», `oven`),
 * не є своїм приладом: вона переходить в `owned`, а з `custom` зникає. Інакше
 * сервер звів би відповідь до id `oven` і дав би `missing: true` для приладу,
 * який людина вказала. Решта своїх назв: чисті, унікальні, не більше 5.
 */
export function canonicalizeEquipment(
  owned: unknown,
  custom: unknown,
): { owned: KitchenEquipmentId[]; custom: string[] } {
  const ids = normalizeKitchenEquipment(owned);
  const rest: string[] = [];
  for (const name of cleanCustomNames(custom, RAW_SCAN_MAX)) {
    const id = matchKitchenEquipment(name);
    if (id) {
      if (!ids.includes(id)) ids.push(id);
    } else {
      rest.push(name);
    }
  }
  return { owned: ids, custom: rest.slice(0, KITCHEN_EQUIPMENT_CUSTOM_MAX) };
}

/**
 * Разовий вибір «сьогодні готую в…» → id зі списку, якщо це id чи підпис
 * приладу зі списку; інакше очищена назва (свій прилад) або `null`.
 */
export function canonicalizePreferred(raw: unknown): string | null {
  const id = matchKitchenEquipment(raw);
  if (id) return id;
  return cleanCustomNames([raw], 1)[0] ?? null;
}

export interface EquipmentRef {
  /** Id зі списку або `"other"` для власного приладу. */
  id: string;
  label?: string | null;
}

/**
 * Чи прилад страви «чужий». `false`, коли обидва списки порожні (техніку не
 * вказано) або приладу немає (`null`); для id зі списку `true`, якщо його
 * немає в `owned`; для `"other"` `true`, коли `label` не збігається з жодним
 * `custom` за `equipmentNameKey`; порожній ключ (назва без літер) не збігається ні з чим.
 */
export function isEquipmentMissing(
  owned: readonly string[],
  custom: readonly string[],
  equipment: EquipmentRef | null | undefined,
): boolean {
  if (!equipment) return false;
  if (owned.length === 0 && custom.length === 0) return false;
  if (equipment.id !== "other") return !owned.includes(equipment.id);
  const label = equipmentNameKey(equipment.label ?? "");
  if (!label) return true;
  return !custom.some((c) => equipmentNameKey(c) === label);
}
