/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чернетка ручної витрати в памʼяті сесії: закриття аркуша з введеними
 * даними (Esc, скрим, «Скасувати», хрестик, «назад», свайп, закриття
 * батьком) більше не стирає їх мовчки. Усі шляхи закриття сходяться в
 * `open: true → false`, тож чернетку знімає cleanup ефекту, а не обробники
 * окремих кнопок.
 *
 * Чернетка живе в `localStorage` пристрою (durable-хелпери, ключ
 * {@link MANUAL_EXPENSE_DRAFT_KEY}) і переживає повне перезавантаження: під час
 * набору пишеться з debounce, при закритті фіксується. Конверт привʼязаний до
 * користувача (`owner`), живе до 24 год; зіпсоване й прострочене видаляється.
 * Це окремий шар від `useManualExpenseLockDraft`, який переживає замок
 * застосунку через sessionStorage. Режиму редагування чернетка не стосується.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useLatestRef } from "@shared/hooks/useLatestRef";
import { getFormDraftUserKey } from "@shared/lib/storage/formDrafts";
import {
  safeReadStringLSDurable,
  safeRemoveLSDurable,
  safeWriteLSDurable,
} from "@shared/lib/storage/storage";
import { toKyivISODate } from "@sergeant/shared";
import { addTxTag, type TagSummary } from "@sergeant/finyk-domain/domain/tags";
import type { ManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";
import type { ManualAccount } from "./ManualExpenseAccountSection";
import { OWN_RATE, UAH_FIELDS } from "./manualExpenseForm";

export interface ManualExpenseSessionDraft {
  description: string;
  amount: string;
  category: string;
  date: string;
  /** Дата була «сьогодні» на момент введення: при відновленні береться поточне «сьогодні». */
  dateIsToday: boolean;
  kind: ManualExpenseKind;
  account: ManualAccount;
  tags: readonly string[];
  /** Валюта й курс; відсутні в чернетках до 2026-12-25 (гривня). */
  currency?: string;
  rate?: string;
  rateOn?: string;
}

/** Поля валюти з чернетки (сесії чи замку); стара чернетка гривнева. */
export function draftFxFields(
  d: Pick<ManualExpenseSessionDraft, "currency" | "rate" | "rateOn">,
): { currency: string; rate: string; rateOn: string } {
  return {
    currency: d.currency ?? UAH_FIELDS.currency,
    rate: d.rate ?? UAH_FIELDS.rate,
    rateOn: d.rateOn ?? UAH_FIELDS.rateOn,
  };
}

/**
 * Ключ чернетки на пристрої. Не в `STORAGE_KEYS`, щоб не потрапити до списку
 * синку (чернетка не синхронізується); префікс `finyk_` покриває чистка при
 * виході з акаунта (`purgeAppOwnedLocalStorage`).
 */
export const MANUAL_EXPENSE_DRAFT_KEY = "finyk_manual_expense_draft_v1";
/** Чернетка старша за добу відкидається мовчки. */
export const MANUAL_EXPENSE_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Затримка запису під час набору, мс. */
export const MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS = 400;

/** Конверт у сховищі: чернетка привʼязана до користувача, що її ввів. */
interface DraftEnvelope {
  v: 1;
  owner: string;
  savedAt: number;
  /** Ревізія запису: нова на кожен запис, щоб вкладка бачила, що чернетку змінили чи стерли. */
  rev?: string;
  draft: ManualExpenseSessionDraft;
}

function isString(x: unknown): x is string {
  return typeof x === "string";
}

function isValidDraft(d: unknown): d is ManualExpenseSessionDraft {
  if (!d || typeof d !== "object") return false;
  const r = d as Partial<Record<keyof ManualExpenseSessionDraft, unknown>>;
  return (
    isString(r.description) &&
    isString(r.amount) &&
    isString(r.category) &&
    isString(r.date) &&
    typeof r.dateIsToday === "boolean" &&
    (r.kind === "expense" || r.kind === "income") &&
    (r.account === null || r.account === "cash") &&
    Array.isArray(r.tags) &&
    r.tags.every(isString) &&
    [r.currency, r.rate, r.rateOn].every((x) => x === undefined || isString(x))
  );
}

function newRev(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

/** @returns ревізія записаного конверта (нова на кожен запис). */
function persistDraft(draft: ManualExpenseSessionDraft): string {
  const rev = newRev();
  const envelope: DraftEnvelope = {
    v: 1,
    owner: getFormDraftUserKey(),
    savedAt: Date.now(),
    rev,
    draft,
  };
  // Durable: синхронне дзеркало в localStorage, щоб жорсткий reload одразу
  // після набору не втратив запис (гонка з write-back у SQLite).
  safeWriteLSDurable(MANUAL_EXPENSE_DRAFT_KEY, envelope);
  return rev;
}

/** Ревізія конверта в сховищі без побічних ефектів; `null` — нема/не читається. */
function readStoredRev(): string | null {
  const rawText = safeReadStringLSDurable(MANUAL_EXPENSE_DRAFT_KEY);
  if (rawText === null) return null;
  try {
    const e = JSON.parse(rawText) as Partial<DraftEnvelope> | null;
    if (!e || typeof e !== "object") return null;
    return revOf(e);
  } catch {
    return null;
  }
}

function revOf(e: Partial<DraftEnvelope>): string | null {
  if (isString(e.rev)) return e.rev;
  return typeof e.savedAt === "number" ? `legacy:${e.savedAt}` : null;
}

/** Зміст чернетки без службових полів: для «людина щось змінила після відновлення». */
export function manualExpenseDraftContentKey(
  d: Omit<ManualExpenseSessionDraft, "dateIsToday">,
): string {
  return JSON.stringify([
    d.description,
    d.amount,
    d.category,
    d.date,
    d.kind,
    d.account,
    d.tags,
    // Курс НБУ підтягується сам і вводом людини не є.
    ...(d.currency && d.currency !== UAH_FIELDS.currency
      ? [d.currency, d.rateOn === OWN_RATE ? d.rate : ""]
      : []),
  ]);
}

/**
 * Чернетка, що чекає наступного відкриття форми додавання (не стирає її).
 * Чужа, прострочена чи зіпсована чернетка не віддається; прострочену й
 * зіпсовану видаляємо.
 */
export function peekManualExpenseSessionDraft(): ManualExpenseSessionDraft | null {
  return peekManualExpenseSessionDraftWithRev()?.draft ?? null;
}

/** Те саме, що {@link peekManualExpenseSessionDraft}, плюс ревізія конверта. */
export function peekManualExpenseSessionDraftWithRev(): {
  draft: ManualExpenseSessionDraft;
  rev: string;
} | null {
  const rawText = safeReadStringLSDurable(MANUAL_EXPENSE_DRAFT_KEY);
  if (rawText === null) return null;
  let e: Partial<DraftEnvelope> | null;
  try {
    e = JSON.parse(rawText) as Partial<DraftEnvelope> | null;
  } catch {
    safeRemoveLSDurable(MANUAL_EXPENSE_DRAFT_KEY);
    return null;
  }
  if (
    !e ||
    typeof e !== "object" ||
    e.v !== 1 ||
    !isString(e.owner) ||
    typeof e.savedAt !== "number" ||
    !Number.isFinite(e.savedAt) ||
    !isValidDraft(e.draft)
  ) {
    safeRemoveLSDurable(MANUAL_EXPENSE_DRAFT_KEY);
    return null;
  }
  const age = Date.now() - e.savedAt;
  if (age > MANUAL_EXPENSE_DRAFT_MAX_AGE_MS || age < -60_000) {
    safeRemoveLSDurable(MANUAL_EXPENSE_DRAFT_KEY);
    return null;
  }
  if (e.owner !== getFormDraftUserKey()) return null;
  return { draft: e.draft, rev: revOf(e) ?? `legacy:${e.savedAt}` };
}

/** «Очистити» і після збереження: забути чернетку. */
export function clearManualExpenseSessionDraft(): void {
  safeRemoveLSDurable(MANUAL_EXPENSE_DRAFT_KEY);
}

/** Стан «чистої» форми, від якого рахується «брудність» (разом із prefill-ом). */
export interface ManualExpenseDraftBaseline {
  description: string;
  amount: string;
  category: string;
  date: string;
  tags: readonly string[];
  account: ManualAccount;
  /** Сесія з prefill-ом: поки людина нічого не змінила, чернетку не чіпаємо. */
  keepWhenClean?: boolean;
  /** Форму заповнила чернетка замку: чернетку сесії не пишемо взагалі. */
  neverWrite?: boolean;
  /**
   * Форму відновила чернетка сесії з цією ревізією. Запис і стирання чернетки
   * без змін після відновлення дозволені, лише поки в сховищі та сама
   * ревізія: інакше її вже зберегла (стерла) інша вкладка.
   */
  restoredRev?: string;
  /** {@link manualExpenseDraftContentKey} відновленої чернетки. */
  restoredKey?: string;
}

const EMPTY_BASELINE: ManualExpenseDraftBaseline = {
  description: "",
  amount: "",
  category: "",
  date: "",
  tags: [],
  account: null,
};

/** Поточний стан форми, з якого рахується «брудність» і знімок. */
export interface ManualExpenseSessionDraftInput {
  description: string;
  amount: string;
  category: string;
  date: string;
  kind: ManualExpenseKind;
  account: ManualAccount;
  draftTags: readonly string[];
  /** Без полів валюти форма гривнева. */
  currency?: string;
  rate?: string;
  rateOn?: string;
  /** Набраний, але не доданий текст тегу. */
  pendingTag: string;
  knownTags: readonly TagSummary[] | undefined;
  /** `null` — форма ще не ініціалізована. */
  baseline: ManualExpenseDraftBaseline | null;
}

/**
 * «Брудна» форма: щось відрізняється від `baseline` (разом з усім, що підставив
 * prefill). Порожня категорія (щойно перемкнули тип) зміною не вважається.
 */
function isDirty(v: ManualExpenseSessionDraftInput): boolean {
  const b = v.baseline ?? EMPTY_BASELINE;
  if (b.neverWrite) return false;
  return (
    v.description.trim() !== b.description.trim() ||
    v.amount.trim() !== b.amount.trim() ||
    v.draftTags.length !== b.tags.length ||
    v.draftTags.some((t, i) => t !== b.tags[i]) ||
    v.pendingTag.trim() !== "" ||
    (v.baseline !== null &&
      ((v.category !== "" && v.category !== b.category) ||
        v.date !== b.date ||
        v.account !== b.account))
  );
}

/**
 * @returns `markSaved` — викликати перед закриттям після успішного
 *   збереження, щоб закриття не повернуло щойно збережене як чернетку.
 */
export function useManualExpenseSessionDraft(
  open: boolean,
  isEditing: boolean,
  input: ManualExpenseSessionDraftInput,
): {
  markSaved: () => void;
  getGuardRev: () => string | null;
  getGuardKey: () => string | null;
} {
  const {
    description,
    amount,
    category,
    date,
    kind,
    account,
    draftTags,
    pendingTag,
    knownTags,
    baseline,
  } = input;
  const { currency, rate, rateOn } = draftFxFields(input);
  const snapshot = useMemo<ManualExpenseSessionDraft | null>(
    () =>
      open &&
      !isEditing &&
      isDirty({
        description,
        amount,
        category,
        date,
        kind,
        account,
        draftTags,
        pendingTag,
        knownTags,
        baseline,
      })
        ? {
            description,
            amount,
            category,
            date,
            dateIsToday: date === toKyivISODate(),
            kind,
            account,
            currency,
            rate,
            rateOn,
            tags: addTxTag(draftTags, pendingTag, knownTags ?? []),
          }
        : null,
    [
      open,
      isEditing,
      description,
      amount,
      category,
      date,
      kind,
      account,
      currency,
      rate,
      rateOn,
      draftTags,
      pendingTag,
      knownTags,
      baseline,
    ],
  );
  const keep =
    !!baseline && (!!baseline.keepWhenClean || !!baseline.neverWrite);
  const latest = useLatestRef({ snapshot, keep, baseline });
  const savedRef = useRef(false);
  const unmountingRef = useRef(false);
  /** Ревізія, яку записала ця форма (після неї охорону ревізій знято). */
  const ownRevRef = useRef<string | null>(null);
  /** Зміст, який форма записала під `ownRevRef` (для чернетки замку). */
  const ownKeyRef = useRef<string | null>(null);

  // Охорона від запису «застарілої» чернетки: форма відновила чернетку, а
  // інша вкладка її вже зберегла чи стерла (або замінила). Без змін після
  // відновлення пишемо лише поки в сховищі та сама ревізія.
  const mayWrite = useCallback(
    (
      snap: ManualExpenseSessionDraft,
      b: ManualExpenseDraftBaseline | null,
    ): boolean => {
      const expected = b?.restoredRev;
      if (expected === undefined || ownRevRef.current !== null) return true;
      if (readStoredRev() === expected) return true;
      return manualExpenseDraftContentKey(snap) !== b?.restoredKey;
    },
    [],
  );
  const write = useCallback(
    (snap: ManualExpenseSessionDraft, b: ManualExpenseDraftBaseline | null) => {
      if (!mayWrite(snap, b)) return;
      ownRevRef.current = persistDraft(snap);
      ownKeyRef.current = manualExpenseDraftContentKey(snap);
    },
    [mayWrite],
  );

  // Запис під час набору, з debounce: чернетка переживає перезавантаження
  // посеред відкритого аркуша. Лише в ефекті (не в рендері); `null`-знімок
  // нічого не стирає (стирання — при закритті, «Очистити» чи збереженні), бо
  // до ініціалізації форми знімок теж `null`, а стара чернетка ще чекає на
  // відновлення.
  useEffect(() => {
    if (!snapshot) return undefined;
    const timer = setTimeout(() => {
      if (savedRef.current) return;
      write(snapshot, latest.current.baseline);
    }, MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [snapshot, write, latest]);

  // Розмонтування посеред відкритого аркуша (перехід, замок) чернеткою сесії не
  // є: цей cleanup стоїть перед основним і лише піднімає прапорець.
  useLayoutEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
    };
  }, []);

  // Layout-ефект навмисно: усі layout-cleanup-и коміту йдуть ДО layout-create-ів
  // (там `useLatestRef` пише новий стан), тоді як passive-cleanup бачив би вже
  // «закритий» `null`.
  useLayoutEffect(() => {
    if (!open || isEditing) return undefined;
    savedRef.current = false;
    ownRevRef.current = null;
    ownKeyRef.current = null;
    return () => {
      // `latest.current` ще тримає останній стан відкритої форми.
      // eslint-disable-next-line react-hooks/exhaustive-deps -- читаємо ref саме в cleanup: потрібен останній стан відкритої форми, а не знімок на момент монтування ефекту
      const last = latest.current;
      const { snapshot: next, keep: keepWhenClean, baseline: b } = last;
      // Розмонтування (не закриття) сховище не чіпає: під замком чернетку
      // веде `useManualExpenseLockDraft`.
      if (unmountingRef.current) return;
      if (savedRef.current) {
        clearManualExpenseSessionDraft();
        return;
      }
      // Нічого не змінено відносно prefill-у / чернетки замку: стара чернетка
      // сесії лишається цілою.
      if (next === null && keepWhenClean) return;
      if (next) {
        write(next, b);
        return;
      }
      // Людина стерла все, що відновила: прибираємо СВОЮ чернетку, але не
      // ту, яку тим часом записала інша вкладка.
      const stored = readStoredRev();
      if (
        b?.restoredRev === undefined ||
        ownRevRef.current !== null ||
        stored === null ||
        stored === b.restoredRev
      )
        clearManualExpenseSessionDraft();
    };
  }, [open, isEditing, latest, write]);

  const markSaved = useCallback(() => {
    savedRef.current = true;
    clearManualExpenseSessionDraft();
  }, []);

  /**
   * Ревізія, за якою охороняється ця форма: власний останній запис або та, що
   * форму відновила. `null` — чернетки сесії форма ніколи не мала. Її кладе в
   * чернетку замку `useManualExpenseLockDraft`, щоб форма, повернута з замку
   * вже після того, як інша вкладка зберегла витрату, не воскресила чернетку.
   */
  const getGuardRev = useCallback(
    (): string | null =>
      ownRevRef.current ?? latest.current.baseline?.restoredRev ?? null,
    [latest],
  );

  /**
   * Зміст, який форма востаннє записала в сховище чи відновила з нього під
   * ревізією {@link getGuardRev}. Чернетка замку несе його поруч із ревізією:
   * ввід, що не встиг до debounce, відрізняється від нього й тому вважається
   * новим після повернення з замку.
   */
  const getGuardKey = useCallback(
    (): string | null =>
      ownRevRef.current !== null
        ? ownKeyRef.current
        : (latest.current.baseline?.restoredKey ?? null),
    [latest],
  );

  return { markSaved, getGuardRev, getGuardKey };
}
