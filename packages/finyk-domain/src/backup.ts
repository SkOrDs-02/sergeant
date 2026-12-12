/**
 * Finyk — pure backup / sync payload helpers.
 *
 * Extracted from `apps/web/src/modules/finyk/lib/finykBackup.ts` so
 * both `apps/web` and `apps/mobile` can share the normalize + version
 * logic. The storage-bound helpers (`readFinykBackupFromStorage`,
 * `persistFinykNormalizedToStorage`) stay on the platform side — they
 * wrap `readJSON` / `writeJSON` from the local storage adapter.
 *
 * Everything here is DOM-free: no `localStorage`, no `window`,
 * no React. Safe to import from tests and from the mobile app.
 */

import { sanitizeCashOnHand } from "./domain/cashOnHand.js";
import { isUnsafeMapKey, sanitizeTxSplitsMap } from "./lib/transactions.js";
import { FINYK_BACKUP_STORAGE_KEYS } from "./storageKeys.js";

/** Версія формату експорту JSON (бекап). */
export const FINYK_BACKUP_VERSION = 3;

/** Текст відмови для файлу з версією, новішою за {@link FINYK_BACKUP_VERSION}. */
export const FINYK_BACKUP_NEWER_VERSION_MESSAGE =
  "Файл з новішої версії застосунку, онови сторінку";

/**
 * Default monthly-plan payload used when a backup doesn't carry one.
 * Mirrors the web default used across FinykApp / Budgets.
 */
export const DEFAULT_FINYK_MONTHLY_PLAN = {
  income: "",
  expense: "",
  savings: "",
} as const;

/**
 * Shape of the JSON backup written/read by Finyk. Fields are
 * intentionally loose — the backup covers untyped legacy persisted
 * data. Tighten only with a version bump + migration.
 */
export interface FinykBackup {
  version?: number;
  budgets?: unknown[];
  subscriptions?: unknown[];
  /** Ручні операції. Див. `FINYK_BACKUP_STORAGE_KEYS.manualExpenses`. */
  manualExpenses?: unknown[];
  manualAssets?: unknown[];
  manualDebts?: unknown[];
  receivables?: unknown[];
  hiddenAccounts?: unknown[];
  hiddenTxIds?: unknown[];
  excludedStatTxIds?: unknown[];
  monthlyPlan?: Record<string, unknown>;
  txCategories?: Record<string, unknown>;
  txSplits?: Record<string, unknown>;
  /**
   * Нотатки до банківських операцій (`txId → текст`, лише LS пристрою).
   * Необовʼязкове поле: старі файли його не мають.
   */
  txNotes?: Record<string, string>;
  /** Теги операцій (`txId → string[]`, спека finyk-analytics-v3 Р6). */
  txTags?: Record<string, string[]>;
  monoDebtLinkedTxIds?: Record<string, unknown>;
  networthHistory?: unknown[];
  customCategories?: unknown[];
  dismissedRecurring?: unknown[];
  /**
   * Правила «Завжди так для цього магазину» (`MerchantRule[]`, 2026-10-01).
   * Необовʼязкове поле: старі файли його не мають і лишають правила на
   * пристрої як є.
   */
  merchantRules?: unknown[];
  /**
   * «Готівка на руках» (`CashOnHandState`, ADR-0076). Необовʼязкове поле:
   * файл без нього лишає рахунок на пристрої як є.
   */
  cashOnHand?: Record<string, unknown>;
}

/**
 * Re-export of the backup-field → storage-key map. Kept here so
 * consumers that import from `@sergeant/finyk-domain/backup` get the
 * full picture in one namespace.
 */
export const FINYK_FIELD_TO_STORAGE_KEY = FINYK_BACKUP_STORAGE_KEYS;

function needArr(v: unknown, name: string): unknown[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new Error(`Поле «${name}» має бути масивом`);
  return v;
}

function needObj(
  v: unknown,
  name: string,
): Record<string, unknown> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v))
    throw new Error(`Поле «${name}» має бути обʼєктом`);
  return v as Record<string, unknown>;
}

/**
 * Скінченне число або числовий рядок → число; інакше `null`. Десяткова кома
 * («150,50») читається як крапка, лише коли крапки в рядку немає.
 */
function finiteNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const t = v.trim();
    const n = Number(t.includes(".") ? t : t.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Звіт про точкові виправлення/відкидання вкладених значень. Ключі:
 * `manualExpenses`, `budgets`, `subscriptions`, `monthlyPlan`, `txCategories`,
 * `txSplits`, `cashOnHand` (рахунок записів або ключів).
 */
export interface FinykBackupReport {
  /** Відкинуте повністю (запис, ключ мапи, поле `cashOnHand`). */
  dropped: Record<string, number>;
  /** Запис лишився, але значення поля виправлено або прибрано. */
  fixed: Record<string, number>;
}

function bump(m: Record<string, number>, k: string): void {
  m[k] = (m[k] ?? 0) + 1;
}

/**
 * Копія мапи без небезпечних ключів (`__proto__`, `constructor`,
 * `prototype`): `JSON.parse` створює `__proto__` власним ключем, і присвоєння
 * `out["__proto__"] = …` у наївному копіюванні підмінило б прототип.
 */
function safeMapEntries(
  src: Record<string, unknown>,
): Array<[string, unknown]> {
  return Object.entries(src).filter(([k]) => !isUnsafeMapKey(k));
}

/**
 * Числові поля вкладених записів (аудит 2026-11-29): `limit` бюджету,
 * `amount` ручної операції, `billingDay` підписки. Поблажливо до окремих
 * значень (старі записи читаються зі SQLite як непрозорі блоби): сміття не
 * кидає, а виправляється або відкидається точково, див. `report`.
 */
function normalizeNestedNumbers(
  field: string,
  items: unknown[],
  report: FinykBackupReport,
): unknown[] {
  if (field === "budgets") {
    return items.map((row) => {
      const r = row as Record<string, unknown>;
      if (r["limit"] === undefined) return row;
      const n = finiteNumber(r["limit"]);
      if (n !== null && n >= 0) {
        return n === r["limit"] ? row : { ...r, limit: n };
      }
      bump(report.fixed, "budgets");
      const { limit: _drop, ...rest } = r;
      void _drop;
      return r["type"] === "goal" ? rest : { ...rest, limit: 0 };
    });
  }
  if (field === "manualExpenses") {
    const out: unknown[] = [];
    for (const row of items) {
      const r = row as Record<string, unknown>;
      if (r["amount"] === undefined) {
        out.push(row);
        continue;
      }
      const n = finiteNumber(r["amount"]);
      if (n === null) {
        bump(report.dropped, "manualExpenses");
        continue;
      }
      out.push(n === r["amount"] ? row : { ...r, amount: n });
    }
    return out;
  }
  if (field === "subscriptions") {
    return items.map((row) => {
      const r = row as Record<string, unknown>;
      if (r["billingDay"] === undefined) return row;
      const n = finiteNumber(r["billingDay"]);
      const day = n === null ? null : Math.floor(n);
      if (day !== null && day >= 1 && day <= 31) {
        return day === r["billingDay"] ? row : { ...r, billingDay: day };
      }
      bump(report.fixed, "subscriptions");
      const { billingDay: _drop, ...rest } = r;
      void _drop;
      return rest;
    });
  }
  return items;
}

/** Поля-масиви, де кожен елемент це рядок-id. */
const STRING_ITEM_FIELDS: ReadonlySet<string> = new Set([
  "hiddenAccounts",
  "hiddenTxIds",
  "excludedStatTxIds",
]);

/**
 * Типи елементів масивів до запису (аудит 2026-10-01, data-34). Нижче за
 * течією `blobsFromArray` / `idsFromArray` мовчки відкидають усе, що не
 * схоже на рядок із рядковим `id`, тож без цієї перевірки зіпсований елемент
 * зникав би з відновлених даних без жодної помилки.
 */
function checkArrayItems(field: string, items: unknown[]): void {
  const bad = new Error(`Некоректний запис у «${field}»`);
  if (STRING_ITEM_FIELDS.has(field)) {
    if (items.some((t) => typeof t !== "string" || t.length === 0)) throw bad;
    return;
  }
  if (field === "merchantRules") {
    // Правила мерчантів чистить власний санітайзер; тут лише форма елемента.
    if (items.some((r) => !r || typeof r !== "object" || Array.isArray(r))) {
      throw bad;
    }
    return;
  }
  for (const row of items) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      typeof (row as { id?: unknown }).id !== "string" ||
      (row as { id: string }).id.length === 0
    ) {
      throw bad;
    }
  }
}

/**
 * Перевіряє та нормалізує обʼєкт бекапу для застосування в сховище.
 * Підтримує version 1 (без категорій/сплітів), 2 (повний набір) і 3 (поточна,
 * {@link FINYK_BACKUP_VERSION}: + нотатки, теги, правила мерчантів, готівка).
 */
export function normalizeFinykBackup(parsed: unknown): FinykBackup {
  return normalizeFinykBackupWithReport(parsed).backup;
}

/**
 * Те саме, що {@link normalizeFinykBackup}, але разом зі звітом про те, що
 * довелося виправити чи відкинути. Форма верхнього рівня перевіряється суворо
 * (кидає), невалідні вкладені значення чистяться точково.
 */
export function normalizeFinykBackupWithReport(parsed: unknown): {
  backup: FinykBackup;
  report: FinykBackupReport;
} {
  const report: FinykBackupReport = { dropped: {}, fixed: {} };
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Файл має містити JSON-обʼєкт");
  }
  const obj = parsed as Record<string, unknown>;
  if (Object.keys(obj).length === 0) {
    throw new Error("Порожній обʼєкт у файлі");
  }

  // За замовчуванням 1 лише для ВІДСУТНЬОГО поля: `"4"` чи `null` у файлі -
  // невідома версія, а не мовчазне читання за схемою v1.
  const version = obj["version"] === undefined ? 1 : obj["version"];
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    version < 1
  ) {
    throw new Error("Невідома версія бекапу");
  }
  // Файл новішої версії читати «по-старому» не можна: невідомі поля мовчки
  // втратяться (аудит 2026-10-01, data-34). Відхиляємо до будь-якого запису.
  if (version > FINYK_BACKUP_VERSION) {
    throw new Error(FINYK_BACKUP_NEWER_VERSION_MESSAGE);
  }

  const out: FinykBackup = {};

  const ARRAY_FIELDS = [
    "budgets",
    "subscriptions",
    "manualExpenses",
    "manualAssets",
    "manualDebts",
    "receivables",
    "hiddenAccounts",
    "hiddenTxIds",
    "excludedStatTxIds",
    "merchantRules",
  ] as const;
  for (const field of ARRAY_FIELDS) {
    const v = needArr(obj[field], field);
    if (v) {
      checkArrayItems(field, v);
      out[field] = normalizeNestedNumbers(field, v, report);
    }
  }

  const cash = needObj(obj["cashOnHand"], "cashOnHand");
  if (cash) {
    // Той самий санітайзер, що читає сховище: форма, яку він відкине на
    // читанні, не має потрапляти в бекап «тихо».
    const state = sanitizeCashOnHand(cash);
    if (state) out.cashOnHand = state as unknown as Record<string, unknown>;
    else bump(report.dropped, "cashOnHand");
  }

  if (obj["monthlyPlan"] !== undefined && obj["monthlyPlan"] !== null) {
    if (
      typeof obj["monthlyPlan"] !== "object" ||
      Array.isArray(obj["monthlyPlan"])
    ) {
      throw new Error("Поле «monthlyPlan» має бути обʼєктом");
    }
    const plan: Record<string, unknown> = {};
    for (const [k, v] of safeMapEntries(
      obj["monthlyPlan"] as Record<string, unknown>,
    )) {
      // Суми плану - рядок (поле вводу) або число; null/обʼєкт/NaN → порожній
      // рядок, як у `DEFAULT_FINYK_MONTHLY_PLAN`.
      if (typeof v === "string" || finiteNumber(v) !== null) {
        plan[k] = typeof v === "string" ? v : finiteNumber(v);
      } else {
        plan[k] = "";
        bump(report.fixed, "monthlyPlan");
      }
    }
    out.monthlyPlan = plan;
  }

  const OBJECT_FIELDS = [
    "txCategories",
    "txSplits",
    "monoDebtLinkedTxIds",
  ] as const;
  for (const field of OBJECT_FIELDS) {
    const v = needObj(obj[field], field);
    if (!v) continue;
    if (field === "txSplits") {
      const arrays: Record<string, unknown> = {};
      for (const [k, list] of safeMapEntries(v)) {
        if (Array.isArray(list)) arrays[k] = list;
        else bump(report.dropped, "txSplits");
      }
      out.txSplits = sanitizeTxSplitsMap(arrays);
      continue;
    }
    const clean: Record<string, unknown> = {};
    for (const [k, value] of safeMapEntries(v)) {
      if (field === "txCategories" && typeof value !== "string") {
        bump(report.dropped, "txCategories");
        continue;
      }
      clean[k] = value;
    }
    out[field] = clean;
  }

  const notes = needObj(obj["txNotes"], "txNotes");
  if (notes) {
    const clean: Record<string, string> = {};
    for (const [k, note] of safeMapEntries(notes)) {
      if (typeof note !== "string") {
        throw new Error("Некоректний запис у txNotes");
      }
      clean[k] = note;
    }
    out.txNotes = clean;
  }

  const tags = needObj(obj["txTags"], "txTags");
  if (tags) {
    const clean: Record<string, string[]> = {};
    for (const [k, list] of safeMapEntries(tags)) {
      if (!Array.isArray(list) || list.some((t) => typeof t !== "string")) {
        throw new Error("Некоректний запис у txTags");
      }
      clean[k] = list as string[];
    }
    out.txTags = clean;
  }

  if (obj["networthHistory"] !== undefined && obj["networthHistory"] !== null) {
    const nh = needArr(obj["networthHistory"], "networthHistory");
    if (nh) {
      for (const row of nh) {
        if (
          !row ||
          typeof row !== "object" ||
          typeof (row as { month?: unknown }).month !== "string"
        ) {
          throw new Error("Некоректний запис у networthHistory");
        }
      }
      out.networthHistory = nh;
    }
  }

  const cc = needArr(obj["customCategories"], "customCategories");
  if (cc) {
    for (const row of cc) {
      const rec = row as { id?: unknown; label?: unknown } | null;
      if (
        !rec ||
        typeof rec !== "object" ||
        typeof rec.id !== "string" ||
        typeof rec.label !== "string"
      ) {
        throw new Error("Некоректний запис у customCategories");
      }
    }
    out.customCategories = cc;
  }

  const dr = needArr(obj["dismissedRecurring"], "dismissedRecurring");
  if (dr) {
    for (const item of dr) {
      if (typeof item !== "string") {
        throw new Error("Некоректний запис у dismissedRecurring");
      }
    }
    out.dismissedRecurring = dr;
  }

  if (Object.keys(out).length === 0) {
    throw new Error(
      "У файлі немає даних для імпорту (очікуйте поля бекапу ФІНІК)",
    );
  }

  return { backup: out, report };
}
