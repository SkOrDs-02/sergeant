/**
 * Last validated: 2026-11-19
 * Status: Active
 *
 * Розклад майбутніх потоків Фініка: підписки (наступне списання), борги
 * (дата погашення) і «мені винні» (дата повернення), та вибірка
 * запланованих списань із нього.
 *
 * AI-CONTEXT (2026-11-19, Ф-4 (б)): переїхало з
 * `apps/web/src/modules/finyk/lib/flowSchedule.ts`, щоб push «завтра
 * спишеться» на сервері і рядок «спишеться» на хабі та денна норма
 * «Можна сьогодні» брали той самий список з одного джерела. Тут немає
 * веб-імпортів, I/O і `Date.now()`: «зараз» приходить аргументом. Підписи
 * (`hint`, запасна назва) добудовує веб, домен повертає `name: null`.
 *
 * Межа доби тут КИЇВСЬКА: цикл списання підписки і «скільки днів лишилось»
 * це фінансовий календар (ADR-0078 § фінансові періоди). Особистий день
 * людини (коли саме «напередодні») вирішує викликач і передає готовий
 * `dueDayKey` у `selectFinykChargesDueOn`.
 */
import { deviceDayKey, kyivDayStartMs, toKyivISODate } from "@sergeant/shared";
import {
  SUBSCRIPTION_EARLY_CHARGE_DAYS,
  SUBSCRIPTION_MAX_CYCLE_DAYS,
  SUBSCRIPTION_PERIOD_MONTHS,
  getSubscriptionAmountMeta,
  getSubscriptionChargeUahMinor,
  type FxRates,
  normalizeBillingMonth,
  normalizeSubscriptionPeriod,
  type SubscriptionPeriod,
} from "./subscriptionUtils.js";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
  type Debt,
  type Receivable,
} from "./debtEngine.js";

/** Скільки днів наперед показують «Найближчі платежі». */
export const PLANNED_FLOWS_HORIZON_DAYS = 10;

/**
 * Різниця календарних днів між двома датами, що несуть день у ЛОКАЛЬНИХ
 * полях (`new Date(y, m, d)`): обидві читаються однаково, без повторної
 * проєкції на Київ (інакше пристрій у UTC+3 без DST губив день).
 */
function localCalendarDaysBetween(a: Date, b: Date): number {
  const au = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const bu = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((au - bu) / 86_400_000);
}

/**
 * Момент початку київського дня, що його дата несе в ЛОКАЛЬНИХ полях
 * (`new Date(y, m, d)`). `getTime()` такої дати - опівніч пристрою, а не
 * Києва, тож для порівняння з часом операції її треба перевести.
 */
function kyivStartOfLocalDay(d: Date): number {
  const pad = (n: number) => String(n).padStart(2, "0");
  return kyivDayStartMs(
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
  );
}

/** Київські частини дати: рік, 1-based місяць, день. */
function kyivParts(ms: number): { year: number; month: number; day: number } {
  const [y, m, d] = toKyivISODate(ms).split("-").map(Number);
  return { year: y ?? 1970, month: m ?? 1, day: d ?? 1 };
}

/** Періодичність підписки для розрахунку дат (відсутнє = місячна). */
export interface SubscriptionCadenceOptions {
  period?: SubscriptionPeriod | undefined;
  /** Якірний місяць 1-12 для квартальних і річних. */
  billingMonth?: number | undefined;
}

/**
 * Наступна дата списання за днем місяця. Цикл рахується за київським
 * календарем, щоб подорож не зрушила день списання; результат несе
 * київський день у ЛОКАЛЬНИХ полях (`new Date(y, m, d)`). Окреме імʼя від
 * `getNextBillingDate` з `overview.ts` (та сама арифметика старого Огляду),
 * щоб барель `domain/index.ts` не мав двох однойменних експортів.
 *
 * Третій параметр (необовʼязковий) вмикає квартальну чи річну підписку:
 * списання в `billingMonth` і кожні 3 (чи 12) місяців після нього. Квартальна
 * чи річна без `billingMonth` рахується як місячна (якір невідомий; його
 * добуває `getSubscriptionDueDate` з останнього списання). Без параметра
 * поведінка не змінилась.
 */
export function getSubscriptionNextBillingDate(
  billingDay: number,
  now: Date,
  cadence?: SubscriptionCadenceOptions,
): Date {
  const parts = kyivParts(now.getTime());
  const y = parts.year;
  const m = parts.month - 1;
  const today = parts.day;
  const step =
    SUBSCRIPTION_PERIOD_MONTHS[normalizeSubscriptionPeriod(cadence?.period)];
  const anchor = normalizeBillingMonth(cadence?.billingMonth);
  if (step > 1 && anchor !== undefined) {
    const todayDate = new Date(y, m, today);
    for (let off = 0; off <= 12; off++) {
      const idx = m + off;
      if ((((idx - (anchor - 1)) % step) + step) % step !== 0) continue;
      const dim = new Date(Date.UTC(y, idx + 1, 0)).getUTCDate();
      const d = new Date(y, idx, Math.min(billingDay, dim));
      if (d >= todayDate) return d;
    }
  }
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const daysInNextMonth = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  let d = new Date(y, m, Math.min(billingDay, daysInMonth));
  if (d < new Date(y, m, today)) {
    d = new Date(y, m + 1, Math.min(billingDay, daysInNextMonth));
  }
  return d;
}

function inferBillingMonth(billingDay: number, lastChargeSec: number): number {
  const charge = new Date(lastChargeSec * 1000);
  const { year, month, day } = kyivParts(charge.getTime());
  const chargeDay = new Date(year, month - 1, day);
  const scheduled = getSubscriptionNextBillingDate(billingDay, charge);
  // Наприкінці місяця списання може закрити день 1 або 2 наступного.
  // Дальші дати не дають підстав переносити якір в інший місяць.
  return localCalendarDaysBetween(scheduled, chargeDay) <=
    SUBSCRIPTION_EARLY_CHARGE_DAYS
    ? scheduled.getMonth() + 1
    : month;
}

function isValidLastChargeTime(
  value: number | null | undefined,
): value is number {
  return (
    typeof value === "number" &&
    value > 0 &&
    Number.isFinite(new Date(value * 1000).getTime())
  );
}

/**
 * Наступна дата списання підписки для всіх поверхонь Фініка (картка
 * підписки, «Найближчі платежі», смуга статистики, push). Цикл вважається
 * сплаченим, коли останнє привʼязане списання ближче до поточної дати
 * списання, ніж до попередньої: сервіс може зняти гроші на день-два
 * раніше, і таке списання закриває цикл, а запізніле списання минулого
 * циклу ні. `lastChargeSec` у секундах, як `Transaction.time`.
 *
 * `cadence` (необовʼязково) задає квартальну чи річну підписку. Без
 * `billingMonth` якірний місяць виводиться з `lastChargeSec` і дня списання.
 * Без обох підписка рахується місячною.
 */
export function getSubscriptionDueDate(
  billingDay: number,
  now: Date,
  lastChargeSec?: number | null,
  cadence?: SubscriptionCadenceOptions,
): Date {
  const { due, closesFromMs, resolved } = subscriptionCycle(
    billingDay,
    now,
    lastChargeSec,
    cadence,
  );
  if (!isValidLastChargeTime(lastChargeSec)) return due;
  if (lastChargeSec * 1000 < closesFromMs) return due;
  // Наступний день календарно, полудень UTC: +24 год від опівночі пристрою
  // у день переходу з літнього часу чи на пристрої східніше Києва лишались
  // у тому самому київському дні, і цикл не перемикався. `due` несе
  // київський день у локальних полях (`new Date(y, m, d)` вище), тож
  // локальні геттери тут читають саме його.
  return getSubscriptionNextBillingDate(
    billingDay,
    new Date(
      Date.UTC(due.getFullYear(), due.getMonth(), due.getDate() + 1, 12),
    ),
    resolved,
  );
}

/**
 * Поточний цикл підписки: найближча дата списання `due` і момент, з якого
 * списання вважається оплатою саме цього циклу (середина між попередньою
 * датою і `due`). Спільне для `getSubscriptionDueDate` і кандидатів на
 * оплату (`subscriptionCandidates.ts`): операція, раніша за `closesFromMs`,
 * цикл не закриває, тож пропонувати її як оплату немає сенсу.
 */
export function subscriptionCycle(
  billingDay: number,
  now: Date,
  lastChargeSec?: number | null,
  cadence?: SubscriptionCadenceOptions,
): {
  due: Date;
  closesFromMs: number;
  resolved: SubscriptionCadenceOptions | undefined;
} {
  const period = normalizeSubscriptionPeriod(cadence?.period);
  let resolved: SubscriptionCadenceOptions | undefined;
  if (period !== "monthly") {
    const billingMonth =
      normalizeBillingMonth(cadence?.billingMonth) ??
      (isValidLastChargeTime(lastChargeSec)
        ? inferBillingMonth(billingDay, lastChargeSec)
        : undefined);
    if (billingMonth !== undefined) resolved = { period, billingMonth };
  }
  const due = getSubscriptionNextBillingDate(billingDay, now, resolved);
  // Перша дата списання не раніше ніж за один період (31 день для місячної,
  // 92 для квартальної, 366 для річної) до `due` - це і є попередня: між
  // сусідніми датами завжди менше. Для місячної це 28-31 день.
  const lookbackDays =
    SUBSCRIPTION_MAX_CYCLE_DAYS[resolved ? period : "monthly"];
  // Відступ рахується календарно від полудня UTC київського дня `due`:
  // його опівніч на пристрої східніше Києва ще попередній київський день.
  const prevDue = getSubscriptionNextBillingDate(
    billingDay,
    new Date(
      Date.UTC(
        due.getFullYear(),
        due.getMonth(),
        due.getDate() - lookbackDays,
        12,
      ),
    ),
    resolved,
  );
  // Середина між київськими опівночами обох дат, а не опівночами пристрою:
  // інакше межа циклу їхала б на різницю поясів, і списання біля межі
  // закривало чи не закривало цикл залежно від того, де лежить телефон.
  return {
    due,
    closesFromMs: (kyivStartOfLocalDay(prevDue) + kyivStartOfLocalDay(due)) / 2,
    resolved,
  };
}

/** Підписка, як її зберігає Фінік (`finyk_subscriptions`). */
export interface FlowSubscriptionInput {
  id: string;
  name?: string | undefined;
  billingDay?: number | string | undefined;
  /** Періодичність; відсутнє = місячна. */
  period?: SubscriptionPeriod | undefined;
  /** Якірний місяць 1-12 для квартальних і річних. */
  billingMonth?: number | undefined;
  linkedTxId?: string | undefined;
  keyword?: string | undefined;
  currency?: string | undefined;
  /** Очікувана сума в копійках, поки немає зіставленої операції. */
  expectedAmount?: number | undefined;
}

/** Операція для сум підписок і залишків боргів (банк + ручні, копійки). */
export interface FlowTxInput {
  id: string;
  amount: number;
  time?: number | undefined;
  description?: string | undefined;
  currencyCode?: number | undefined;
}

export interface FinykFlowScheduleInput {
  subscriptions: readonly FlowSubscriptionInput[];
  manualDebts: readonly Debt[];
  receivables?: readonly Receivable[] | undefined;
  transactions: readonly FlowTxInput[];
  /** «Зараз», мс. Київський календар береться з нього. */
  nowMs: number;
  /**
   * Курси до гривні для валютних підписок (`FxRates`). Без них (або без
   * курсу потрібної валюти) такий потік не має гривневої суми.
   */
  fxRates?: FxRates | null | undefined;
}

/**
 * Сума потоку в копійках гривні для денної норми: поле розкладу, а коли його
 * немає (потоки поза підписками/боргами) - гривневі `amount`. Валютний потік
 * без гривневої суми дає `0` (він поза нормою; `fxMissing` каже про це UI).
 */
export function flowUahMinor(f: {
  amount: number | null;
  currency: string;
  amountUahMinor?: number | null | undefined;
}): number {
  if (f.amountUahMinor !== undefined) return f.amountUahMinor ?? 0;
  return typeof f.amount === "number" && f.currency === "₴"
    ? Math.round(f.amount * 100)
    : 0;
}

/**
 * Підсумок потоків для денної норми: сума в копійках гривні і потоки з
 * відомою валютною сумою, яким бракує курсу (вони НЕ в сумі, UI каже про це).
 */
export function summarizeFlowsUahMinor<
  F extends {
    id: string;
    amount: number | null;
    currency: string;
    amountUahMinor?: number | null | undefined;
    fxMissing?: boolean | undefined;
  },
>(flows: readonly F[]): { totalMinor: number; unconverted: F[] } {
  let totalMinor = 0;
  const unconverted: F[] = [];
  for (const f of flows) {
    totalMinor += flowUahMinor(f);
    if (f.fxMissing) unconverted.push(f);
  }
  return { totalMinor, unconverted };
}

/** Один майбутній потік. Гроші в ГРИВНЯХ (`amount`), як у сховищі боргів. */
export interface FinykFlow {
  /** `sub-<id>`, `debt-<id>` або `recv-<id>`. */
  id: string;
  /** Назва зі сховища; `null`, коли порожня (підпис добудовує поверхня). */
  name: string | null;
  /** Гривні; `null`, коли суму підписки ще невідомо. */
  amount: number | null;
  /**
   * Сума потоку в КОПІЙКАХ гривні: гривневі як є, валютна підписка за курсом
   * (`fxRates`, OD-29-5). `null`, коли суми немає чи курсу немає.
   */
  amountUahMinor?: number | null;
  /** `true`: сума відома, але валюта не гривня й придатного курсу немає. */
  fxMissing?: boolean;
  sign: "-" | "+";
  /** Символ валюти (`₴`, `$`). */
  currency: string;
  /** Київські календарні дні до дати (0 — сьогодні, відʼємне — минуло). */
  daysLeft: number;
  /** Дата в локальних полях (історичний контракт веба). */
  dueDate: Date;
  /** `YYYY-MM-DD` київського дня списання. */
  dueDayKey: string;
}

export interface FinykFlowSchedule {
  subscriptionFlows: FinykFlow[];
  debtOutFlows: FinykFlow[];
  debtInFlows: FinykFlow[];
}

function parseLocalDate(isoDate: string | null | undefined): Date | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const date = new Date(`${isoDate}T00:00:00`);
  return deviceDayKey(date) === isoDate ? date : null;
}

/**
 * Розклад потоків. Протерміновані лишаються з відʼємним `daysLeft`:
 * фільтр вікна робить споживач (`selectPlannedOutflows`, горизонт веба).
 */
export function buildFinykFlowSchedule({
  subscriptions,
  manualDebts,
  receivables = [],
  transactions,
  nowMs,
  fxRates,
}: FinykFlowScheduleInput): FinykFlowSchedule {
  const { year, month, day } = kyivParts(nowMs);
  const today = new Date(year, month - 1, day);
  const txs = transactions as FlowTxInput[];
  // `dueDate` несе київський день у локальних полях, тож ключ читається з
  // них же (`deviceDayKey` — форматер локальних полів), а не через пояс.
  const dayKeyOf = (d: Date) => deviceDayKey(d);

  const subscriptionFlows = subscriptions.map((sub): FinykFlow => {
    const { amount, currency, lastTx } = getSubscriptionAmountMeta(sub, txs);
    // Полудень UTC київської дати: у Києві це той самий день за будь-якого
    // часового поясу пристрою.
    const dueDate = getSubscriptionDueDate(
      Number(sub.billingDay) || 1,
      new Date(Date.UTC(year, month - 1, day, 12)),
      lastTx?.time,
      { period: sub.period, billingMonth: sub.billingMonth },
    );
    const amountUahMinor = getSubscriptionChargeUahMinor(sub, txs, fxRates);
    return {
      id: `sub-${sub.id}`,
      name: sub.name || null,
      amount,
      amountUahMinor,
      fxMissing: amount !== null && amountUahMinor === null,
      sign: "-",
      currency,
      daysLeft: localCalendarDaysBetween(dueDate, today),
      dueDate,
      dueDayKey: dayKeyOf(dueDate),
    };
  });

  const debtOutFlows = manualDebts
    .map((d) => ({ d, remaining: calcDebtRemaining(d, txs) }))
    .flatMap(({ d, remaining }): FinykFlow[] => {
      const dueDate = parseLocalDate(d.dueDate);
      if (!dueDate || !(remaining > 0)) return [];
      return [
        {
          id: `debt-${d.id}`,
          name: d.name || null,
          amount: remaining,
          amountUahMinor: Math.round(remaining * 100),
          fxMissing: false,
          sign: "-",
          currency: "₴",
          daysLeft: localCalendarDaysBetween(dueDate, today),
          dueDate,
          dueDayKey: dayKeyOf(dueDate),
        },
      ];
    });

  const debtInFlows = receivables
    .map((r) => ({ r, remaining: calcReceivableRemaining(r, txs) }))
    .flatMap(({ r, remaining }): FinykFlow[] => {
      const dueDate = parseLocalDate(r.dueDate);
      if (!dueDate || !(remaining > 0)) return [];
      return [
        {
          id: `recv-${r.id}`,
          name: r.name || null,
          amount: remaining,
          amountUahMinor: Math.round(remaining * 100),
          fxMissing: false,
          sign: "+",
          currency: "₴",
          daysLeft: localCalendarDaysBetween(dueDate, today),
          dueDate,
          dueDayKey: dayKeyOf(dueDate),
        },
      ];
    });

  return { subscriptionFlows, debtOutFlows, debtInFlows };
}

interface PlannedFlowLike {
  sign: string;
  daysLeft: number;
}

/**
 * Заплановані списання розкладу: підписки й погашення боргів, строк яких
 * ще не минув (`daysLeft >= 0`). «Мені винні» сюди не входять: це
 * надходження.
 *
 * AI-CONTEXT: одне джерело правди для трьох поверхонь (OD-26 Ф-4, П-4 (Б),
 * рішення founder-а 2026-11-18). Денна норма «Можна сьогодні» віднімає рівно
 * ці потоки в межах місяця, рядок «спишеться» на хабі показує їх за сьогодні
 * й завтра, push «завтра спишеться» (Ф-4 (б)) бере їх за завтрашній день.
 * Не копіюй фільтр поруч: інакше поверхні розійдуться.
 */
export function selectPlannedOutflows<
  S extends PlannedFlowLike,
  D extends PlannedFlowLike,
>(schedule: {
  subscriptionFlows: readonly S[];
  debtOutFlows: readonly D[];
}): ((S & { kind: "subscription" }) | (D & { kind: "debt" }))[] {
  return [
    ...schedule.subscriptionFlows.map((f) => ({
      ...f,
      kind: "subscription" as const,
    })),
    ...schedule.debtOutFlows.map((f) => ({ ...f, kind: "debt" as const })),
  ].filter((f) => f.sign === "-" && f.daysLeft >= 0);
}

/** Заплановане списання на конкретний день (вхід push «завтра спишеться»). */
export interface FinykDueCharge {
  /** `sub-<id>` або `debt-<id>`: частина ключа дедупу. */
  flowId: string;
  kind: "subscription" | "debt";
  /** `null`, коли назва порожня. */
  name: string | null;
  /** Копійки; `null`, коли суму підписки ще невідомо. */
  amountMinor: number | null;
  currency: string;
  dueDayKey: string;
}

export interface SelectFinykChargesDueOnInput extends FinykFlowScheduleInput {
  /** `YYYY-MM-DD`: день, про списання в який питаємо. */
  dueDayKey: string;
}

/**
 * Що спишеться в день `dueDayKey`. Порядок: більша сума першою, невідома
 * сума в кінці. Порожній список, коли нічого не заплановано.
 */
export function selectFinykChargesDueOn({
  dueDayKey,
  ...input
}: SelectFinykChargesDueOnInput): FinykDueCharge[] {
  return selectPlannedOutflows(buildFinykFlowSchedule(input))
    .filter((f) => f.dueDayKey === dueDayKey)
    .map((f): FinykDueCharge => ({
      flowId: f.id,
      kind: f.kind,
      name: f.name,
      amountMinor:
        typeof f.amount === "number" ? Math.round(f.amount * 100) : null,
      currency: f.currency,
      dueDayKey: f.dueDayKey,
    }))
    .sort((a, b) => (b.amountMinor ?? -1) - (a.amountMinor ?? -1));
}

/** Наступний календарний день для ключа `YYYY-MM-DD` (без поясу). */
export function nextDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + 1));
  return next.toISOString().slice(0, 10);
}

/** Ключ дедупу `push_reminder_log` для push «завтра спишеться». */
export function finykDueDedupKey(flowId: string, dueDayKey: string): string {
  return `finyk_due_${flowId}_${dueDayKey}`;
}
