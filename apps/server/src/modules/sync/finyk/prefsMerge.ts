/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Поле-рівневе злиття `finyk_prefs` (знахідка аудиту P1, тиха втрата даних).
 *
 * AI-CONTEXT: `finyk_prefs` один рядок на користувача, а в ньому поруч лежать
 * готівка з журналом поправок, правила магазинів, відхилені/виключені id, план
 * і тумблери. Клієнт шле в оп-і `prefs_delta` (формат у
 * `@sergeant/finyk-domain/domain/prefsDelta`, спільний із клієнтом), сервер
 * відбирає з неї те, що виграє LWW за мітками, і накладає ЦЕЮ Ж спільною
 * `applyPrefsDelta`: стан сервера й стан клієнта після накладання тієї самої
 * ефективної дельти збігаються за побудовою.
 *
 * Правила LWW (мітки в `prefs_json._sync`, рахує ТІЛЬКИ сервер: клієнтський
 * `_sync` ніколи не приймається):
 *  - множини (правила за id, виключені/відхилені id, `countAsExpenseTxIds`,
 *    `ignoredDepositTxIds`): add/remove по елементу, конфлікт вирішує мітка;
 *  - скаляри (окремі суми плану, `showBalance`, `preferForManual`, невідомі
 *    ключі, сам рахунок готівки): LWW на поле;
 *  - рахунок готівки: ІДЕНТИЧНІСТЬ = `createdAt`. Правки (сума, поправки,
 *    множини, прапорці) несуть `baseCreatedAt` і діють лише на чинний рахунок з
 *    тією самою ідентичністю (запізніла правка видаленого/заміненого рахунку
 *    відкидається, видалення перемагає). Мітки правок скоуплені ідентичністю
 *    (`c:<createdAt>:<id>`), тож перестворений рахунок не успадковує чужих міток.
 *    `clear` видаляє лише рахунок із `baseCreatedAt` і лишає tombstone
 *    `cd:<createdAt>`; конкурентне «створити» двох пристроїв вирішує LWW за
 *    міткою `ca:<createdAt>` (+ тег пристрою), програвший рахунок tombstone-иться
 *    разом зі своїми поправками. Журнал поправок: додавання за id, без часових
 *    відсікань (годинник пристрою не губить поправку);
 *  - рівні мітки (`client_ts`) вирішує тег пристрою: результат не залежить від
 *    порядку прибуття;
 *  - обрізка міток до `FINYK_PREFS_META_MAX` піднімає `floor` до найбільшої
 *    відкинутої мітки, тож відкинутий tombstone не воскресає запізнілим опом.
 *
 * Повний знімок старого клієнта над рядком, де вже є мітки, трактується як
 * «додати наявне + LWW скалярів, без remove» (`legacyFullToDelta`).
 *
 * Чиста функція, без БД: тестується юнітами.
 */
import {
  applyPrefsDelta,
  CASH_FLOW_OPTION_KEYS,
  FINYK_PREFS_META_KEY,
  PLAN_FIELDS,
  mergePlanFields,
  isObj,
  readCash,
  type CashCreateDelta,
  type CashFlowOptionKey,
  type FinykPrefsDelta,
  type IdSetDelta,
  type Json,
  type PrefsState,
} from "@sergeant/finyk-domain/domain/prefsDelta";

export {
  FINYK_PREFS_DELTA_FIELD,
  FINYK_PREFS_MERGED_FIELD,
  FINYK_PREFS_META_KEY,
  legacyFullToDelta,
  parsePrefsDelta as parseFinykPrefsDelta,
  type FinykPrefsDelta,
} from "@sergeant/finyk-domain/domain/prefsDelta";

/** Режими злиття. */
export interface MergeOptions {
  /**
   * Повний знімок старого клієнта (`legacyFullToDelta`): елементи, що мають
   * tombstone (мітка є, у стані немає), НЕ воскресають, рахунок готівки зі
   * знімка не воскрешає видалений і не замінює чинний з іншою ідентичністю.
   * Причина: мітка знімка (час останньої правки старої вкладки) новіша за
   * видалення, хоча вміст знімка старіший за нього.
   */
  legacy?: boolean;
}

/** Стеля міток: найстаріші відкидаються, `floor` піднімається. */
export const FINYK_PREFS_META_MAX = 2000;

export type FinykPrefsState = PrefsState;

interface Meta {
  floor: number;
  scalarFloor?: number;
  ts: Record<string, number>;
  /** Тег пристрою, що поставив мітку (тайбрейк рівних `ts`). */
  dv: Record<string, string>;
}

/** Короткий детермінований тег id пристрою (рядок, порівнюється лексично). */
export function deviceTag(originDeviceId: string | null | undefined): string {
  if (!originDeviceId) return "";
  let h = 5381;
  for (let i = 0; i < originDeviceId.length; i++) {
    h = ((h * 33) ^ originDeviceId.charCodeAt(i)) >>> 0;
  }
  return h.toString(36).padStart(7, "0");
}

export function readMeta(prefs: Json): Meta {
  const raw = prefs[FINYK_PREFS_META_KEY];
  const meta: Meta = { floor: 0, ts: {}, dv: {} };
  if (!isObj(raw)) return meta;
  if (typeof raw["floor"] === "number" && Number.isFinite(raw["floor"]))
    meta.floor = raw["floor"];
  const scalarFloor = raw["scalarFloor"];
  if (
    typeof scalarFloor === "number" &&
    Number.isFinite(scalarFloor) &&
    scalarFloor >= 0 &&
    scalarFloor <= meta.floor
  )
    meta.scalarFloor = scalarFloor;
  if (isObj(raw["ts"])) {
    for (const [k, v] of Object.entries(raw["ts"])) {
      if (typeof v === "number" && Number.isFinite(v)) meta.ts[k] = v;
    }
  }
  if (isObj(raw["dv"])) {
    for (const [k, v] of Object.entries(raw["dv"])) {
      if (typeof v === "string") meta.dv[k] = v;
    }
  }
  return meta;
}

const scalarKeys = new Set([
  "s:plan",
  "s:bal",
  ...PLAN_FIELDS.map((k) => "s:plan:" + k),
]);
const isScalar = (key: string) => scalarKeys.has(key);

function writeMeta(prefs: Json, meta: Meta): void {
  const entries = Object.entries(meta.ts);
  if (entries.length > FINYK_PREFS_META_MAX) {
    // Скалярні мітки завжди лишаються в межах ліміту. Для старого
    // запису зберігаємо попередню межу, бо його мітки вже могли зникнути.
    meta.scalarFloor ??= meta.floor;
    entries.sort(
      (a, b) => Number(isScalar(b[0])) - Number(isScalar(a[0])) || b[1] - a[1],
    );
    const dropped = entries.slice(FINYK_PREFS_META_MAX);
    for (const [, t] of dropped) meta.floor = Math.max(meta.floor, t);
    const kept = entries.slice(0, FINYK_PREFS_META_MAX);
    meta.ts = Object.fromEntries(kept);
    meta.dv = Object.fromEntries(
      kept.flatMap(([k]) =>
        meta.dv[k] !== undefined ? [[k, meta.dv[k]]] : [],
      ),
    );
  }
  prefs[FINYK_PREFS_META_KEY] = meta;
}

/** `prefs_json` без службового `_sync` (для журналу й клієнтів). */
export function stripMeta(prefs: Json): Json {
  const { [FINYK_PREFS_META_KEY]: _omit, ...rest } = prefs;
  void _omit;
  return rest;
}

/** Рядок, де вже є мітки: над ним старий повний знімок зливається, а не замінює. */
export function hasMeta(prefs: unknown): boolean {
  return isObj(prefs) && isObj(prefs[FINYK_PREFS_META_KEY]);
}

/**
 * Рядок `finyk_prefs` без службових міток у `prefs_json` (знімок, експорт:
 * мітки LWW - внутрішній стан сервера, клієнт їх не бачить і не повертає).
 */
export function stripPrefsRowMeta<T extends Record<string, unknown>>(
  row: T,
): T {
  const raw = row["prefs_json"];
  if (isObj(raw)) return { ...row, prefs_json: stripMeta(raw) };
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isObj(parsed))
        return { ...row, prefs_json: JSON.stringify(stripMeta(parsed)) };
    } catch {
      /* не JSON: лишається як є */
    }
  }
  return row;
}

export interface MergeResult {
  state: FinykPrefsState;
  /** Лише те, що справді прийнято (відсічене за LWW сюди не потрапляє). */
  effective: FinykPrefsDelta;
  /**
   * Скільки правок елементів мовчки відкинуто, бо мітка опа не новіша за `floor`
   * (обрізка міток підняла його: старішу правку вирішити вже нічим).
   */
  droppedByFloor: number;
}

/**
 * Накласти `delta` (оп із `opTsMs` від пристрою з тегом `tag`) на `state`.
 * Детерміновано й ідемпотентно: повтор того самого опа дає той самий стан;
 * порядок прибуття опів різних пристроїв на вибір переможця поля не впливає.
 */
export function mergeFinykPrefsDelta(
  state: FinykPrefsState,
  delta: FinykPrefsDelta,
  opTsMs: number,
  tag = "",
  options: MergeOptions = {},
): MergeResult {
  const legacy = options.legacy === true;
  const prefs: Json = { ...state.prefs };
  const meta = readMeta(prefs);
  const eff: FinykPrefsDelta = { v: 2 };

  let droppedByFloor = 0;
  const accepts = (key: string): boolean => {
    const floor = isScalar(key) ? (meta.scalarFloor ?? meta.floor) : meta.floor;
    if (!(opTsMs > floor)) {
      droppedByFloor += 1;
      return false;
    }
    const t = meta.ts[key];
    if (t === undefined) return true;
    if (opTsMs !== t) return opTsMs > t;
    return tag >= (meta.dv[key] ?? "");
  };
  const stamp = (key: string): void => {
    meta.ts[key] = opTsMs;
    meta.dv[key] = tag;
  };

  const pickSet = (
    d: IdSetDelta | undefined,
    prefix: string,
    present?: readonly string[],
  ): IdSetDelta | undefined => {
    if (!d) return undefined;
    const out: IdSetDelta = { add: [], remove: [] };
    for (const id of d.add) {
      // Legacy: tombstone (мітка є, елемента немає) не воскрешає.
      if (
        legacy &&
        present &&
        meta.ts[`${prefix}${id}`] !== undefined &&
        !present.includes(id)
      )
        continue;
      if (!accepts(`${prefix}${id}`)) continue;
      stamp(`${prefix}${id}`);
      out.add.push(id);
    }
    for (const id of d.remove) {
      if (!accepts(`${prefix}${id}`)) continue;
      stamp(`${prefix}${id}`);
      out.remove.push(id);
    }
    return out.add.length || out.remove.length ? out : undefined;
  };

  const pickExtra = (
    d: { set: Json; remove: string[] } | undefined,
    prefix: string,
  ): { set: Json; remove: string[] } | undefined => {
    if (!d) return undefined;
    const out = { set: {} as Json, remove: [] as string[] };
    for (const [k, v] of Object.entries(d.set)) {
      if (!accepts(`${prefix}${k}`)) continue;
      stamp(`${prefix}${k}`);
      out.set[k] = v;
    }
    for (const k of d.remove) {
      if (!accepts(`${prefix}${k}`)) continue;
      stamp(`${prefix}${k}`);
      out.remove.push(k);
    }
    return Object.keys(out.set).length || out.remove.length ? out : undefined;
  };

  if (delta.scalars) {
    const s: NonNullable<FinykPrefsDelta["scalars"]> = {};
    const { monthlyPlanJson, planFields } = delta.scalars;
    if (monthlyPlanJson !== undefined && accepts("s:plan")) {
      if (planFields) {
        const accepted = planFields.filter((k) => accepts("s:plan:" + k));
        if (accepted.length) {
          for (const k of accepted) stamp("s:plan:" + k);
          s.monthlyPlanJson = monthlyPlanJson;
          s.planFields = accepted;
        }
      } else {
        // Старий клієнт пише весь план. Зберігаємо новіші окремі правки.
        const newer = PLAN_FIELDS.filter((k) => !accepts("s:plan:" + k));
        stamp("s:plan");
        s.monthlyPlanJson = newer.length
          ? mergePlanFields(monthlyPlanJson, state.monthlyPlanJson, newer)
          : monthlyPlanJson;
      }
    }
    if (delta.scalars.showBalance !== undefined && accepts("s:bal")) {
      stamp("s:bal");
      s.showBalance = delta.scalars.showBalance;
    }
    if (Object.keys(s).length) eff.scalars = s;
  }
  const ex = pickSet(delta.excluded, "e:", state.excluded);
  if (ex) eff.excluded = ex;
  const dm = pickSet(delta.dismissed, "d:", state.dismissed);
  if (dm) eff.dismissed = dm;
  const topExtra = pickExtra(delta.extra, "x:");
  if (topExtra) eff.extra = topExtra;

  if (delta.rules) {
    const presentRules = Array.isArray(prefs["merchantRules"])
      ? (prefs["merchantRules"] as unknown[]).flatMap((r) =>
          isObj(r) && typeof r["id"] === "string" ? [r["id"]] : [],
        )
      : [];
    const r = { upsert: [] as Json[], remove: [] as string[] };
    for (const rule of delta.rules.upsert) {
      const id = rule["id"] as string;
      if (
        legacy &&
        meta.ts[`r:${id}`] !== undefined &&
        !presentRules.includes(id)
      )
        continue;
      if (!accepts(`r:${id}`)) continue;
      stamp(`r:${id}`);
      r.upsert.push(rule);
    }
    for (const id of delta.rules.remove) {
      if (!accepts(`r:${id}`)) continue;
      stamp(`r:${id}`);
      r.remove.push(id);
    }
    if (r.upsert.length || r.remove.length) eff.rules = r;
  }

  if (delta.cash) {
    const cashEff = mergeCash(delta.cash);
    if (cashEff) eff.cash = cashEff;
  }

  // Єдина дельта, що справді прийнята: накладаємо її на ВИХІДНИЙ стан тією
  // самою функцією, що й клієнт (див. контракт-тести).
  const merged = applyPrefsDelta({ ...state, prefs }, eff);
  writeMeta(merged.prefs, meta);
  return { state: merged, effective: eff, droppedByFloor };

  // -------------------------------------------------------------------------
  // Готівка: ідентичність = createdAt
  // -------------------------------------------------------------------------
  function mergeCash(d: NonNullable<FinykPrefsDelta["cash"]>) {
    type CashEff = NonNullable<FinykPrefsDelta["cash"]>;
    const c: CashEff = {};
    let cur = readCash(prefs["cashOnHand"]);
    const tomb = (id: number): boolean => meta.ts[`cd:${id}`] !== undefined;
    const ctsOf = (id: number): { ts: number; dv: string } => ({
      ts: meta.ts[`ca:${id}`] ?? id,
      dv: meta.dv[`ca:${id}`] ?? "",
    });
    const bury = (id: number, deletedAt = opTsMs): void => {
      const prev = meta.ts[`cd:${id}`];
      if (prev === undefined || deletedAt > prev)
        meta.ts[`cd:${id}`] = deletedAt;
      const last = meta.ts["cdel"];
      if (last === undefined || deletedAt > last) meta.ts["cdel"] = deletedAt;
    };

    // 1. Видалення: лише рахунок із цією ідентичністю; час не порівнюється
    // (видалення перемагає запізнілі правки). Без `baseCreatedAt` (рукописна
    // дельта) це чинний рахунок.
    if (d.clear) {
      const target = d.baseCreatedAt ?? cur?.createdAt;
      if (target !== undefined) {
        if (cur && cur.createdAt === target) {
          c.clear = true;
          c.baseCreatedAt = target;
          cur = null;
        }
        bury(target);
      }
    }

    // 2. Створення.
    let create: CashCreateDelta | undefined = d.create;
    let amountEdit: number | undefined = d.amount;
    // Ідентичність, до якої застосовуємо правки.
    let editId: number | undefined = d.create
      ? undefined
      : (d.baseCreatedAt ?? cur?.createdAt);

    if (create) {
      const id = create.createdAt;
      if (tomb(id)) {
        create = undefined;
      } else if (cur && cur.createdAt === id) {
        // Два пристрої перестворили рахунок в одну мілісекунду.
        // clear стосувався старої ідентичності. Початкову суму вирішує
        // мітка створення, пізнішу правку суми та коригування зберігаємо.
        if (d.clear) {
          const previous = ctsOf(id);
          if (opTsMs === previous.ts && tag === previous.dv) return undefined;
          if (!accepts(`ca:${id}`)) return undefined;
          stamp(`ca:${id}`);
          // Ручна правка вже бачила цей рахунок навіть за відсталого годинника.
          if (meta.ts[`cm:${id}`] !== undefined) return undefined;
          return { baseCreatedAt: id, amount: create.initialAmount };
        }
        // Той самий рахунок: `create` розкладається на правки (ідемпотентно).
        amountEdit = create.initialAmount;
        editId = id;
      } else if (cur) {
        const c0 = ctsOf(cur.createdAt);
        const wins = opTsMs > c0.ts || (opTsMs === c0.ts && tag >= c0.dv);
        if (!legacy && !wins) {
          // Та сама мітка, яку поставив би переможець, замінивши рахунок.
          bury(id, c0.ts);
        } else if (!legacy && accepts(`ca:${id}`)) {
          bury(cur.createdAt);
          stamp(`ca:${id}`);
          c.create = foldCreate(create, d);
          cur = readCash({
            ...c.create,
            adjustments: c.create.adjustments ?? [],
          });
          editId = undefined;
        }
        create = undefined;
      } else if (
        accepts(`ca:${id}`) &&
        !(legacy && opTsMs <= (meta.ts["cdel"] ?? 0))
      ) {
        stamp(`ca:${id}`);
        c.create = foldCreate(create, d);
        cur = readCash({
          ...c.create,
          adjustments: c.create.adjustments ?? [],
        });
        editId = undefined;
        create = undefined;
      } else {
        create = undefined;
      }
    }
    if (c.create) return c;

    // 3. Правки чинного рахунку (лише з тією самою ідентичністю).
    if (!cur || editId === undefined || cur.createdAt !== editId || d.clear)
      return Object.keys(c).length ? c : undefined;
    const id = editId;
    const src = d.create ? explodeCreate(d.create) : d;
    if (typeof amountEdit === "number" && accepts(`cm:${id}`)) {
      stamp(`cm:${id}`);
      c.amount = amountEdit;
    }
    const have = new Set(cur.adjustments.map((a) => a.id));
    const added: NonNullable<CashEff["adjustmentsAdd"]> = [];
    for (const a of src.adjustmentsAdd ?? []) {
      if (have.has(a.id)) continue;
      have.add(a.id);
      added.push(a);
    }
    if (added.length) c.adjustmentsAdd = added;
    const cnt = pickSet(
      src.countAsExpense,
      `c:${id}:`,
      cur.countAsExpenseTxIds,
    );
    if (cnt) c.countAsExpense = cnt;
    const ign = pickSet(
      src.ignoredDeposits,
      `i:${id}:`,
      cur.ignoredDepositTxIds,
    );
    if (ign) c.ignoredDeposits = ign;
    if (src.preferForManual !== undefined && accepts(`sp:${id}`)) {
      stamp(`sp:${id}`);
      c.preferForManual = src.preferForManual;
    }
    if (src.flowOptions) {
      const fo: NonNullable<CashEff["flowOptions"]> = {};
      for (const k of CASH_FLOW_OPTION_KEYS) {
        const v = src.flowOptions[k];
        if (typeof v !== "boolean" || !accepts(`sf:${id}:${k}`)) continue;
        stamp(`sf:${id}:${k}`);
        fo[k as CashFlowOptionKey] = v;
      }
      if (Object.keys(fo).length) c.flowOptions = fo;
    }
    const cex = pickExtra(src.extra, `cx:${id}:`);
    if (cex) c.extra = cex;
    if (Object.keys(c).length) c.baseCreatedAt = id;
    return Object.keys(c).length ? c : undefined;
  }
}

/** `create` як набір правок (для того самого рахунку: злиття без заміни). */
function explodeCreate(
  cr: CashCreateDelta,
): NonNullable<FinykPrefsDelta["cash"]> {
  const out: NonNullable<FinykPrefsDelta["cash"]> = {};
  if (cr.adjustments?.length) out.adjustmentsAdd = cr.adjustments;
  if (cr.countAsExpenseTxIds?.length)
    out.countAsExpense = { add: cr.countAsExpenseTxIds, remove: [] };
  if (cr.ignoredDepositTxIds?.length)
    out.ignoredDeposits = { add: cr.ignoredDepositTxIds, remove: [] };
  if (cr.preferForManual === true) out.preferForManual = true;
  if (cr.flowOptions) out.flowOptions = cr.flowOptions;
  if (cr.extra && Object.keys(cr.extra).length)
    out.extra = { set: cr.extra, remove: [] };
  return out;
}

/** Початковий стан нового рахунку + правки тієї ж дельти (`create` + поправки). */
function foldCreate(
  cr: CashCreateDelta,
  d: NonNullable<FinykPrefsDelta["cash"]>,
): CashCreateDelta {
  const out: CashCreateDelta = { ...cr };
  const applicable =
    d.baseCreatedAt === undefined || d.baseCreatedAt === cr.createdAt;
  if (!applicable || d.create) return out;
  if (d.adjustmentsAdd?.length)
    out.adjustments = [...(out.adjustments ?? []), ...d.adjustmentsAdd];
  if (d.countAsExpense?.add.length)
    out.countAsExpenseTxIds = [
      ...(out.countAsExpenseTxIds ?? []),
      ...d.countAsExpense.add,
    ];
  if (d.ignoredDeposits?.add.length)
    out.ignoredDepositTxIds = [
      ...(out.ignoredDepositTxIds ?? []),
      ...d.ignoredDeposits.add,
    ];
  if (d.preferForManual === true) out.preferForManual = true;
  if (d.flowOptions) {
    const flow: Partial<Record<CashFlowOptionKey, boolean>> = {
      ...(out.flowOptions ?? {}),
    };
    for (const k of CASH_FLOW_OPTION_KEYS)
      if (d.flowOptions[k] === true) flow[k] = true;
    out.flowOptions = flow;
  }
  if (d.extra?.set && Object.keys(d.extra.set).length)
    out.extra = { ...(out.extra ?? {}), ...d.extra.set };
  return out;
}
