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
 *  - скаляри (`monthlyPlanJson`, `showBalance`, `preferForManual`, невідомі
 *    ключі, сам рахунок готівки): LWW на поле;
 *  - журнал поправок готівки: додавання за id, видалень немає; поправка, старша
 *    за `createdAt` чинного рахунку, відкидається (рахунок перестворено);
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
  FINYK_PREFS_META_KEY,
  isObj,
  readCash,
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

/** Стеля міток: найстаріші відкидаються, `floor` піднімається. */
export const FINYK_PREFS_META_MAX = 2000;

export type FinykPrefsState = PrefsState;

interface Meta {
  floor: number;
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

function writeMeta(prefs: Json, meta: Meta): void {
  const entries = Object.entries(meta.ts);
  if (entries.length > FINYK_PREFS_META_MAX) {
    entries.sort((a, b) => b[1] - a[1]);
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
  prefs[FINYK_PREFS_META_KEY] = { floor: meta.floor, ts: meta.ts, dv: meta.dv };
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
): MergeResult {
  const prefs: Json = { ...state.prefs };
  const meta = readMeta(prefs);
  const eff: FinykPrefsDelta = { v: 1 };

  const accepts = (key: string): boolean => {
    if (!(opTsMs > meta.floor)) return false;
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
  ): IdSetDelta | undefined => {
    if (!d) return undefined;
    const out: IdSetDelta = { add: [], remove: [] };
    for (const id of d.add) {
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
    if (delta.scalars.monthlyPlanJson !== undefined && accepts("s:plan")) {
      stamp("s:plan");
      s.monthlyPlanJson = delta.scalars.monthlyPlanJson;
    }
    if (delta.scalars.showBalance !== undefined && accepts("s:bal")) {
      stamp("s:bal");
      s.showBalance = delta.scalars.showBalance;
    }
    if (Object.keys(s).length) eff.scalars = s;
  }
  const ex = pickSet(delta.excluded, "e:");
  if (ex) eff.excluded = ex;
  const dm = pickSet(delta.dismissed, "d:");
  if (dm) eff.dismissed = dm;
  const topExtra = pickExtra(delta.extra, "x:");
  if (topExtra) eff.extra = topExtra;

  if (delta.rules) {
    const r = { upsert: [] as Json[], remove: [] as string[] };
    for (const rule of delta.rules.upsert) {
      const id = rule["id"] as string;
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

  // Фаза 1 (рахунок готівки: clear/set) накладається окремо, щоб решту
  // готівки відбирати вже проти стану рахунку, який справді вийшов.
  let working = applyPrefsDelta(
    { ...state, prefs },
    {
      v: 1,
      ...(eff.scalars ? { scalars: eff.scalars } : {}),
      ...(eff.rules ? { rules: eff.rules } : {}),
      ...(eff.excluded ? { excluded: eff.excluded } : {}),
      ...(eff.dismissed ? { dismissed: eff.dismissed } : {}),
      ...(eff.extra ? { extra: eff.extra } : {}),
    },
  );

  if (delta.cash) {
    const d = delta.cash;
    const c: NonNullable<FinykPrefsDelta["cash"]> = {};
    if (d.clear && accepts("cash")) {
      stamp("cash");
      c.clear = true;
    } else if (d.set && accepts("cash")) {
      stamp("cash");
      c.set = d.set;
    }
    if (c.clear || c.set) {
      working = applyPrefsDelta(working, { v: 1, cash: c });
    }
    // Решта живе лише в існуючому рахунку: після видалення рахунку іншим
    // пристроєм запізніла поправка не воскрешає його.
    const cash = readCash(working.prefs["cashOnHand"]);
    if (cash) {
      const have = new Set(cash.adjustments.map((a) => a.id));
      const added: NonNullable<FinykPrefsDelta["cash"]>["adjustmentsAdd"] = [];
      for (const a of d.adjustmentsAdd ?? []) {
        if (have.has(a.id) || a.at < cash.createdAt) continue;
        have.add(a.id);
        added.push(a);
      }
      if (added.length) c.adjustmentsAdd = added;
      const cnt = pickSet(d.countAsExpense, "c:");
      if (cnt) c.countAsExpense = cnt;
      const ign = pickSet(d.ignoredDeposits, "i:");
      if (ign) c.ignoredDeposits = ign;
      if (d.preferForManual !== undefined && accepts("s:prefer")) {
        stamp("s:prefer");
        c.preferForManual = d.preferForManual;
      }
      if (d.flowOptions) {
        const fo: NonNullable<typeof c.flowOptions> = {};
        for (const [k, v] of Object.entries(d.flowOptions)) {
          if (typeof v !== "boolean" || !accepts(`s:flow:${k}`)) continue;
          stamp(`s:flow:${k}`);
          fo[k as keyof typeof fo] = v;
        }
        if (Object.keys(fo).length) c.flowOptions = fo;
      }
      const cex = pickExtra(d.extra, "cx:");
      if (cex) c.extra = cex;
    }
    if (Object.keys(c).length) eff.cash = c;
  }

  // Єдина дельта, що справді прийнята: накладаємо її на ВИХІДНИЙ стан тією
  // самою функцією, що й клієнт (див. контракт-тести).
  const merged = applyPrefsDelta({ ...state, prefs }, eff);
  writeMeta(merged.prefs, meta);
  return { state: merged, effective: eff };
}
