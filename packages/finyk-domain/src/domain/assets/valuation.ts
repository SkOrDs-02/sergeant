/**
 * Вартість рахунків-активів поза Моно: депозит (нарахування за ставкою),
 * ОВДП (амортизація до номіналу + накопичений купон), фонд («вклав /
 * коштує»). Спека: `docs/work/specs/finyk-savings-assets.md`.
 *
 * Усе — чисті функції над `YYYY-MM-DD` (день пристрою, ADR-0078) і сумами в
 * копійках/центах валюти активу. Дати рахуються як календарні дні (UTC-день
 * для ключа), тож часовий пояс не впливає. Ринкових котирувань немає
 * (канон Фініку §7).
 * Status: Active.
 */
import type {
  AssetEvent,
  AssetFxRate,
  AssetKind,
  ManualAsset,
  OvdpParams,
} from "./types.js";

const DAY_MS = 86_400_000;

/**
 * Дефолтний податок на відсотки депозиту: ПДФО 18% (ПКУ ст. 170.4) +
 * військовий збір 5% (з 2025 року). Користувач може змінити в активі.
 */
export const DEFAULT_DEPOSIT_TAX_PCT = 23;

/**
 * Дефолтний податок на купон ОВДП: ПДФО не утримується (ПКУ 165.1.2), а
 * купони, за словами власника (2026-11-19), приходять повністю.
 */
export const DEFAULT_OVDP_TAX_PCT = 0;

/** Купони ОВДП зазвичай двічі на рік; редагується в активі. */
export const DEFAULT_OVDP_COUPONS_PER_YEAR = 2;

// ── Дати ────────────────────────────────────────────────────────────────

const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` → номер дня від епохи; `null` для некоректного ключа. */
export function dayNumber(key: string | null | undefined): number | null {
  if (!key || !KEY_RE.test(key)) return null;
  const day = new Date(`${key}T00:00:00Z`);
  const ms = day.getTime();
  // Date може тихо перенести неіснуючий день на наступний місяць.
  if (!Number.isFinite(ms) || day.toISOString().slice(0, 10) !== key)
    return null;
  return ms / DAY_MS;
}

/** Номер дня → `YYYY-MM-DD`. */
export function dateKeyFromDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Сьогодні за годинником пристрою, `YYYY-MM-DD`. */
export function localTodayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Зсув на `months` місяців із прив'язкою до числа `anchorDay`; місяць без
 * такого числа бере останній день («31 січня + 1 міс.» = 28/29 лютого).
 */
export function addMonthsKey(
  key: string,
  months: number,
  anchorDay?: number,
): string | null {
  const m = KEY_RE.exec(key);
  if (!m || dayNumber(key) === null) return null;
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  if (year < 0 || year > 9999) return null;
  const monthEnd = new Date(0);
  monthEnd.setUTCFullYear(year, month + 1, 0);
  const lastDay = monthEnd.getUTCDate();
  const day = Math.min(anchorDay ?? Number(m[3]), lastDay);
  return `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// ── Журнал ──────────────────────────────────────────────────────────────

/** Події з коректною датою, за датою (стабільно щодо порядку запису). */
export function sortedAssetEvents(
  asset: Pick<ManualAsset, "events">,
): AssetEvent[] {
  return (asset.events ?? [])
    .map((e, i) => ({ e, i, day: dayNumber(e.date) }))
    .filter((x) => x.day !== null)
    .sort((a, b) => (a.day as number) - (b.day as number) || a.i - b.i)
    .map((x) => x.e);
}

function nonNegativeEventAmount(e: AssetEvent): number | null {
  const raw: unknown = e.amountMinor;
  if (typeof raw !== "number" && (typeof raw !== "string" || !raw.trim())) {
    return null;
  }
  const amount = Number(raw);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function amountOf(e: AssetEvent): number {
  return nonNegativeEventAmount(e) ?? 0;
}

/** Вкладено на дату: Σ внесків − Σ повернень (у валюті активу). */
export function assetInvestedMinor(
  asset: Pick<ManualAsset, "events">,
  today: string,
): number {
  const todayDay = dayNumber(today) ?? Number.POSITIVE_INFINITY;
  let sum = 0;
  for (const e of sortedAssetEvents(asset)) {
    if ((dayNumber(e.date) as number) > todayDay) break;
    if (e.type === "contribution") sum += amountOf(e);
    else if (e.type === "withdrawal") sum -= amountOf(e);
  }
  return sum;
}

// ── Фонд ────────────────────────────────────────────────────────────────

/**
 * Фонд «вклав / коштує»: остання оцінка на дату плюс внески й повернення
 * після неї; без оцінки — вкладено.
 */
export function fundValueMinor(
  asset: Pick<ManualAsset, "events">,
  today: string,
): number {
  const todayDay = dayNumber(today) ?? Number.POSITIVE_INFINITY;
  let value = 0;
  for (const e of sortedAssetEvents(asset)) {
    if ((dayNumber(e.date) as number) > todayDay) break;
    if (e.type === "valuation") value = nonNegativeEventAmount(e) ?? value;
    else if (e.type === "contribution") value += amountOf(e);
    else if (e.type === "withdrawal") value = Math.max(0, value - amountOf(e));
  }
  return value;
}

// ── Депозит ─────────────────────────────────────────────────────────────

type DepositPoint =
  | { day: number; kind: "capitalize" }
  | { day: number; kind: "event"; event: AssetEvent };

/**
 * Депозит за ставкою: щоденне нарахування `тіло × ставка / 365`, мінус
 * податок; `monthly` додає нараховане до тіла в щомісячну дату старту,
 * `end` — у кінці строку, `payout` не додає (виплати приходять подіями
 * `income`, вартість = тіло). Подія `valuation` (залишок зі звіту банку)
 * перебиває розрахунок: тіло = оцінка, нараховане з нуля. Капіталізована
 * сума округлюється до копійки в день капіталізації.
 */
export function depositValueMinor(
  asset: Pick<ManualAsset, "events" | "deposit">,
  today: string,
): number {
  const params = asset.deposit;
  const todayDay = dayNumber(today);
  if (!params || todayDay === null)
    return Math.max(0, assetInvestedMinor(asset, today));
  const startDay = dayNumber(params.startDate);
  const endDay = dayNumber(params.endDate ?? null);
  const rate = Number(params.ratePct) / 100;
  const net = 1 - (Number(params.taxPct) || 0) / 100;
  const accrualEnd = endDay !== null ? Math.min(todayDay, endDay) : todayDay;

  const points: DepositPoint[] = [];
  for (const event of sortedAssetEvents(asset)) {
    const day = dayNumber(event.date) as number;
    if (day <= todayDay) points.push({ day, kind: "event", event });
  }
  if (startDay !== null && params.capitalization === "monthly") {
    const anchor = Number(params.startDate.slice(8, 10));
    for (let k = 1; ; k += 1) {
      const key = addMonthsKey(params.startDate, k, anchor);
      const day = dayNumber(key);
      if (day === null || day > accrualEnd) break;
      points.push({ day, kind: "capitalize" });
    }
  }
  if (
    endDay !== null &&
    endDay <= todayDay &&
    params.capitalization !== "payout"
  ) {
    points.push({ day: endDay, kind: "capitalize" });
  }
  // У той самий день спершу капіталізація, потім рух грошей.
  points.sort(
    (a, b) =>
      a.day - b.day ||
      (a.kind === "capitalize" ? -1 : 0) - (b.kind === "capitalize" ? -1 : 0),
  );

  let body = 0;
  let accrued = 0;
  let lastDay: number | null = null;
  const accrue = (to: number) => {
    if (lastDay === null || !Number.isFinite(rate) || rate <= 0) return;
    const from = Math.max(lastDay, startDay ?? lastDay);
    const until = Math.min(to, accrualEnd);
    if (until > from) accrued += (body * rate * (until - from) * net) / 365;
  };

  for (const p of points) {
    accrue(p.day);
    lastDay = lastDay === null ? p.day : Math.max(lastDay, p.day);
    if (p.kind === "capitalize") {
      body += Math.round(accrued);
      accrued = 0;
      continue;
    }
    const e = p.event;
    if (e.type === "contribution") body += amountOf(e);
    else if (e.type === "withdrawal") body = Math.max(0, body - amountOf(e));
    else if (e.type === "valuation") {
      const valuation = nonNegativeEventAmount(e);
      if (valuation !== null) {
        body = valuation;
        accrued = 0;
      }
    }
  }
  accrue(todayDay);

  return params.capitalization === "payout" ? body : body + Math.round(accrued);
}

// ── ОВДП ────────────────────────────────────────────────────────────────

function couponStepMonths(params: OvdpParams): number {
  const perYear =
    Number(params.couponsPerYear) || DEFAULT_OVDP_COUPONS_PER_YEAR;
  return Math.max(1, Math.round(12 / perYear));
}

/**
 * Купонні дати навколо `today`: останню ≤ `today` і наступну > `today`,
 * відраховуючи від погашення кроками `12 / couponsPerYear` місяців.
 */
export function ovdpCouponWindow(
  params: OvdpParams,
  today: string,
): { last: string; next: string } | null {
  const maturityDay = dayNumber(params.maturityDate);
  const todayDay = dayNumber(today);
  if (maturityDay === null || todayDay === null || todayDay >= maturityDay) {
    return null;
  }
  const step = couponStepMonths(params);
  const anchor = Number(params.maturityDate.slice(8, 10));
  let next = params.maturityDate;
  for (let k = 1; k < 1200; k += 1) {
    const key = addMonthsKey(params.maturityDate, -k * step, anchor);
    const day = dayNumber(key);
    if (key === null || day === null) return null;
    if (day <= todayDay) return { last: key, next };
    next = key;
  }
  return null;
}

/** Майбутні купонні дати (після `today`) до погашення включно. */
export function ovdpUpcomingCoupons(
  params: OvdpParams,
  today: string,
): string[] {
  const todayDay = dayNumber(today);
  const maturityDay = dayNumber(params.maturityDate);
  if (todayDay === null || maturityDay === null || todayDay >= maturityDay) {
    return [];
  }
  const step = couponStepMonths(params);
  const anchor = Number(params.maturityDate.slice(8, 10));
  const out: string[] = [];
  for (let k = 0; k < 1200; k += 1) {
    const key = addMonthsKey(params.maturityDate, -k * step, anchor);
    const day = dayNumber(key);
    if (key === null || day === null || day <= todayDay) break;
    out.push(key);
  }
  return out.reverse();
}

interface OvdpLot {
  day: number;
  count: number;
  cost: number;
}

/** Вартість одного лота на день (амортизація до номіналу), без накопиченого купона. */
function ovdpLotValue(params: OvdpParams, lot: OvdpLot, day: number): number {
  const nominal = Number(params.nominalMinor) || 0;
  const maturityDay = dayNumber(params.maturityDate);
  const face = nominal * lot.count;
  if (maturityDay === null || day >= maturityDay || maturityDay <= lot.day) {
    return face;
  }
  const clean = Math.max(
    0,
    lot.cost - lot.count * ovdpAccruedPerBond(params, lot.day),
  );
  return clean + ((face - clean) * (day - lot.day)) / (maturityDay - lot.day);
}

/**
 * Допуск розпізнавання кількості: відхилення суми від `n × вартість однієї`
 * не більше 3% вартості однієї облігації на кожну облігацію.
 */
const OVDP_COUNT_TOLERANCE = 0.03;

/**
 * Скільки облігацій відповідає поверненню без `count`: сума / вартість однієї
 * (з накопиченим купоном) у день повернення. Знімає облігації ЛИШЕ коли сума
 * однозначно відповідає цілій кількості `n ≥ 1` у межах допуску (3% вартості
 * однієї на облігацію) і `n` не більше, ніж є в лотах; у день погашення
 * приймається і вартість з останнім купоном (погашення + купон разом).
 * Купон (частка облігації), довільна сума, сума більша за все, що є, і
 * продаж за ціною, далекою від розрахункової, не розпізнаються: `null`
 * (кількість не знімається, вартість не змінюється; UI має запитати кількість).
 */
function estimateOvdpWithdrawalCount(
  params: OvdpParams | undefined,
  lots: readonly OvdpLot[],
  day: number,
  proceeds: number,
): number | null {
  const held = lots.reduce((n, l) => n + l.count, 0);
  if (held <= 0 || proceeds <= 0) return null;
  const nominal = Number(params?.nominalMinor) || 0;
  // Без номіналу вартість облігації не визначена: як і внесок, нічого не знімаємо.
  if (nominal <= 0) return null;
  const candidates: number[] = [];
  let perBond = nominal;
  if (params) {
    const total =
      lots.reduce(
        (v, l) => (l.count > 0 ? v + ovdpLotValue(params, l, day) : v),
        0,
      ) +
      held * ovdpAccruedPerBond(params, day);
    if (total > 0) perBond = total / held;
    const maturityDay = dayNumber(params.maturityDate);
    if (maturityDay !== null && day >= maturityDay) {
      const perYear =
        Number(params.couponsPerYear) || DEFAULT_OVDP_COUPONS_PER_YEAR;
      const net = 1 - (Number(params.taxPct) || 0) / 100;
      candidates.push(
        nominal +
          ((nominal * (Number(params.couponRatePct) / 100)) / perYear) * net,
      );
    }
  }
  candidates.unshift(perBond);
  for (const pb of candidates) {
    if (!(pb > 0)) continue;
    const n = Math.round(proceeds / pb);
    if (n < 1 || n > held) continue;
    if (Math.abs(proceeds - n * pb) <= OVDP_COUNT_TOLERANCE * pb * n) return n;
  }
  return null;
}

function explicitCount(e: AssetEvent): number {
  const c = Math.floor(Number(e.count));
  return Number.isFinite(c) && c > 0 ? c : 0;
}

/** Лоти на день `todayDay`; зупиняється перед `stopAt` (для ознаки неоднозначності). */
function buildOvdpLots(
  asset: Pick<ManualAsset, "events" | "ovdp">,
  todayDay: number,
  stopAt?: AssetEvent,
): OvdpLot[] {
  const nominal = Number(asset.ovdp?.nominalMinor) || 0;
  const lots: OvdpLot[] = [];
  for (const e of sortedAssetEvents(asset)) {
    const day = dayNumber(e.date) as number;
    if (day > todayDay) break;
    if (stopAt && (e === stopAt || (e.id && e.id === stopAt.id))) break;
    if (e.type === "contribution") {
      const cost = amountOf(e);
      const count =
        explicitCount(e) ||
        (nominal > 0 && cost > 0 ? Math.max(1, Math.round(cost / nominal)) : 0);
      if (count > 0) lots.push({ day, count, cost });
    } else if (e.type === "withdrawal") {
      // Повернення без `count` (привʼязане до банківської операції): кількість
      // виводиться з суми, лише коли вона однозначно відповідає цілій кількості
      // облігацій (див. estimateOvdpWithdrawalCount). Купон чи довільна сума
      // облігацій не знімають: так «4 з 10 за 4 600» не розпізнається (потрібна
      // явна кількість), а «4 за 4 000» дає 4. Явний `count` має пріоритет.
      const explicit = explicitCount(e);
      let left =
        explicit > 0
          ? explicit
          : (estimateOvdpWithdrawalCount(asset.ovdp, lots, day, amountOf(e)) ??
            0);
      if (left <= 0) continue;
      for (const lot of lots) {
        if (left <= 0) break;
        const take = Math.min(left, lot.count);
        lot.cost -= (lot.cost * take) / lot.count;
        lot.count -= take;
        left -= take;
      }
    }
  }
  return lots.filter((l) => l.count > 0);
}

/** Лоти облігацій на дату: купівлі мінус продажі (FIFO, з пропорційною ціною). */
export function ovdpLots(
  asset: Pick<ManualAsset, "events" | "ovdp">,
  today: string,
): OvdpLot[] {
  return buildOvdpLots(asset, dayNumber(today) ?? Number.POSITIVE_INFINITY);
}

/**
 * Ознака для UI: повернення без `count` не вдалося розпізнати (сума не
 * відповідає цілій кількості облігацій), тож вартість його не враховує і
 * варто попросити кількість. `false` для не-повернень, повернень з кількістю
 * і подій без суми.
 */
export function isOvdpWithdrawalCountAmbiguous(
  asset: Pick<ManualAsset, "events" | "ovdp">,
  event: AssetEvent,
): boolean {
  if (event.type !== "withdrawal") return false;
  if (explicitCount(event) > 0) return false;
  const proceeds = amountOf(event);
  const day = dayNumber(event.date);
  if (proceeds <= 0 || day === null) return false;
  const lots = buildOvdpLots(asset, day, event);
  return estimateOvdpWithdrawalCount(asset.ovdp, lots, day, proceeds) === null;
}

/**
 * Накопичений купон (НКД) однієї облігації на `day` за вирахуванням податку:
 * частка купона від останньої купонної дати; у купонну дату й після
 * погашення — 0.
 */
function ovdpAccruedPerBond(params: OvdpParams, day: number): number {
  const window = ovdpCouponWindow(params, dateKeyFromDay(day));
  if (!window) return 0;
  const last = dayNumber(window.last) as number;
  const next = dayNumber(window.next) as number;
  if (next <= last) return 0;
  const perYear =
    Number(params.couponsPerYear) || DEFAULT_OVDP_COUPONS_PER_YEAR;
  const coupon =
    ((Number(params.nominalMinor) || 0) *
      (Number(params.couponRatePct) / 100)) /
    perYear;
  const net = 1 - (Number(params.taxPct) || 0) / 100;
  return (coupon * (day - last) * net) / (next - last);
}

/**
 * ОВДП за амортизованою вартістю: чиста ціна кожного лота лінійно
 * наближається до номіналу до дати погашення, плюс купон, накопичений з
 * останньої купонної дати (мінус податок). Після погашення — номінал.
 *
 * Ціна купівлі вважається «брудною»: банк бере з покупця й НКД, накопичений
 * продавцем від останньої купонної дати до дня купівлі. Тож чиста ціна лота
 * = ціна − НКД на день купівлі, і в день купівлі вартість дорівнює сплаченому,
 * а не ціні плюс купон, якого власник ще не заробив. Купівля в купонну дату
 * нічого не віднімає (НКД = 0).
 */
export function ovdpValueMinor(
  asset: Pick<ManualAsset, "events" | "ovdp">,
  today: string,
): number {
  const params = asset.ovdp;
  const todayDay = dayNumber(today);
  const maturityDay = dayNumber(params?.maturityDate ?? null);
  if (!params || todayDay === null || maturityDay === null) {
    return Math.max(0, assetInvestedMinor(asset, today));
  }
  const lots = ovdpLots(asset, today);
  let value = 0;
  let count = 0;
  for (const lot of lots) {
    count += lot.count;
    value += ovdpLotValue(params, lot, todayDay);
  }
  if (count > 0) value += count * ovdpAccruedPerBond(params, todayDay);
  return Math.round(value);
}

// ── Узагальнення ────────────────────────────────────────────────────────

/** Тип активу з урахуванням старих записів без `kind`. */
export function assetKindOf(asset: Pick<ManualAsset, "kind">): AssetKind {
  const k = asset.kind;
  return k === "deposit" || k === "ovdp" || k === "fund" ? k : "other";
}

export function isAssetClosed(asset: Pick<ManualAsset, "status">): boolean {
  return asset.status === "closed";
}

/** Строк депозиту чи ОВДП минув, а актив ще не закрито. */
export function isAssetMatured(
  asset: Pick<ManualAsset, "kind" | "deposit" | "ovdp" | "status">,
  today: string,
): boolean {
  if (isAssetClosed(asset)) return false;
  const todayDay = dayNumber(today);
  if (todayDay === null) return false;
  const kind = assetKindOf(asset);
  const end =
    kind === "deposit"
      ? dayNumber(asset.deposit?.endDate ?? null)
      : kind === "ovdp"
        ? dayNumber(asset.ovdp?.maturityDate ?? null)
        : null;
  return end !== null && todayDay >= end;
}

/** Вартість у валюті активу, копійки/центи. Старий актив — `amount`. */
export function assetValueMinor(asset: ManualAsset, today: string): number {
  switch (assetKindOf(asset)) {
    case "deposit":
      return depositValueMinor(asset, today);
    case "ovdp":
      return ovdpValueMinor(asset, today);
    case "fund":
      return fundValueMinor(asset, today);
    default:
      return Math.round((Number(asset.amount) || 0) * 100);
  }
}

/**
 * Сума в гривнях (копійки): гривневий актив як є, інший — за курсом,
 * який ввів користувач; `null`, коли курсу немає (актив не входить у
 * капітал і має бути названий як виключений).
 */
export function toUahMinor(
  asset: Pick<ManualAsset, "currency" | "fxRate">,
  minor: number,
): number | null {
  if (asset.currency === "UAH") return minor;
  const rate = Number(asset.fxRate?.uahPerUnit);
  return Number.isFinite(rate) && rate > 0 ? Math.round(minor * rate) : null;
}

/**
 * Скільки днів курс ручного активу вважається свіжим. НБУ встановлює курс на
 * кожен робочий день, тож тиждень покриває вихідні й свята; на стільки ж
 * сервер відступає по курс у кеші НБУ (`NBU_FALLBACK_DAYS`).
 */
export const FX_RATE_FRESH_DAYS = 7;

/**
 * Курс активу старший за {@link FX_RATE_FRESH_DAYS} днів. Лише позначка для
 * екрана: вартість далі рахується за цим самим курсом (`toUahMinor`).
 */
export function isFxRateStale(
  fxRate: AssetFxRate | null | undefined,
  today: string,
): boolean {
  const from = dayNumber(fxRate?.asOf);
  const to = dayNumber(today);
  return from !== null && to !== null && to - from > FX_RATE_FRESH_DAYS;
}

export interface AssetValuation {
  kind: AssetKind;
  /** Вартість у валюті активу. */
  valueMinor: number;
  /** Вкладено у валюті активу; `null` для старого активу без журналу. */
  investedMinor: number | null;
  /** Вартість − вкладено; `null`, коли вкладеного немає. */
  resultMinor: number | null;
  /** Результат у % від вкладеного. */
  resultPct: number | null;
  /** Вартість у гривнях або `null` без курсу. */
  uahMinor: number | null;
}

export function valueAsset(asset: ManualAsset, today: string): AssetValuation {
  const kind = assetKindOf(asset);
  const valueMinor = assetValueMinor(asset, today);
  const hasJournal = kind !== "other" || (asset.events?.length ?? 0) > 0;
  const investedMinor = hasJournal ? assetInvestedMinor(asset, today) : null;
  const resultMinor =
    investedMinor !== null && investedMinor > 0
      ? valueMinor - investedMinor
      : null;
  return {
    kind,
    valueMinor,
    investedMinor,
    resultMinor,
    resultPct:
      resultMinor !== null && investedMinor
        ? (resultMinor / investedMinor) * 100
        : null,
    uahMinor: toUahMinor(asset, valueMinor),
  };
}
