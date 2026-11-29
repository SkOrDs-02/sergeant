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
 * Памʼять модуля, не сховище: чернетка живе до перезавантаження вкладки
 * (рішення задачі W1). Це окремий шар від `useManualExpenseLockDraft`, який
 * переживає замок застосунку через sessionStorage. Режиму редагування
 * наявного запису чернетка не стосується.
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useLatestRef } from "@shared/hooks/useLatestRef";
import { getFormDraftUserKey } from "@shared/lib/storage/formDrafts";
import { toKyivISODate } from "@sergeant/shared";
import { addTxTag, type TagSummary } from "@sergeant/finyk-domain/domain/tags";
import type { ManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";
import type { ManualAccount } from "./ManualExpenseAccountSection";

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
}

/** Чернетка памʼяті модуля привʼязана до користувача, що її ввів. */
let stored: { owner: string; draft: ManualExpenseSessionDraft } | null = null;

/** Чернетка, що чекає наступного відкриття форми додавання (не стирає її). */
export function peekManualExpenseSessionDraft(): ManualExpenseSessionDraft | null {
  if (!stored || stored.owner !== getFormDraftUserKey()) return null;
  return stored.draft;
}

/** «Очистити» і після збереження: забути чернетку. */
export function clearManualExpenseSessionDraft(): void {
  stored = null;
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
): { markSaved: () => void } {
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
      draftTags,
      pendingTag,
      knownTags,
      baseline,
    ],
  );
  const keep =
    !!baseline && (!!baseline.keepWhenClean || !!baseline.neverWrite);
  const latest = useLatestRef({ snapshot, keep });
  const savedRef = useRef(false);
  const unmountingRef = useRef(false);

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
    return () => {
      // `latest.current` ще тримає останній стан відкритої форми.
      if (unmountingRef.current) return;
      if (savedRef.current) {
        stored = null;
        return;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps -- читаємо ref саме в cleanup: потрібен останній стан відкритої форми, а не знімок на момент монтування ефекту
      const { snapshot: next, keep: keepWhenClean } = latest.current;
      // Нічого не змінено відносно prefill-у / чернетки замку: стара чернетка
      // сесії лишається цілою.
      if (next === null && keepWhenClean) return;
      stored = next ? { owner: getFormDraftUserKey(), draft: next } : null;
    };
  }, [open, isEditing, latest]);

  const markSaved = useCallback(() => {
    savedRef.current = true;
    stored = null;
  }, []);

  return { markSaved };
}
