/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Формат дельти `finyk_prefs` (P1, злиття по полях) - ОДИН модуль для сервера
 * (`apps/server/.../sync/finyk/prefsMerge.ts`) і клієнта (`sqliteWriter`,
 * `applyPullFinykPrefs`). Раніше формат був продубльований і розійшовся з
 * доменом (`ignoredDepositTxIds` зникало на сервері).
 *
 * AI-CONTEXT: модуль навмисно ЛЕГКИЙ: без імпорту домену (cashOnHand,
 * merchantRules): він стоїть на шляху pull у критичному бандлі. Працює над
 * сирим JSON `prefs_json`, а не над типами домену. Кожне поле, якого модуль не
 * знає (майбутнє поле `cashOnHand` чи верхнього рівня `prefs_json`), переживає
 * цикл знімок -> дельта -> злиття як є (`extra`, LWW на ключ).
 *
 * Властивості (їх тримає `prefsDelta.test.ts`):
 *  (а) `parsePrefsDelta(computePrefsDelta(a, b))` == `computePrefsDelta(a, b)`;
 *  (б) `applyPrefsDelta` - ЄДИНА функція зміни стану: сервер після LWW-відбору
 *      накладає нею ефективну дельту, клієнт накладає нею ту саму дельту, тож
 *      стани збігаються за побудовою;
 *  (в) кожен ключ `CashOnHandState` переживає цикл.
 *
 * Ідентичність рахунку готівки = його `createdAt`. Дельта розводить «створити
 * рахунок» (`cash.create`, повний початковий стан) і «правка чинного»
 * (`baseCreatedAt` + `amount`/поправки/множини/прапорці): правка застосовується
 * лише коли чинний рахунок має ту саму `createdAt`, інакше відкидається як
 * правка видаленого/заміненого рахунку. Формат має одну версію (`v: 2`); `v: 1`
 * ніколи не випускався, тож не підтримується ні клієнтом, ні сервером.
 */

export const FINYK_PREFS_DELTA_FIELD = "prefs_delta" as const;
/**
 * Маркер рядка, ПЕРЕПИСАНОГО сервером, що вміє злиття: значення -
 * `idempotency_key` опа. Рядок із маркером несе повний злитий знімок станом на
 * цей запис журналу. Без маркера (старий сервер поклав сиру дельту) клієнт
 * бере повний знімок рядком, як раніше.
 */
export const FINYK_PREFS_MERGED_FIELD = "prefs_merged" as const;
/** Службовий ключ `prefs_json` на сервері (мітки LWW). Клієнту не віддається. */
export const FINYK_PREFS_META_KEY = "_sync" as const;

/** Ключі `prefs_json` верхнього рівня, які модуль знає; решта йде в `extra`. */
export const PREFS_KNOWN_KEYS: readonly string[] = [
  "merchantRules",
  "cashOnHand",
  FINYK_PREFS_META_KEY,
];
/** Ключі `cashOnHand`, які модуль знає; решта йде в `cash.extra`. */
export const CASH_KNOWN_KEYS: readonly string[] = [
  "initialAmount",
  "createdAt",
  "adjustments",
  "countAsExpenseTxIds",
  "ignoredDepositTxIds",
  "preferForManual",
  "flowOptions",
];

/** Прапорці `CashOnHandState.flowOptions`: у дельті окремі LWW-скаляри. */
export const CASH_FLOW_OPTION_KEYS = [
  "countDeposits",
  "countPartialReversals",
] as const;
export type CashFlowOptionKey = (typeof CASH_FLOW_OPTION_KEYS)[number];

const ID_SET_MAX = 5000;
const EXTRA_KEYS_MAX = 50;

export type Json = Record<string, unknown>;

export interface IdSetDelta {
  add: string[];
  remove: string[];
}

export interface ExtraDelta {
  set: Json;
  remove: string[];
}

export interface CashAdjustmentDelta {
  id: string;
  amount: number;
  at: number;
}

/** Повний початковий стан рахунку готівки (`cash.create`). */
export interface CashCreateDelta {
  initialAmount: number;
  createdAt: number;
  adjustments?: CashAdjustmentDelta[];
  countAsExpenseTxIds?: string[];
  ignoredDepositTxIds?: string[];
  preferForManual?: boolean;
  flowOptions?: Partial<Record<CashFlowOptionKey, boolean>>;
  extra?: Json;
}

export const PLAN_FIELDS = ["income", "expense", "savings"] as const;
type PlanField = (typeof PLAN_FIELDS)[number];

export interface FinykPrefsDelta {
  /** Єдина версія формату (ідентичність рахунку готівки = `createdAt`). */
  v: 2;
  scalars?: {
    monthlyPlanJson?: string;
    planFields?: PlanField[];
    showBalance?: boolean;
  };
  rules?: { upsert: Json[]; remove: string[] };
  excluded?: IdSetDelta;
  dismissed?: IdSetDelta;
  /** Невідомі ключі верхнього рівня `prefs_json`. */
  extra?: ExtraDelta;
  cash?: {
    /**
     * Ідентичність рахунку (його `createdAt`), до якого зроблені решта полів
     * цієї дельти. Для `clear` це рахунок, що видаляється. Клієнт завжди його
     * ставить; відсутній (рукописна дельта) трактується як «чинний рахунок».
     */
    baseCreatedAt?: number;
    /** Створити рахунок з повним початковим станом (замінює чинний). */
    create?: CashCreateDelta;
    /** Нова сума чинного рахунку (`baseCreatedAt`). */
    amount?: number;
    clear?: true;
    adjustmentsAdd?: CashAdjustmentDelta[];
    countAsExpense?: IdSetDelta;
    ignoredDeposits?: IdSetDelta;
    preferForManual?: boolean;
    /** Опції руху готівки: кожен прапорець - окремий LWW-скаляр. */
    flowOptions?: Partial<Record<CashFlowOptionKey, boolean>>;
    /** Невідомі ключі `cashOnHand`. */
    extra?: ExtraDelta;
  };
}

/** Колонки `finyk_prefs` (клієнтська форма). */
export interface PrefsColumns {
  prefsJson: string;
  monthlyPlanJson: string;
  showBalance: boolean;
  excluded: string[];
  dismissed: string[];
}

/** Мінімум полів знімка, потрібний для дельти (`FinykPrefsSnapshot`). */
export interface PrefsLike {
  readonly monthlyPlanJson: string;
  readonly showBalance: boolean;
  readonly excludedStatTxIdsJson: string;
  readonly dismissedRecurringJson: string;
  readonly prefsJson: string;
}

/** Стан для злиття: `prefs` - розібраний `prefs_json` (на сервері з `_sync`). */
export interface PrefsState {
  prefs: Json;
  monthlyPlanJson: string;
  showBalance: boolean;
  excluded: string[];
  dismissed: string[];
}

// ---------------------------------------------------------------------------
// Дрібні примітиви
// ---------------------------------------------------------------------------

export function isObj(v: unknown): v is Json {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

function parseJson(json: string | null | undefined): unknown {
  try {
    return JSON.parse(json || "null");
  } catch {
    return null;
  }
}

function strList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || item === "" || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= ID_SET_MAX) break;
  }
  return out;
}

/** JSON із відсортованими ключами: порівняння значень без залежності від порядку. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (isObj(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

function idSet(raw: unknown): IdSetDelta | undefined {
  if (!isObj(raw)) return undefined;
  const add = strList(raw["add"]);
  const remove = strList(raw["remove"]);
  return add.length || remove.length ? { add, remove } : undefined;
}

function setDelta(prev: string[], next: string[]): IdSetDelta | undefined {
  const p = new Set(prev);
  const n = new Set(next);
  const add = [...n].filter((x) => !p.has(x));
  const remove = [...p].filter((x) => !n.has(x));
  return add.length || remove.length ? { add, remove } : undefined;
}

function applySet(list: string[], d: IdSetDelta | undefined): string[] {
  if (!d) return list;
  const present = new Set(list);
  const added = strList(d.add).filter((id) => !present.has(id));
  const drop = new Set(strList(d.remove));
  return [...list, ...added].filter((id) => !drop.has(id));
}

export function isRule(v: unknown): v is Json {
  return (
    isObj(v) &&
    typeof v["id"] === "string" &&
    v["id"] !== "" &&
    typeof v["merchantKey"] === "string" &&
    v["merchantKey"] !== "" &&
    typeof v["categoryId"] === "string" &&
    v["categoryId"] !== ""
  );
}

function validJsonObjectString(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try {
    return isObj(JSON.parse(v));
  } catch {
    return false;
  }
}

function parseExtra(
  raw: unknown,
  known: readonly string[],
): ExtraDelta | undefined {
  if (!isObj(raw)) return undefined;
  const set: Json = {};
  const rawSet = raw["set"];
  if (isObj(rawSet)) {
    for (const [k, v] of Object.entries(rawSet)) {
      if (known.includes(k) || v === undefined) continue;
      if (Object.keys(set).length >= EXTRA_KEYS_MAX) break;
      set[k] = v;
    }
  }
  const remove = strList(raw["remove"]).filter((k) => !known.includes(k));
  return Object.keys(set).length || remove.length ? { set, remove } : undefined;
}

function extraDelta(
  prev: Json,
  next: Json,
  known: readonly string[],
): ExtraDelta | undefined {
  const set: Json = {};
  for (const [k, v] of Object.entries(next)) {
    if (known.includes(k) || v === undefined) continue;
    if (!(k in prev) || stableStringify(prev[k]) !== stableStringify(v))
      set[k] = v;
  }
  const remove = Object.keys(prev).filter(
    (k) => !known.includes(k) && !(k in next),
  );
  return Object.keys(set).length || remove.length ? { set, remove } : undefined;
}

function applyExtra(target: Json, d: ExtraDelta | undefined): void {
  if (!d) return;
  for (const [k, v] of Object.entries(d.set)) target[k] = v;
  for (const k of d.remove) delete target[k];
}

// ---------------------------------------------------------------------------
// Готівка
// ---------------------------------------------------------------------------

interface CashState {
  initialAmount: number;
  createdAt: number;
  adjustments: CashAdjustmentDelta[];
  countAsExpenseTxIds: string[];
  ignoredDepositTxIds: string[];
  preferForManual: boolean;
  flowOptions: Record<CashFlowOptionKey, boolean>;
  extra: Json;
}

function readFlowOptions(raw: unknown): Record<CashFlowOptionKey, boolean> {
  const r = isObj(raw) ? raw : {};
  return {
    countDeposits: r["countDeposits"] === true,
    countPartialReversals: r["countPartialReversals"] === true,
  };
}

/** Розбір `cashOnHand` із сирого JSON; невалідний рахунок (немає сум) = `null`. */
export function readCash(raw: unknown): CashState | null {
  if (!isObj(raw) || !isInt(raw["initialAmount"]) || !isInt(raw["createdAt"]))
    return null;
  const adjustments: CashAdjustmentDelta[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw["adjustments"])) {
    for (const a of raw["adjustments"] as unknown[]) {
      if (
        isObj(a) &&
        typeof a["id"] === "string" &&
        isInt(a["amount"]) &&
        isInt(a["at"]) &&
        !seen.has(a["id"])
      ) {
        seen.add(a["id"]);
        adjustments.push({ id: a["id"], amount: a["amount"], at: a["at"] });
      }
    }
  }
  const extra: Json = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!CASH_KNOWN_KEYS.includes(k)) extra[k] = v;
  }
  return {
    initialAmount: raw["initialAmount"],
    createdAt: raw["createdAt"],
    adjustments,
    countAsExpenseTxIds: strList(raw["countAsExpenseTxIds"]),
    ignoredDepositTxIds: strList(raw["ignoredDepositTxIds"]),
    preferForManual: raw["preferForManual"] === true,
    flowOptions: readFlowOptions(raw["flowOptions"]),
    extra,
  };
}

function writeCash(c: CashState): Json {
  const flow: Json = {};
  for (const k of CASH_FLOW_OPTION_KEYS) if (c.flowOptions[k]) flow[k] = true;
  return {
    ...c.extra,
    initialAmount: c.initialAmount,
    createdAt: c.createdAt,
    adjustments: c.adjustments,
    countAsExpenseTxIds: c.countAsExpenseTxIds,
    ...(c.ignoredDepositTxIds.length
      ? { ignoredDepositTxIds: c.ignoredDepositTxIds }
      : {}),
    preferForManual: c.preferForManual,
    ...(Object.keys(flow).length ? { flowOptions: flow } : {}),
  };
}

function sortAdjustments(list: CashAdjustmentDelta[]): CashAdjustmentDelta[] {
  return [...list].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

function freshCash(set: {
  initialAmount: number;
  createdAt: number;
}): CashState {
  return {
    initialAmount: set.initialAmount,
    createdAt: set.createdAt,
    adjustments: [],
    countAsExpenseTxIds: [],
    ignoredDepositTxIds: [],
    preferForManual: false,
    flowOptions: { countDeposits: false, countPartialReversals: false },
    extra: {},
  };
}

/** Рахунок із повного початкового стану `cash.create`. */
function cashFromCreate(c: CashCreateDelta): CashState {
  const base = freshCash(c);
  const adj: CashAdjustmentDelta[] = [];
  const seen = new Set<string>();
  for (const a of c.adjustments ?? []) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    adj.push(a);
  }
  return {
    ...base,
    adjustments: sortAdjustments(adj),
    countAsExpenseTxIds: strList(c.countAsExpenseTxIds),
    ignoredDepositTxIds: strList(c.ignoredDepositTxIds),
    preferForManual: c.preferForManual === true,
    flowOptions: readFlowOptions(c.flowOptions),
    extra: { ...(c.extra ?? {}) },
  };
}

/** Повний стан рахунку як `cash.create` (порожні поля опускаються). */
export function cashStateToCreate(c: {
  initialAmount: number;
  createdAt: number;
  adjustments: CashAdjustmentDelta[];
  countAsExpenseTxIds: string[];
  ignoredDepositTxIds: string[];
  preferForManual: boolean;
  flowOptions: Record<CashFlowOptionKey, boolean>;
  extra: Json;
}): CashCreateDelta {
  const out: CashCreateDelta = {
    initialAmount: c.initialAmount,
    createdAt: c.createdAt,
  };
  if (c.adjustments.length) out.adjustments = c.adjustments;
  if (c.countAsExpenseTxIds.length)
    out.countAsExpenseTxIds = c.countAsExpenseTxIds;
  if (c.ignoredDepositTxIds.length)
    out.ignoredDepositTxIds = c.ignoredDepositTxIds;
  if (c.preferForManual) out.preferForManual = true;
  const flow: Partial<Record<CashFlowOptionKey, boolean>> = {};
  for (const k of CASH_FLOW_OPTION_KEYS) if (c.flowOptions[k]) flow[k] = true;
  if (Object.keys(flow).length) out.flowOptions = flow;
  if (Object.keys(c.extra).length) out.extra = c.extra;
  return out;
}

function cashDelta(
  prev: CashState | null,
  next: CashState | null,
): FinykPrefsDelta["cash"] | undefined {
  if (!prev && !next) return undefined;
  if (prev && !next) return { clear: true, baseCreatedAt: prev.createdAt };
  if (!next) return undefined;
  // Інша `createdAt` = інший рахунок: видалити старий (якщо був) і створити
  // новий з повним станом, а не «правити» чужий журнал.
  if (!prev || prev.createdAt !== next.createdAt) {
    return {
      ...(prev ? { clear: true as const, baseCreatedAt: prev.createdAt } : {}),
      create: cashStateToCreate(next),
    };
  }
  const base = prev;
  const out: NonNullable<FinykPrefsDelta["cash"]> = {
    baseCreatedAt: next.createdAt,
  };
  if (base.initialAmount !== next.initialAmount)
    out.amount = next.initialAmount;
  const have = new Set(base.adjustments.map((a) => a.id));
  const added = next.adjustments.filter((a) => !have.has(a.id));
  if (added.length) out.adjustmentsAdd = added;
  const cnt = setDelta(base.countAsExpenseTxIds, next.countAsExpenseTxIds);
  if (cnt) out.countAsExpense = cnt;
  const ign = setDelta(base.ignoredDepositTxIds, next.ignoredDepositTxIds);
  if (ign) out.ignoredDeposits = ign;
  if (base.preferForManual !== next.preferForManual)
    out.preferForManual = next.preferForManual;
  const flow: NonNullable<FinykPrefsDelta["cash"]>["flowOptions"] = {};
  for (const k of CASH_FLOW_OPTION_KEYS) {
    if (base.flowOptions[k] !== next.flowOptions[k])
      flow[k] = next.flowOptions[k];
  }
  if (Object.keys(flow).length) out.flowOptions = flow;
  const ex = extraDelta(base.extra, next.extra, []);
  if (ex) out.extra = ex;
  return Object.keys(out).length > 1 ? out : undefined;
}

// ---------------------------------------------------------------------------
// Розбір / обчислення дельти
// ---------------------------------------------------------------------------

function parseAdjustments(raw: unknown): CashAdjustmentDelta[] {
  const adj: CashAdjustmentDelta[] = [];
  if (!Array.isArray(raw)) return adj;
  for (const a of raw as unknown[]) {
    if (
      isObj(a) &&
      typeof a["id"] === "string" &&
      a["id"] !== "" &&
      isInt(a["amount"]) &&
      isInt(a["at"])
    ) {
      adj.push({ id: a["id"], amount: a["amount"], at: a["at"] });
    }
  }
  return adj;
}

function parseCashCreate(raw: unknown): CashCreateDelta | undefined {
  if (!isObj(raw) || !isInt(raw["initialAmount"]) || !isInt(raw["createdAt"]))
    return undefined;
  const out: CashCreateDelta = {
    initialAmount: raw["initialAmount"],
    createdAt: raw["createdAt"],
  };
  const adj = parseAdjustments(raw["adjustments"]);
  if (adj.length) out.adjustments = adj;
  const cnt = strList(raw["countAsExpenseTxIds"]);
  if (cnt.length) out.countAsExpenseTxIds = cnt;
  const ign = strList(raw["ignoredDepositTxIds"]);
  if (ign.length) out.ignoredDepositTxIds = ign;
  if (raw["preferForManual"] === true) out.preferForManual = true;
  const fo = raw["flowOptions"];
  if (isObj(fo)) {
    const flow: Partial<Record<CashFlowOptionKey, boolean>> = {};
    for (const k of CASH_FLOW_OPTION_KEYS) if (fo[k] === true) flow[k] = true;
    if (Object.keys(flow).length) out.flowOptions = flow;
  }
  if (isObj(raw["extra"])) {
    const extra: Json = {};
    for (const [k, v] of Object.entries(raw["extra"])) {
      if (CASH_KNOWN_KEYS.includes(k) || v === undefined) continue;
      if (Object.keys(extra).length >= EXTRA_KEYS_MAX) break;
      extra[k] = v;
    }
    if (Object.keys(extra).length) out.extra = extra;
  }
  return out;
}

/**
 * `row.prefs_delta` -> санітизована дельта. `null`, якщо це не дельта v2
 * (немає/інша версія). Зіпсовані елементи відкидаються поштучно.
 */
export function parsePrefsDelta(raw: unknown): FinykPrefsDelta | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isObj(value) || value["v"] !== 2) return null;

  const out: FinykPrefsDelta = { v: 2 };

  const sc = value["scalars"];
  if (isObj(sc)) {
    const scalars: NonNullable<FinykPrefsDelta["scalars"]> = {};
    if (validJsonObjectString(sc["monthlyPlanJson"])) {
      const fields = sc["planFields"];
      if (fields === undefined) {
        scalars.monthlyPlanJson = sc["monthlyPlanJson"];
      } else if (
        Array.isArray(fields) &&
        fields.length &&
        fields.length <= PLAN_FIELDS.length
      ) {
        const known = PLAN_FIELDS.filter((k) => fields.includes(k));
        if (known.length === fields.length) {
          scalars.planFields = known;
          scalars.monthlyPlanJson = sc["monthlyPlanJson"];
        }
      }
    }
    if (typeof sc["showBalance"] === "boolean")
      scalars.showBalance = sc["showBalance"];
    if (Object.keys(scalars).length) out.scalars = scalars;
  }

  const rules = value["rules"];
  if (isObj(rules)) {
    const upsert = Array.isArray(rules["upsert"])
      ? (rules["upsert"] as unknown[]).filter(isRule)
      : [];
    const remove = strList(rules["remove"]);
    if (upsert.length || remove.length) out.rules = { upsert, remove };
  }

  const excluded = idSet(value["excluded"]);
  if (excluded) out.excluded = excluded;
  const dismissed = idSet(value["dismissed"]);
  if (dismissed) out.dismissed = dismissed;
  const extra = parseExtra(value["extra"], PREFS_KNOWN_KEYS);
  if (extra) out.extra = extra;

  const cash = value["cash"];
  if (isObj(cash)) {
    const c: NonNullable<FinykPrefsDelta["cash"]> = {};
    if (cash["clear"] === true) c.clear = true;
    if (isInt(cash["baseCreatedAt"])) c.baseCreatedAt = cash["baseCreatedAt"];
    const create = parseCashCreate(cash["create"]);
    if (create) c.create = create;
    if (isInt(cash["amount"]) && !c.clear) c.amount = cash["amount"];
    const adjAdd = parseAdjustments(cash["adjustmentsAdd"]);
    if (adjAdd.length) c.adjustmentsAdd = adjAdd;
    const cnt = idSet(cash["countAsExpense"]);
    if (cnt) c.countAsExpense = cnt;
    const ign = idSet(cash["ignoredDeposits"]);
    if (ign) c.ignoredDeposits = ign;
    if (typeof cash["preferForManual"] === "boolean")
      c.preferForManual = cash["preferForManual"];
    const fo = cash["flowOptions"];
    if (isObj(fo)) {
      const flow: NonNullable<FinykPrefsDelta["cash"]>["flowOptions"] = {};
      for (const k of CASH_FLOW_OPTION_KEYS)
        if (typeof fo[k] === "boolean") flow[k] = fo[k];
      if (Object.keys(flow).length) c.flowOptions = flow;
    }
    const cex = parseExtra(cash["extra"], CASH_KNOWN_KEYS);
    if (cex) c.extra = cex;
    if (Object.keys(c).length) out.cash = c;
  }

  return out;
}

export function isPrefsDelta(v: unknown): v is FinykPrefsDelta {
  if (v === null || typeof v !== "object") return false;
  const ver = (v as { v?: unknown }).v;
  return ver === 2;
}

function prefsObj(json: string): Json {
  const v = parseJson(json);
  return isObj(v) ? v : {};
}

/** Відсутній ключ у змінених полях означає видалення, порожній рядок лишається значенням. */
export function mergePlanFields(
  base: string,
  patch: string,
  fields: readonly PlanField[],
): string {
  const merged = prefsObj(base);
  const incoming = prefsObj(patch);
  for (const key of fields) {
    if (Object.hasOwn(incoming, key)) merged[key] = incoming[key];
    else delete merged[key];
  }
  return JSON.stringify(merged);
}

function rulesOf(prefs: Json): Json[] {
  return Array.isArray(prefs["merchantRules"])
    ? (prefs["merchantRules"] as unknown[]).filter(isRule)
    : [];
}

function rulesById(prefs: Json): Map<string, Json> {
  const byId = new Map<string, Json>();
  for (const rule of rulesOf(prefs)) {
    const id = rule["id"] as string;
    // Читання налаштувань і накладання дельти беруть перший старий дубль.
    if (!byId.has(id)) byId.set(id, rule);
  }
  return byId;
}

/** Що змінилось між `prev` і `next`; `{ v: 2 }`, якщо нічого. */
export function computePrefsDelta(
  prev: PrefsLike,
  next: PrefsLike,
): FinykPrefsDelta {
  const out: FinykPrefsDelta = { v: 2 };

  const scalars: NonNullable<FinykPrefsDelta["scalars"]> = {};
  if (prev.monthlyPlanJson !== next.monthlyPlanJson) {
    const before = prefsObj(prev.monthlyPlanJson);
    const after = prefsObj(next.monthlyPlanJson);
    const fields = PLAN_FIELDS.filter((k) => before[k] !== after[k]);
    // Невідомі поля імпортованих планів лишаємо у форматі повного знімка.
    const known = new Set<string>(PLAN_FIELDS);
    if (Object.keys({ ...before, ...after }).some((k) => !known.has(k))) {
      scalars.monthlyPlanJson = next.monthlyPlanJson;
    } else if (fields.length) {
      scalars.monthlyPlanJson = next.monthlyPlanJson;
      scalars.planFields = fields;
    }
  }
  if (prev.showBalance !== next.showBalance)
    scalars.showBalance = next.showBalance;
  if (Object.keys(scalars).length) out.scalars = scalars;

  const ex = setDelta(
    strList(parseJson(prev.excludedStatTxIdsJson)),
    strList(parseJson(next.excludedStatTxIdsJson)),
  );
  if (ex) out.excluded = ex;
  const dm = setDelta(
    strList(parseJson(prev.dismissedRecurringJson)),
    strList(parseJson(next.dismissedRecurringJson)),
  );
  if (dm) out.dismissed = dm;

  const p = prefsObj(prev.prefsJson);
  const n = prefsObj(next.prefsJson);
  const prevRules = rulesById(p);
  const nextRules = rulesById(n);
  const upsert = [...nextRules.values()].filter((r) => {
    const old = prevRules.get(r["id"] as string);
    return !old || stableStringify(old) !== stableStringify(r);
  });
  const remove = [...prevRules.keys()].filter((id) => !nextRules.has(id));
  if (upsert.length || remove.length) out.rules = { upsert, remove };

  const topExtra = extraDelta(p, n, PREFS_KNOWN_KEYS);
  if (topExtra) out.extra = topExtra;

  const cash = cashDelta(readCash(p["cashOnHand"]), readCash(n["cashOnHand"]));
  if (cash) out.cash = cash;

  return out;
}

export function emptyPrefsColumns(): PrefsColumns {
  return {
    prefsJson: JSON.stringify({ merchantRules: [] }),
    monthlyPlanJson: "{}",
    showBalance: true,
    excluded: [],
    dismissed: [],
  };
}

export function columnsToLike(c: PrefsColumns): PrefsLike {
  return {
    monthlyPlanJson: c.monthlyPlanJson,
    showBalance: c.showBalance,
    excludedStatTxIdsJson: JSON.stringify(c.excluded),
    dismissedRecurringJson: JSON.stringify(c.dismissed),
    prefsJson: c.prefsJson,
  };
}

/**
 * Повний знімок (старий клієнт, або оп без дельти) як дельта від порожнього
 * стану: «upsert/add усього, що є в знімку, БЕЗ remove». Сервер не знає бази
 * старого клієнта, тож відсутність елемента не є видаленням.
 *
 * Скаляри знімка (`monthlyPlanJson`, `showBalance`) утверджуються ЯВНО, навіть
 * коли збігаються зі значеннями за замовчуванням: інакше дельта від порожнього
 * стану їх не несла б, і старий клієнт не міг би скинути план чи знову
 * показати баланс. Рахунок готівки знімка йде як `cash.create`; сервер у
 * режимі `legacy` не воскрешає за його допомогою видалене й не перетирає
 * чинний рахунок з іншою ідентичністю.
 */
export function legacyFullToDelta(cols: PrefsColumns): FinykPrefsDelta {
  const d = computePrefsDelta(
    columnsToLike(emptyPrefsColumns()),
    columnsToLike(cols),
  );
  d.scalars = {
    monthlyPlanJson: cols.monthlyPlanJson,
    showBalance: cols.showBalance,
  };
  // Жодних remove/clear: відсутнє в знімку не вважається видаленим.
  if (d.rules) d.rules.remove = [];
  if (d.excluded) d.excluded.remove = [];
  if (d.dismissed) d.dismissed.remove = [];
  if (d.extra) d.extra.remove = [];
  return d;
}

// ---------------------------------------------------------------------------
// Накладання дельти
// ---------------------------------------------------------------------------

/**
 * Накласти дельту на стан. Безумовно: LWW-відбір (мітки) робить сервер ДО
 * виклику; клієнт накладає дельту, яку сервер уже вирішив (або власну ще не
 * відправлену). Не мутує вхід.
 *
 * Правки готівки діють лише на рахунок із `baseCreatedAt`; `clear` з
 * `baseCreatedAt` видаляє лише його, а `create` замінює чинний рахунок.
 */
export function applyPrefsDelta(
  state: PrefsState,
  delta: FinykPrefsDelta,
): PrefsState {
  const prefs: Json = { ...state.prefs };
  let monthlyPlanJson = state.monthlyPlanJson;
  let showBalance = state.showBalance;

  if (typeof delta.scalars?.monthlyPlanJson === "string") {
    monthlyPlanJson = delta.scalars.monthlyPlanJson;
    if (delta.scalars.planFields) {
      monthlyPlanJson = mergePlanFields(
        state.monthlyPlanJson,
        monthlyPlanJson,
        delta.scalars.planFields,
      );
    }
  }
  if (typeof delta.scalars?.showBalance === "boolean")
    showBalance = delta.scalars.showBalance;

  if (delta.rules) {
    const rules = rulesOf(prefs);
    const positions = new Map<string, number>();
    rules.forEach((rule, index) => {
      const id = rule["id"] as string;
      // Як і раніше, у старому стані з дублем правимо першу позицію.
      if (!positions.has(id)) positions.set(id, index);
    });
    for (const r of delta.rules.upsert.filter(isRule)) {
      const id = r["id"] as string;
      const index = positions.get(id);
      if (index === undefined) {
        positions.set(id, rules.length);
        rules.push(r);
      } else {
        rules[index] = r;
      }
    }
    const drop = new Set(strList(delta.rules.remove));
    prefs["merchantRules"] = rules.filter((r) => !drop.has(r["id"] as string));
  }

  applyExtra(prefs, delta.extra);

  if (delta.cash) {
    const d = delta.cash;
    let cash = readCash(prefs["cashOnHand"]);
    // Видалення прив'язане до ідентичності (інший чинний рахунок не чіпає).
    if (d.clear) {
      if (d.baseCreatedAt === undefined || cash?.createdAt === d.baseCreatedAt)
        cash = null;
    }
    if (d.create) cash = cashFromCreate(d.create);
    // Правки діють лише на рахунок, до якого зроблені (ідентичність =
    // `createdAt`); час поправки з `createdAt` НЕ порівнюється: годинник
    // пристрою, що відстає, не повинен губити легітимну поправку.
    const editable =
      cash !== null &&
      !d.clear &&
      (d.create !== undefined ||
        d.baseCreatedAt === undefined ||
        cash.createdAt === d.baseCreatedAt);
    if (cash && editable && !d.create) {
      if (typeof d.amount === "number")
        cash = { ...cash, initialAmount: d.amount };
      const have = new Set(cash.adjustments.map((a) => a.id));
      const added: CashAdjustmentDelta[] = [];
      for (const a of d.adjustmentsAdd ?? []) {
        if (have.has(a.id)) continue;
        have.add(a.id);
        added.push(a);
      }
      const extra = { ...cash.extra };
      applyExtra(extra, d.extra);
      cash = {
        ...cash,
        adjustments: added.length
          ? sortAdjustments([...cash.adjustments, ...added])
          : cash.adjustments,
        countAsExpenseTxIds: applySet(
          cash.countAsExpenseTxIds,
          d.countAsExpense,
        ),
        ignoredDepositTxIds: applySet(
          cash.ignoredDepositTxIds,
          d.ignoredDeposits,
        ),
        preferForManual:
          typeof d.preferForManual === "boolean"
            ? d.preferForManual
            : cash.preferForManual,
        flowOptions: { ...cash.flowOptions, ...(d.flowOptions ?? {}) },
        extra,
      };
    }
    if (cash) prefs["cashOnHand"] = writeCash(cash);
    else delete prefs["cashOnHand"];
  }

  return {
    prefs,
    monthlyPlanJson,
    showBalance,
    excluded: applySet(state.excluded, delta.excluded),
    dismissed: applySet(state.dismissed, delta.dismissed),
  };
}

export function applyPrefsDeltaToColumns(
  cols: PrefsColumns,
  delta: FinykPrefsDelta,
): PrefsColumns {
  const next = applyPrefsDelta(
    {
      prefs: prefsObj(cols.prefsJson),
      monthlyPlanJson: cols.monthlyPlanJson,
      showBalance: cols.showBalance,
      excluded: cols.excluded,
      dismissed: cols.dismissed,
    },
    delta,
  );
  return {
    prefsJson: JSON.stringify(next.prefs),
    monthlyPlanJson: next.monthlyPlanJson,
    showBalance: next.showBalance,
    excluded: next.excluded,
    dismissed: next.dismissed,
  };
}

// ---------------------------------------------------------------------------
// Клієнт: стан = серверний злитий знімок + ще не відправлені локальні дельти
// ---------------------------------------------------------------------------

export interface PendingPrefsOp {
  /** `idempotency_key` рядка черги. */
  key: string;
  /** Рядок опа (`row` черги): з `prefs_delta` або повні колонки старого формату. */
  row: Record<string, unknown>;
}

function asList(v: unknown): string[] {
  if (typeof v === "string") return strList(parseJson(v));
  return strList(v);
}

function asJsonText(v: unknown, fallback: string): string {
  if (typeof v === "string") return v;
  if (v !== null && v !== undefined && typeof v === "object")
    return JSON.stringify(v);
  return fallback;
}

/** Колонки з рядка опа/журналу (імена серверні й клієнтські), без `_sync`. */
export function columnsFromRow(row: Record<string, unknown>): PrefsColumns {
  const prefs = prefsObj(asJsonText(row["prefs_json"], "{}"));
  delete prefs[FINYK_PREFS_META_KEY];
  const bal = row["show_balance"];
  return {
    prefsJson: JSON.stringify(prefs),
    monthlyPlanJson: asJsonText(row["monthly_plan_json"], "{}"),
    showBalance: !(bal === 0 || bal === false),
    excluded: asList(
      row["excluded_stat_tx_ids_json"] ?? row["excluded_stat_tx_ids"],
    ),
    dismissed: asList(
      row["dismissed_recurring_json"] ?? row["dismissed_recurring"],
    ),
  };
}

/** Дельта опа: явна `prefs_delta`, а без неї повний знімок як «додати наявне». */
export function deltaOfRow(row: Record<string, unknown>): FinykPrefsDelta {
  return (
    parsePrefsDelta(row[FINYK_PREFS_DELTA_FIELD]) ??
    legacyFullToDelta(columnsFromRow(row))
  );
}

/**
 * Видимий локальний стан = збережений серверний злитий знімок (`base`) плюс
 * власні дельти, що ще в черзі (у порядку черги). Дельти, які сервер уже
 * прийняв, з черги прибирає клієнт (за маркером `prefs_merged` власного
 * рядка), тож тут нічого не відфільтровується.
 *
 * Оп без дельти (повний знімок, поставлений до оновлення клієнта) не
 * накладається: як «додати все наявне» він перекрив би новіший знімок
 * (перестворив би рахунок готівки зі старими полями). Сервер прийме його через
 * `legacyFullToDelta`, а його слід повернеться знімком.
 */
export function resolvePulledPrefs(
  base: PrefsColumns,
  pending: readonly PendingPrefsOp[],
): PrefsColumns {
  let cols = base;
  for (const p of pending) {
    const delta = parsePrefsDelta(p.row[FINYK_PREFS_DELTA_FIELD]);
    if (delta) cols = applyPrefsDeltaToColumns(cols, delta);
  }
  return cols;
}

/** Стан без змін (дельта без жодного поля). */
export function isEmptyPrefsDelta(d: FinykPrefsDelta): boolean {
  return Object.keys(d).length <= 1;
}
