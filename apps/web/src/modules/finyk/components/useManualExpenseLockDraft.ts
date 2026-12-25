import { useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { useLockDraft } from "@shared/hooks/useLockDraft";
import { FORM_DRAFT_IDS } from "@shared/lib/storage/formDrafts";
import type { ManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";
import type { ManualAccount } from "./ManualExpenseAccountSection";
import { draftFxFields } from "./useManualExpenseSessionDraft";

/**
 * Чернетка ручної витрати під замком застосунку (sec-13, priv-15, рішення
 * власника 2026-10-22). Механізм: `@shared/lib/storage/formDrafts`. Зберігається
 * лише нова витрата з введеним описом чи сумою; редагування запису береться з
 * журналу, а не з чернетки.
 */
export interface ManualExpenseLockDraft {
  description: string;
  amount: string;
  category: string;
  date: string;
  kind: ManualExpenseKind;
  account: ManualAccount;
  tags: readonly string[];
  currency?: string;
  rate?: string;
  rateOn?: string;
  /**
   * Ревізія сесійної чернетки, за якою охоронялась форма в момент блокування:
   * рядок, або `null` — чернетки сесії форма не мала. Відсутнє в старих записах.
   */
  sessionRev?: string | null | undefined;
  /**
   * Зміст форми (`manualExpenseDraftContentKey`), який збігався зі сховищем під
   * `sessionRev`: останнє записане чи відновлене. Відсутнє в старих записах.
   */
  sessionKey?: string | null | undefined;
}

interface Options {
  values: Omit<ManualExpenseLockDraft, "sessionRev" | "sessionKey">;
  /** Поточна охоронна ревізія форми (читається в момент знімка). */
  getSessionRev?: () => string | null;
  /** Зміст, записаний під цією ревізією (див. `sessionKey`). */
  getSessionKey?: () => string | null;
  restore: {
    reset: (v: {
      description: string;
      amount: string;
      category: string;
      date: string;
      currency: string;
      rate: string;
      rateOn: string;
    }) => void;
    setKind: (v: ManualExpenseKind) => void;
    setAccount: (v: ManualAccount) => void;
    setDraftTags: Dispatch<SetStateAction<readonly string[]>>;
    /**
     * Форму заповнила чернетка замку. Дістає відновлені значення, щоб сесійна
     * чернетка не писала їх назад без нового вводу людини.
     */
    onRestored?: (restored: ManualExpenseLockDraft) => void;
  };
}

export function useManualExpenseLockDraft(
  enabled: boolean,
  open: boolean,
  isEditing: boolean,
  { values, restore, getSessionRev, getSessionKey }: Options,
): void {
  const { description, amount, category, date, kind, account, tags } = values;
  const { currency, rate, rateOn } = draftFxFields(values);
  const dirty = description.trim() !== "" || amount !== "";
  const snapshot = useMemo<ManualExpenseLockDraft | null>(
    () =>
      open && !isEditing && dirty
        ? {
            description,
            amount,
            category,
            date,
            kind,
            account,
            tags,
            currency,
            rate,
            rateOn,
            // Лінивий геттер: знімок читається у момент віддачі бази іншій
            // вкладці чи розмонтування, а ревізія змінюється без рендеру.
            get sessionRev() {
              return getSessionRev ? getSessionRev() : undefined;
            },
            get sessionKey() {
              return getSessionKey ? getSessionKey() : undefined;
            },
          }
        : null,
    [
      getSessionRev,
      getSessionKey,
      open,
      isEditing,
      dirty,
      description,
      amount,
      category,
      date,
      kind,
      account,
      tags,
      currency,
      rate,
      rateOn,
    ],
  );
  const { take } = useLockDraft<ManualExpenseLockDraft>(
    enabled ? FORM_DRAFT_IDS.finykManualExpense : null,
    snapshot,
  );

  // Ініціалізація аркуша йде в ефекті `ManualExpenseSheet` (мікротаск), а цей
  // хук викликається ПІСЛЯ нього, тож його мікротаск виконується пізніше й
  // перекриває дефолти чернеткою.
  useEffect(() => {
    if (!open || isEditing) return;
    const restored = take();
    if (!restored) return;
    void Promise.resolve().then(() => {
      restore.setKind(restored.kind);
      restore.setAccount(restored.account);
      restore.setDraftTags(restored.tags);
      restore.reset({
        description: restored.description,
        amount: restored.amount,
        category: restored.category,
        date: restored.date,
        ...draftFxFields(restored),
      });
      restore.onRestored?.(restored);
    });
    // Відновлення рівно раз на відкриття; сеттери стабільні.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isEditing]);
}
