/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Поле-рівневе злиття `finyk_prefs` (знахідка аудиту P1, тиха втрата даних).
 *
 * AI-CONTEXT: `finyk_prefs` один рядок на користувача, а в ньому поруч лежать
 * готівка з журналом поправок, правила магазинів, відхилені/виключені id, план
 * і тумблери. Раніше весь рядок мінявся за LWW, тож пристрій, що змінив одне,
 * затирав чуже інше. Тепер клієнт шле в оп-і ще й `prefs_delta`: лише те, що
 * змінила ця правка (див. `FinykPrefsDelta`), а сервер накладає її на збережений
 * стан. Старий клієнт `prefs_delta` не шле й працює як раніше (повна заміна).
 *
 * Правила злиття:
 *  - множини (правила за id, виключені/відхилені id, `countAsExpenseTxIds`):
 *    операції add/remove по елементу; конфлікт add/remove того самого елемента
 *    вирішує LWW по `client_ts` через мітки в `prefs_json._sync.ts`;
 *  - журнал поправок готівки: додавання за id, видалень немає (append-only);
 *  - скаляри (`monthlyPlanJson`, `showBalance`, `preferForManual`, сам рахунок
 *    готівки): LWW на поле по тих самих мітках;
 *  - повна заміна старим клієнтом піднімає `_sync.floor`: дельти старіші за неї
 *    відсікаються (семантика «рядок цілком» збережена).
 *
 * Чиста функція, без БД: тестується юнітами. Дзеркало на клієнті (без міток,
 * бо клієнт застосовує вже ВИРІШЕНУ дельту з журналу) —
 * `apps/web/src/modules/finyk/lib/sqliteWriter/prefsDelta.ts`; формат обох
 * тримай синхронним.
 */

export const FINYK_PREFS_DELTA_FIELD = "prefs_delta" as const;
/** Службовий ключ у `prefs_json`: мітки LWW. Клієнтські санітайзери його ігнорують. */
export const FINYK_PREFS_META_KEY = "_sync" as const;
/** Стеля міток: найстаріші відкидаються (ціна: дуже давній tombstone зникає). */
export const FINYK_PREFS_META_MAX = 2000;
const ID_SET_MAX = 5000;

type Json = Record<string, unknown>;

export interface IdSetDelta {
  add: string[];
  remove: string[];
}

export interface CashAdjustmentDelta {
  id: string;
  amount: number;
  at: number;
}

export interface FinykPrefsDelta {
  v: 1;
  scalars?: { monthlyPlanJson?: string; showBalance?: boolean };
  rules?: { upsert: Json[]; remove: string[] };
  excluded?: IdSetDelta;
  dismissed?: IdSetDelta;
  cash?: {
    set?: { initialAmount: number; createdAt: number };
    clear?: true;
    adjustmentsAdd?: CashAdjustmentDelta[];
    countAsExpense?: IdSetDelta;
    preferForManual?: boolean;
  };
}

export interface FinykPrefsState {
  /** `prefs_json` разом із `_sync`. */
  prefs: Json;
  monthlyPlanJson: string;
  showBalance: boolean;
  excluded: string[];
  dismissed: string[];
}

interface Meta {
  floor: number;
  ts: Record<string, number>;
}

function isObj(v: unknown): v is Json {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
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

function idSet(raw: unknown): IdSetDelta | undefined {
  if (!isObj(raw)) return undefined;
  const add = strList(raw["add"]);
  const remove = strList(raw["remove"]);
  return add.length || remove.length ? { add, remove } : undefined;
}

function isRule(v: unknown): v is Json {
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

/**
 * `row.prefs_delta` → санітизована дельта. `null`, якщо це не дельта v1
 * (немає/інша версія): виклик тоді працює як зі старим повним знімком.
 * Зіпсовані елементи відкидаються поштучно, оп не відхиляється.
 */
export function parseFinykPrefsDelta(raw: unknown): FinykPrefsDelta | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isObj(value) || value["v"] !== 1) return null;

  const out: FinykPrefsDelta = { v: 1 };

  const sc = value["scalars"];
  if (isObj(sc)) {
    const scalars: NonNullable<FinykPrefsDelta["scalars"]> = {};
    if (validJsonObjectString(sc["monthlyPlanJson"]))
      scalars.monthlyPlanJson = sc["monthlyPlanJson"];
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

  const cash = value["cash"];
  if (isObj(cash)) {
    const c: NonNullable<FinykPrefsDelta["cash"]> = {};
    if (cash["clear"] === true) c.clear = true;
    const set = cash["set"];
    if (
      isObj(set) &&
      isInt(set["initialAmount"]) &&
      isInt(set["createdAt"]) &&
      !c.clear
    ) {
      c.set = {
        initialAmount: set["initialAmount"],
        createdAt: set["createdAt"],
      };
    }
    if (Array.isArray(cash["adjustmentsAdd"])) {
      const adj: CashAdjustmentDelta[] = [];
      for (const a of cash["adjustmentsAdd"] as unknown[]) {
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
      if (adj.length) c.adjustmentsAdd = adj;
    }
    const cnt = idSet(cash["countAsExpense"]);
    if (cnt) c.countAsExpense = cnt;
    if (typeof cash["preferForManual"] === "boolean")
      c.preferForManual = cash["preferForManual"];
    if (Object.keys(c).length) out.cash = c;
  }

  return out;
}

export function readMeta(prefs: Json): Meta {
  const raw = prefs[FINYK_PREFS_META_KEY];
  const meta: Meta = { floor: 0, ts: {} };
  if (!isObj(raw)) return meta;
  if (typeof raw["floor"] === "number" && Number.isFinite(raw["floor"]))
    meta.floor = raw["floor"];
  if (isObj(raw["ts"])) {
    for (const [k, v] of Object.entries(raw["ts"])) {
      if (typeof v === "number" && Number.isFinite(v)) meta.ts[k] = v;
    }
  }
  return meta;
}

function writeMeta(prefs: Json, meta: Meta): void {
  const entries = Object.entries(meta.ts);
  if (entries.length > FINYK_PREFS_META_MAX) {
    entries.sort((a, b) => b[1] - a[1]);
    meta.ts = Object.fromEntries(entries.slice(0, FINYK_PREFS_META_MAX));
  }
  prefs[FINYK_PREFS_META_KEY] = { floor: meta.floor, ts: meta.ts };
}

/** `prefs_json` без службового `_sync` (для журналу й клієнтів). */
export function stripMeta(prefs: Json): Json {
  const { [FINYK_PREFS_META_KEY]: _omit, ...rest } = prefs;
  void _omit;
  return rest;
}

/**
 * Повна заміна `prefs_json` старим клієнтом: переносить мітки зі старого блоба
 * й піднімає `floor` до `tsMs`. Якщо міток не було, блоб лишається як є.
 */
export function carryMetaOnFullReplace(
  existingPrefs: unknown,
  nextPrefs: Json,
  tsMs: number,
): Json {
  if (!isObj(existingPrefs) || !isObj(existingPrefs[FINYK_PREFS_META_KEY]))
    return nextPrefs;
  const meta = readMeta(existingPrefs);
  meta.floor = Math.max(meta.floor, tsMs);
  const out = { ...nextPrefs };
  writeMeta(out, meta);
  return out;
}

interface CashState {
  initialAmount: number;
  createdAt: number;
  adjustments: CashAdjustmentDelta[];
  countAsExpenseTxIds: string[];
  preferForManual: boolean;
}

function readCash(raw: unknown): CashState | null {
  if (!isObj(raw) || !isInt(raw["initialAmount"]) || !isInt(raw["createdAt"]))
    return null;
  const adjustments: CashAdjustmentDelta[] = [];
  if (Array.isArray(raw["adjustments"])) {
    for (const a of raw["adjustments"] as unknown[]) {
      if (
        isObj(a) &&
        typeof a["id"] === "string" &&
        isInt(a["amount"]) &&
        isInt(a["at"])
      )
        adjustments.push({ id: a["id"], amount: a["amount"], at: a["at"] });
    }
  }
  return {
    initialAmount: raw["initialAmount"],
    createdAt: raw["createdAt"],
    adjustments,
    countAsExpenseTxIds: strList(raw["countAsExpenseTxIds"]),
    preferForManual: raw["preferForManual"] === true,
  };
}

function sortAdjustments(list: CashAdjustmentDelta[]): CashAdjustmentDelta[] {
  return [...list].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export interface MergeResult {
  state: FinykPrefsState;
  /** Лише те, що справді прийнято (відсічене за LWW сюди не потрапляє). */
  effective: FinykPrefsDelta;
}

/**
 * Накласти `delta` (оп із `opTsMs`) на `state`. Детерміновано й ідемпотентно:
 * повторне застосування того ж опа дає той самий стан; порядок прибуття опів
 * різних пристроїв на результат не впливає (мітки по елементу).
 */
export function mergeFinykPrefsDelta(
  state: FinykPrefsState,
  delta: FinykPrefsDelta,
  opTsMs: number,
): MergeResult {
  const prefs: Json = { ...state.prefs };
  const meta = readMeta(prefs);
  const effective: FinykPrefsDelta = { v: 1 };

  const accepts = (key: string): boolean =>
    opTsMs >= Math.max(meta.floor, meta.ts[key] ?? -Infinity);
  const stamp = (key: string): void => {
    meta.ts[key] = Math.max(meta.ts[key] ?? -Infinity, opTsMs);
  };

  let monthlyPlanJson = state.monthlyPlanJson;
  let showBalance = state.showBalance;
  if (delta.scalars) {
    const eff: NonNullable<FinykPrefsDelta["scalars"]> = {};
    if (delta.scalars.monthlyPlanJson !== undefined && accepts("s:plan")) {
      monthlyPlanJson = delta.scalars.monthlyPlanJson;
      eff.monthlyPlanJson = monthlyPlanJson;
      stamp("s:plan");
    }
    if (delta.scalars.showBalance !== undefined && accepts("s:bal")) {
      showBalance = delta.scalars.showBalance;
      eff.showBalance = showBalance;
      stamp("s:bal");
    }
    if (Object.keys(eff).length) effective.scalars = eff;
  }

  const applySet = (
    list: string[],
    d: IdSetDelta | undefined,
    prefix: string,
  ): { list: string[]; eff?: IdSetDelta } => {
    if (!d) return { list };
    let cur = [...list];
    const eff: IdSetDelta = { add: [], remove: [] };
    for (const id of d.add) {
      if (!accepts(`${prefix}${id}`)) continue;
      stamp(`${prefix}${id}`);
      eff.add.push(id);
      if (!cur.includes(id)) cur.push(id);
    }
    for (const id of d.remove) {
      if (!accepts(`${prefix}${id}`)) continue;
      stamp(`${prefix}${id}`);
      eff.remove.push(id);
      cur = cur.filter((x) => x !== id);
    }
    return eff.add.length || eff.remove.length
      ? { list: cur, eff }
      : { list: cur };
  };

  const ex = applySet(state.excluded, delta.excluded, "e:");
  if (ex.eff) effective.excluded = ex.eff;
  const dm = applySet(state.dismissed, delta.dismissed, "d:");
  if (dm.eff) effective.dismissed = dm.eff;

  if (delta.rules) {
    let rules: Json[] = Array.isArray(prefs["merchantRules"])
      ? (prefs["merchantRules"] as unknown[]).filter(isRule)
      : [];
    const eff = { upsert: [] as Json[], remove: [] as string[] };
    for (const r of delta.rules.upsert) {
      const id = r["id"] as string;
      if (!accepts(`r:${id}`)) continue;
      stamp(`r:${id}`);
      eff.upsert.push(r);
      const idx = rules.findIndex((x) => x["id"] === id);
      if (idx >= 0) rules[idx] = r;
      else rules.push(r);
    }
    for (const id of delta.rules.remove) {
      if (!accepts(`r:${id}`)) continue;
      stamp(`r:${id}`);
      eff.remove.push(id);
      rules = rules.filter((x) => x["id"] !== id);
    }
    prefs["merchantRules"] = rules;
    if (eff.upsert.length || eff.remove.length) effective.rules = eff;
  }

  if (delta.cash) {
    const d = delta.cash;
    const eff: NonNullable<FinykPrefsDelta["cash"]> = {};
    let cash = readCash(prefs["cashOnHand"]);
    if (d.clear && accepts("cash")) {
      stamp("cash");
      cash = null;
      eff.clear = true;
    } else if (d.set && accepts("cash")) {
      stamp("cash");
      cash = cash
        ? {
            ...cash,
            initialAmount: d.set.initialAmount,
            createdAt: d.set.createdAt,
          }
        : {
            initialAmount: d.set.initialAmount,
            createdAt: d.set.createdAt,
            adjustments: [],
            countAsExpenseTxIds: [],
            preferForManual: false,
          };
      eff.set = d.set;
    }
    // Поправки й решта живуть лише в існуючому рахунку: після видалення
    // рахунку іншим пристроєм запізніла поправка не воскрешає його.
    if (cash) {
      if (d.adjustmentsAdd?.length) {
        const have = new Set(cash.adjustments.map((a) => a.id));
        const added: CashAdjustmentDelta[] = [];
        for (const a of d.adjustmentsAdd) {
          if (have.has(a.id)) continue;
          have.add(a.id);
          added.push(a);
        }
        if (added.length) {
          cash.adjustments = sortAdjustments([...cash.adjustments, ...added]);
          eff.adjustmentsAdd = added;
        }
      }
      const cnt = applySet(cash.countAsExpenseTxIds, d.countAsExpense, "c:");
      cash.countAsExpenseTxIds = cnt.list;
      if (cnt.eff) eff.countAsExpense = cnt.eff;
      if (d.preferForManual !== undefined && accepts("s:prefer")) {
        stamp("s:prefer");
        cash.preferForManual = d.preferForManual;
        eff.preferForManual = d.preferForManual;
      }
    }
    if (cash) prefs["cashOnHand"] = cash;
    else delete prefs["cashOnHand"];
    if (Object.keys(eff).length) effective.cash = eff;
  }

  writeMeta(prefs, meta);
  return {
    state: {
      prefs,
      monthlyPlanJson,
      showBalance,
      excluded: ex.list,
      dismissed: dm.list,
    },
    effective,
  };
}
