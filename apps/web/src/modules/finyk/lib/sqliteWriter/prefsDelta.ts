/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Дельта `finyk_prefs` для sync-опа (знахідка аудиту P1): клієнт шле не лише
 * повний знімок, а й `prefs_delta` з тим, що змінила САМЕ ця правка. Сервер
 * (`apps/server/.../finyk/prefsMerge.ts`) накладає її на збережений стан по
 * полях і елементах; пристрій, який змінив одне, більше не затирає чуже.
 *
 * AI-CONTEXT: повні колонки в оп-і лишаються (старий сервер/клієнти ігнорують
 * невідомий ключ і працюють як раніше), тож новий фронт безпечний зі старим
 * бекендом у вікні деплою. Формат дублює серверний: змінюєш одне, правиш обидва.
 * Клієнтський `applyPrefsDeltaToColumns` застосовує ВЖЕ вирішену сервером
 * дельту з журналу pull-ом, без міток.
 */
import {
  sanitizeCashOnHand,
  type CashAdjustment,
  type CashOnHandState,
} from "@sergeant/finyk-domain/domain/cashOnHand";
import {
  sanitizeMerchantRules,
  type MerchantRule,
} from "@sergeant/finyk-domain/lib/merchantRules";

export const FINYK_PREFS_DELTA_FIELD = "prefs_delta" as const;

export interface IdSetDelta {
  add: string[];
  remove: string[];
}

export interface FinykPrefsDelta {
  v: 1;
  scalars?: { monthlyPlanJson?: string; showBalance?: boolean };
  rules?: { upsert: MerchantRule[]; remove: string[] };
  excluded?: IdSetDelta;
  dismissed?: IdSetDelta;
  cash?: {
    set?: { initialAmount: number; createdAt: number };
    clear?: true;
    adjustmentsAdd?: CashAdjustment[];
    countAsExpense?: IdSetDelta;
    preferForManual?: boolean;
  };
}

/** Мінімум полів снапшота, потрібний для дельти (див. `FinykPrefsSnapshot`). */
export interface PrefsLike {
  readonly monthlyPlanJson: string;
  readonly showBalance: boolean;
  readonly excludedStatTxIdsJson: string;
  readonly dismissedRecurringJson: string;
  readonly prefsJson: string;
}

function parse(json: string | null | undefined): unknown {
  try {
    return JSON.parse(json || "null");
  } catch {
    return null;
  }
}

function obj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function strings(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string" && x !== "")
    : [];
}

function setDelta(prev: string[], next: string[]): IdSetDelta | undefined {
  const p = new Set(prev);
  const n = new Set(next);
  const add = [...n].filter((x) => !p.has(x));
  const remove = [...p].filter((x) => !n.has(x));
  return add.length || remove.length ? { add, remove } : undefined;
}

function sameRule(a: MerchantRule, b: MerchantRule): boolean {
  return (
    a.kind === b.kind &&
    a.merchantKey === b.merchantKey &&
    a.categoryId === b.categoryId &&
    a.label === b.label &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt
  );
}

function cashDelta(
  prev: CashOnHandState | null,
  next: CashOnHandState | null,
): FinykPrefsDelta["cash"] | undefined {
  if (!prev && !next) return undefined;
  if (prev && !next) return { clear: true };
  if (!next) return undefined;
  const out: NonNullable<FinykPrefsDelta["cash"]> = {};
  if (
    !prev ||
    prev.initialAmount !== next.initialAmount ||
    prev.createdAt !== next.createdAt
  ) {
    out.set = { initialAmount: next.initialAmount, createdAt: next.createdAt };
  }
  const have = new Set((prev?.adjustments ?? []).map((a) => a.id));
  const added = next.adjustments.filter((a) => !have.has(a.id));
  if (added.length) out.adjustmentsAdd = added;
  const cnt = setDelta(
    prev?.countAsExpenseTxIds ?? [],
    next.countAsExpenseTxIds,
  );
  if (cnt) out.countAsExpense = cnt;
  if ((prev?.preferForManual ?? false) !== next.preferForManual) {
    out.preferForManual = next.preferForManual;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Що змінилось між `prev` і `next`; порожній обʼєкт `{ v: 1 }`, якщо нічого. */
export function computePrefsDelta(
  prev: PrefsLike,
  next: PrefsLike,
): FinykPrefsDelta {
  const out: FinykPrefsDelta = { v: 1 };

  const scalars: NonNullable<FinykPrefsDelta["scalars"]> = {};
  if (prev.monthlyPlanJson !== next.monthlyPlanJson)
    scalars.monthlyPlanJson = next.monthlyPlanJson;
  if (prev.showBalance !== next.showBalance)
    scalars.showBalance = next.showBalance;
  if (Object.keys(scalars).length) out.scalars = scalars;

  const ex = setDelta(
    strings(parse(prev.excludedStatTxIdsJson)),
    strings(parse(next.excludedStatTxIdsJson)),
  );
  if (ex) out.excluded = ex;
  const dm = setDelta(
    strings(parse(prev.dismissedRecurringJson)),
    strings(parse(next.dismissedRecurringJson)),
  );
  if (dm) out.dismissed = dm;

  const p = obj(parse(prev.prefsJson));
  const n = obj(parse(next.prefsJson));
  const prevRules = sanitizeMerchantRules(p["merchantRules"]);
  const nextRules = sanitizeMerchantRules(n["merchantRules"]);
  const prevById = new Map(prevRules.map((r) => [r.id, r]));
  const nextIds = new Set(nextRules.map((r) => r.id));
  const upsert = nextRules.filter((r) => {
    const old = prevById.get(r.id);
    return !old || !sameRule(old, r);
  });
  const remove = prevRules.map((r) => r.id).filter((id) => !nextIds.has(id));
  if (upsert.length || remove.length) out.rules = { upsert, remove };

  const cash = cashDelta(
    sanitizeCashOnHand(p["cashOnHand"]),
    sanitizeCashOnHand(n["cashOnHand"]),
  );
  if (cash) out.cash = cash;

  return out;
}

// -----------------------------------------------------------------------
// Pull: застосування ВИРІШЕНОЇ дельти до локальних колонок
// -----------------------------------------------------------------------

export interface PrefsColumns {
  prefsJson: string;
  monthlyPlanJson: string;
  showBalance: boolean;
  excluded: string[];
  dismissed: string[];
}

export function isPrefsDelta(v: unknown): v is FinykPrefsDelta {
  return v !== null && typeof v === "object" && (v as { v?: unknown }).v === 1;
}

function applySet(list: string[], d: IdSetDelta | undefined): string[] {
  if (!d) return list;
  const out = [...list];
  for (const id of strings(d.add)) if (!out.includes(id)) out.push(id);
  const drop = new Set(strings(d.remove));
  return out.filter((x) => !drop.has(x));
}

/**
 * Накласти дельту з журналу на локальний стан. Порядок і LWW уже вирішив
 * сервер (дельта в журналі ефективна), тож тут просте add/remove/set.
 */
export function applyPrefsDeltaToColumns(
  cols: PrefsColumns,
  delta: FinykPrefsDelta,
): PrefsColumns {
  const prefs = obj(parse(cols.prefsJson));
  let monthlyPlanJson = cols.monthlyPlanJson;
  let showBalance = cols.showBalance;

  if (typeof delta.scalars?.monthlyPlanJson === "string")
    monthlyPlanJson = delta.scalars.monthlyPlanJson;
  if (typeof delta.scalars?.showBalance === "boolean")
    showBalance = delta.scalars.showBalance;

  if (delta.rules) {
    let rules = sanitizeMerchantRules(prefs["merchantRules"]);
    for (const r of sanitizeMerchantRules(delta.rules.upsert)) {
      const i = rules.findIndex((x) => x.id === r.id);
      if (i >= 0) rules[i] = r;
      else rules.push(r);
    }
    const drop = new Set(strings(delta.rules.remove));
    rules = rules.filter((r) => !drop.has(r.id));
    prefs["merchantRules"] = rules;
  }

  if (delta.cash) {
    const d = delta.cash;
    let cash = sanitizeCashOnHand(prefs["cashOnHand"]);
    if (d.clear) cash = null;
    else if (d.set) {
      cash = cash
        ? { ...cash, ...d.set }
        : {
            ...d.set,
            adjustments: [],
            countAsExpenseTxIds: [],
            preferForManual: false,
          };
    }
    if (cash) {
      const have = new Set(cash.adjustments.map((a) => a.id));
      const added = (d.adjustmentsAdd ?? []).filter((a) => !have.has(a.id));
      if (added.length) {
        cash = {
          ...cash,
          adjustments: [...cash.adjustments, ...added].sort(
            (a, b) => a.at - b.at || (a.id < b.id ? -1 : 1),
          ),
        };
      }
      cash = {
        ...cash,
        countAsExpenseTxIds: applySet(
          cash.countAsExpenseTxIds,
          d.countAsExpense,
        ),
        preferForManual:
          typeof d.preferForManual === "boolean"
            ? d.preferForManual
            : cash.preferForManual,
      };
      prefs["cashOnHand"] = cash;
    } else {
      delete prefs["cashOnHand"];
    }
  }

  return {
    prefsJson: JSON.stringify(prefs),
    monthlyPlanJson,
    showBalance,
    excluded: applySet(cols.excluded, delta.excluded),
    dismissed: applySet(cols.dismissed, delta.dismissed),
  };
}
