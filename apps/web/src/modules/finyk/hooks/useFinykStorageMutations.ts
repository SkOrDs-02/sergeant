import { useQueryClient } from "@tanstack/react-query";
import { notifyFinykRoutineCalendarSync } from "../hubRoutineSync";
import { emitFinykExpenseRoutineAutoMark } from "../lib/routineAutoMark";
import { useManualExpenseRemovalStash } from "./useManualExpenseRemovalStash";
import type { ManualEntrySource } from "./manualExpenseLifecycle";
import { hubKeys } from "@shared/lib/api/queryKeys";
import { generatePrefixedId } from "@sergeant/shared";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import {
  limitBudgetCategoryIds,
  normalizeLimitBudget,
} from "@sergeant/finyk-domain/domain/budget";
import {
  readManualFx,
  type ManualExpenseFx,
} from "@sergeant/finyk-domain/domain/manualExpenseFx";
import { stripCategoryEmoji } from "@sergeant/finyk-domain/lib/manualTaxonomy";
import {
  trackEvent,
  ANALYTICS_EVENTS,
} from "../../../core/observability/analytics";
import { readSignalContext } from "../../../core/observability/valueSignalAttribution";
import {
  safeReadStringLS,
  safeWriteLS,
} from "../../../shared/lib/storage/storage";
import { buildSubscriptionFromRecurring } from "./subscriptionFromRecurring";
import type {
  Subscription,
  RecurringCandidate,
  CustomCategory,
  ManualExpense,
  TxCategoriesMap,
  TxNotesMap,
  TxSplit,
  TxSplitsMap,
} from "./useStorage.types";
import type { FinykStorageSlots } from "./useFinykStorageSlots";
import type {
  LinkedTxMeta,
  LinkedTxRole,
} from "@sergeant/finyk-domain/domain/debtEngine";
import { linkKeyAliases } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import {
  encodeRefundCategory,
  parseRefundCategory,
  parseRefundPreviousCategory,
} from "@sergeant/finyk-domain/lib/refundCredits";
import {
  planCustomCategoryRemoval,
  restoreBudgetList,
  restoreCategoryList,
  type CustomCategoryRemoval,
} from "./customCategoryRemoval";
import {
  collectManualExpenseLinks,
  restoreManualExpenseLinks,
  stripManualExpenseLinks,
  type ManualExpenseLinkSnapshot,
} from "./manualExpenseDebtLinks";

/**
 * Усі мутаційні методи Finyk-storage. Чисті по відношенню до React-стану:
 * приймають bundle сетерів зі `useFinykStorageSlots` і повертають closures,
 * які роблять мутацію.
 *
 * Окремий файл, бо `useStorage()` сам по собі складається з трьох
 * незалежних шарів — slots / mutations / backup-sync — і кожен з них
 * можна тестувати, перейменовувати чи декомпонувати самостійно
 * (initiative 0001 — module decomposition).
 */
/** Правка запису: `fx: null` повертає його в гривню. */
type ManualExpensePatch = Partial<Omit<ManualExpense, "fx">> & {
  fx?: ManualExpenseFx | null;
};

export function useFinykStorageMutations(slots: FinykStorageSlots) {
  const queryClient = useQueryClient();
  const {
    setBudgets,
    setSubscriptions,
    setManualDebts,
    setReceivables,
    setHiddenAccounts,
    setHiddenTxIds,
    setTxCategories,
    setTxNotes,
    setTxSplits,
    setMonoDebtLinkedTxIds,
    setCustomCategories,
    manualExpenses,
    budgets,
    txCategories,
    txSplits,
    customCategories,
    manualDebts,
    receivables,
    setManualExpenses,
    setExcludedStatTxIds,
    excludedStatTxIds,
    setDismissedRecurring,
  } = slots;

  // Manual expenses feed the Hub finyk preview (overview/networth/month
  // aggregates). The mono webhook hook only invalidates this key on bank-tx
  // changes, so a manual add/edit/delete must fan out the same invalidation
  // or the Hub card stays stale until the next bank sync.
  const invalidateFinykPreview = () => {
    void queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
  };

  // Знімки видалених записів і їхні сироти на вікно undo — окремий хук.
  const {
    removalStash,
    byLinks,
    addedThisSession,
    rememberAddition,
    undoAdditionAfterUnmount,
    purgeOrphans,
    restoreAfterUnmount,
    restoreOrphans,
    stashRemoval,
  } = useManualExpenseRemovalStash(slots);

  const applyDebtLinks = (
    links: readonly ManualExpenseLinkSnapshot[],
    entryId: string,
  ) => {
    if (links.length === 0) return;
    const forDebts = links.filter((l) => l.type === "debt");
    const forRecv = links.filter((l) => l.type === "receivable");
    if (forDebts.length > 0) {
      setManualDebts((items) =>
        restoreManualExpenseLinks(items, forDebts, entryId),
      );
    }
    if (forRecv.length > 0) {
      setReceivables((items) =>
        restoreManualExpenseLinks(items, forRecv, entryId),
      );
    }
  };

  const addManualExpense = (
    expense: ManualExpensePatch & { id?: unknown },
    /** Привʼязки до боргів, зняті `removeManualExpense` (undo) — `data-24`. */
    restoredLinks?: readonly ManualExpenseLinkSnapshot[],
    /**
     * `userAction: true` — запис зробила людина на цьому пристрої (форма,
     * чек зі скану). Лише тоді витрата відмічає звичку в Рутині; імпорт,
     * Сільпо й undo позначку не ставлять (`lib/routineAutoMark.ts`).
     *
     * `source` — звідки запис, лише для аналітики (за замовчуванням
     * `"manual"`). Подія активації «перша витрата» — тільки для `"manual"`:
     * імпорт виписки й скан чека не є ручним вводом.
     */
    opts?: { userAction?: boolean; source?: ManualEntrySource },
  ) => {
    // Повернення щойно видаленого запису («Скасувати»): id збігається зі
    // знімком у стеші, тож беремо ПОВНИЙ запис зі сховища, а не те, що
    // передав викликач (знімок із рядка списку не має `account`).
    const linked = restoredLinks && byLinks.current.get(restoredLinks);
    const stashed =
      linked && linked.expense.id === expense.id
        ? linked
        : expense?.id != null
          ? removalStash.current.get(String(expense.id))
          : undefined;
    if (stashed) {
      const entry: ManualExpense = { ...stashed.expense };
      if (restoreAfterUnmount(stashed)) {
        invalidateFinykPreview();
        return entry;
      }
      setManualExpenses((prev) =>
        prev.some((e) => e.id === entry.id) ? prev : [entry, ...prev],
      );
      rememberAddition(entry);
      restoreOrphans(entry.id, stashed);
      applyDebtLinks(
        restoredLinks && restoredLinks.length > 0
          ? restoredLinks
          : stashed.links,
        entry.id,
      );
      invalidateFinykPreview();
      // Це відкат, а не нова витрата: ні події додавання, ні автовідмітки.
      return entry;
    }

    const source = opts?.source ?? "manual";
    const isIncome = expense.kind === "income";
    const fx = readManualFx(expense.fx);
    const entry: ManualExpense = {
      id: expense?.id != null ? String(expense.id) : generatePrefixedId("mx"),
      // eslint-disable-next-line no-restricted-syntax -- UTC wall-clock fallback for a missing entry date, not a Kyiv day-boundary computation.
      date: expense.date || new Date().toISOString(),
      description: expense.description || "",
      amount: Number(expense.amount) || 0,
      category: expense.category || (isIncome ? "other-income" : "other"),
      kind: isIncome ? "income" : "expense",
      ...(expense.account === "cash" ? { account: "cash" as const } : {}),
      ...(fx ? { fx } : {}),
    };
    setManualExpenses((prev) => [entry, ...prev]);
    rememberAddition(entry);
    // Після запису: якщо сетер кинув, сигналу немає.
    if (opts?.userAction && !isIncome) {
      emitFinykExpenseRoutineAutoMark(entry.date);
    }
    applyDebtLinks(restoredLinks ?? [], entry.id);
    invalidateFinykPreview();
    // Product analytics: payload intentionally minimal (category + flag
    // whether a custom description was provided) — no amounts, no text.
    //
    // Хвиля 2: подія НЕ перейменовується і не дублюється новою — до неї лише
    // дописані поля атрибуції петлі (`after_signal` / `ms_since_signal` /
    // `signal`). Ренейм зламав би наявні дашборди й обірвав історію
    // (`.telemetry/tracking-plan.yaml` § naming_convention).
    trackEvent(
      isIncome ? ANALYTICS_EVENTS.INCOME_ADDED : ANALYTICS_EVENTS.EXPENSE_ADDED,
      {
        category: entry.category,
        hasDescription: Boolean(entry.description),
        source,
        ...readSignalContext("finyk"),
      },
    );
    // Activation funnel: fire once for the user's first-ever manual
    // EXPENSE (income intentionally excluded — it's a distinct activation
    // hypothesis with no funnel defined yet), keyed by a localStorage flag
    // so seeded demo data doesn't count and re-adds don't re-fire.
    // Імпорт виписки і скан чека (`source !== "manual"`) воронку не відкривають:
    // це не ручний ввід, а прапорець «вже бачили» вони не ставлять.
    // `safeReadStringLS`/`safeWriteLS` swallow storage errors (locked-down
    // private modes, quota), so we do not need a wrapping try/catch.
    if (
      source === "manual" &&
      !isIncome &&
      !safeReadStringLS("finyk_first_expense_seen_v1")
    ) {
      safeWriteLS("finyk_first_expense_seen_v1", "1");
      trackEvent(ANALYTICS_EVENTS.FIRST_EXPENSE_ADDED, {
        category: entry.category,
      });
    }
    return entry;
  };

  /**
   * Повернути щойно видалену витрату після «Скасувати» в тості.
   *
   * Запис повертається під ТИМ САМИМ id і ПОВНІСТЮ (з рахунком), тож
   * теги (`manual_<id>`), розбивка, нотатка й лінк чека знову на місці.
   * Повний запис береться зі знімка, який зробив `removeManualExpense`;
   * `snapshot` потрібен лише щоб знати id (і як запасний варіант, якщо
   * знімка вже нема).
   *
   * AI-CONTEXT: історично повернення йшло під НОВИМ id (`SERGEANT-WEB-Q`):
   * серверне правило «видалення остаточне» відхиляло операцію з тим самим
   * id як `tombstoned`. Правило знято (`guardUuidPkApply` в
   * `apps/server/src/modules/sync/applySync-helpers.ts`), новіший запис
   * воскрешає рядок за звичайним LWW, а клієнтський upsert
   * (`specs.ts`, strictly-newer) скидає `deleted_at`. Новий id при цьому
   * губив теги, розбивку, нотатку й лінк чека, бо всі вони висять на id.
   * Ціна: старий сервер за проксі (web і server деплояться окремо) ще міг би
   * відхилити воскресіння, тоді запис лишиться лише локально.
   */
  const restoreManualExpense = (
    snapshot: Partial<ManualExpense>,
    removedLinks?: readonly ManualExpenseLinkSnapshot[],
  ) => {
    addManualExpense(snapshot, removedLinks);
  };

  /**
   * Видалити ручний запис і зняти його привʼязки з усіх пасивів та
   * дебіторок (обидві форми ключа, `data-24`). Повертає знімок зняттих
   * привʼязок — його передають у `restoreManualExpense` /
   * `addManualExpense` для undo.
   *
   * Сироти (теги, розбивка, нотатка, лінк чека) не чистяться одразу: undo
   * має їх повернути. Їх прибирає таймер після вікна скасування, а
   * попередні відкладені чистки виконуються при наступному видаленні.
   */
  const removeManualExpense = (id: string): ManualExpenseLinkSnapshot[] => {
    if (undoAdditionAfterUnmount(id)) {
      invalidateFinykPreview();
      return [];
    }
    // Замикання рендера першим (воно актуальніше після правок), далі записи
    // цієї сесії, яких рендер ще не бачив.
    const removed =
      manualExpenses.find((e) => e.id === id) ??
      addedThisSession.current.get(id)?.entry;
    const removedLinks = [
      ...collectManualExpenseLinks(manualDebts, "debt", id),
      ...collectManualExpenseLinks(receivables, "receivable", id),
    ];
    for (const pendingId of Array.from(removalStash.current.keys())) {
      if (pendingId !== id) purgeOrphans(pendingId);
    }
    if (removed) stashRemoval(id, removed, removedLinks);
    addedThisSession.current.delete(id);
    setManualExpenses((prev) => prev.filter((e) => e.id !== id));
    setManualDebts((items) => stripManualExpenseLinks(items, id));
    setReceivables((items) => stripManualExpenseLinks(items, id));
    invalidateFinykPreview();
    trackEvent(
      removed?.kind === "income"
        ? ANALYTICS_EVENTS.INCOME_DELETED
        : ANALYTICS_EVENTS.EXPENSE_DELETED,
      { source: "manual" },
    );
    return removedLinks;
  };

  const editManualExpense = (
    id: string,
    patch: ManualExpensePatch | null | undefined,
  ) => {
    const pid = String(id);
    setManualExpenses((prev) =>
      (prev || []).map((e) => {
        if (String(e.id) !== pid) return e;
        const next = { ...e };
        if (patch?.date) next.date = String(patch.date);
        if (patch?.description != null)
          next.description = String(patch.description || "");
        if (patch?.category != null)
          next.category = String(patch.category || "other");
        if (patch?.amount != null) next.amount = Number(patch.amount) || 0;
        // Форма завжди каже про валюту (`fx`). Хто править лише гривневу суму
        // (чат), знімає валюту: «12 $» біля іншої суми було б неправдою.
        const fx = readManualFx(patch?.fx);
        if (fx) next.fx = fx;
        else if ((patch && "fx" in patch) || next.amount !== e.amount)
          delete next.fx;
        if (patch?.kind === "income" || patch?.kind === "expense")
          next.kind = patch.kind;
        // Ключ `account` у патчі означає вибір рахунку у формі: `"cash"`
        // ставить готівку, будь-що інше повертає «Без рахунку».
        if (patch && "account" in patch) {
          if (patch.account === "cash") next.account = "cash";
          else delete next.account;
        }
        return next;
      }),
    );
    invalidateFinykPreview();
  };

  const toggleHideAccount = (id: string) =>
    setHiddenAccounts((h) =>
      h.includes(id) ? h.filter((x) => x !== id) : [...h, id],
    );

  const toggleMonoDebtTx = (accountId: string, txId: string) => {
    setMonoDebtLinkedTxIds((prev) => {
      const linked = prev[accountId] || [];
      return {
        ...prev,
        [accountId]: linked.includes(txId)
          ? linked.filter((x) => x !== txId)
          : [...linked, txId],
      };
    });
  };

  /**
   * Привʼязати транзакцію з **явною роллю** або зняти привʼязку
   * (`role: null`).
   *
   * AI-CONTEXT: роль і сума зберігаються знімком у `txLinks`, бо (а) роль
   * більше не виводиться зі знаку — це рішення користувача, і (б) сума не
   * має залежати від того, чи потрапила транзакція у поточне вікно
   * завантаження. Деталі семантики — `debtEngine.LinkedTxRole`.
   *
   * `meta.auto` (Level 2, 2026-09-11) позначає привʼязку, яку створило
   * авто-правило (`debtAutoLink.ts`), не рука користувача. Відвʼязування
   * такої привʼязки для `type === "debt"` дописує id у
   * `autoLinkDismissedTxIds` — інакше матчер привʼязав би ту саму
   * транзакцію назад на наступному проході (той самий клас бага, що
   * tombstone-resurrection у звичках routine). Відвʼязування ручної
   * привʼязки лишає поведінку без змін.
   */
  const setLinkedTxRole = (
    id: string,
    txId: string,
    type: "debt" | "receivable",
    role: LinkedTxRole | null,
    amountUAH = 0,
    meta?: { auto?: boolean },
  ) => {
    const apply = <T extends { id: string } & Record<string, unknown>>(
      item: T,
    ): T => {
      if (item.id !== id) return item;
      const linked = (item["linkedTxIds"] as string[] | undefined) || [];
      const txLinks = {
        ...((item["txLinks"] as Record<string, LinkedTxMeta> | undefined) ??
          {}),
      };
      // Ручний запис має дві форми ключа (`X` / `manual_X`, `debtLinkKeys`):
      // відвʼязування знімає обидві, привʼязування лишає одну (`data-24`).
      const aliases = linkKeyAliases(txId);
      if (role === null) {
        const autoKey = aliases.find((k) => txLinks[k]?.auto === true);
        for (const k of aliases) delete txLinks[k];
        const next: T = {
          ...item,
          linkedTxIds: linked.filter((x) => !aliases.includes(x)),
          txLinks,
        };
        if (type === "debt" && autoKey !== undefined) {
          const dismissed =
            (item["autoLinkDismissedTxIds"] as string[] | undefined) || [];
          if (!dismissed.includes(autoKey)) {
            (next as Record<string, unknown>)["autoLinkDismissedTxIds"] = [
              ...dismissed,
              autoKey,
            ];
          }
        }
        return next;
      }
      for (const k of aliases) if (k !== txId) delete txLinks[k];
      txLinks[txId] = {
        role,
        amount: Math.abs(amountUAH),
        ...(meta?.auto ? { auto: true } : {}),
      };
      const others = linked.filter((x) => x === txId || !aliases.includes(x));
      return {
        ...item,
        linkedTxIds: others.includes(txId) ? others : [...others, txId],
        txLinks,
      };
    };

    if (type === "debt") {
      setManualDebts((items) => items.map(apply));
    } else {
      setReceivables((items) => items.map(apply));
    }
  };

  const hideTx = (id: string) =>
    setHiddenTxIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );

  const toggleExcludeFromStats = (id: string) => {
    const wasExcluded = (excludedStatTxIds ?? []).includes(id);
    setExcludedStatTxIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
    // «Повернути у статистику» знімає і маркер повернення (`refund:<кат>`):
    // інакше пізніше ручне «Не враховувати» тієї ж операції тихо воскресило б
    // кредит. Явна категорія, перекрита маркером, повертається на місце.
    if (!wasExcluded) return;
    setTxCategories((prev: TxCategoriesMap) => {
      const marker = prev[id];
      if (parseRefundCategory(marker) === null) return prev;
      const previous = parseRefundPreviousCategory(marker);
      if (previous) return { ...prev, [id]: previous };
      return Object.fromEntries(Object.entries(prev).filter(([k]) => k !== id));
    });
  };

  const setSplitTx = (txId: string, splits: TxSplit[] | null | undefined) => {
    setTxSplits((prev: TxSplitsMap) =>
      splits && splits.length >= 2
        ? { ...prev, [txId]: splits }
        : Object.fromEntries(Object.entries(prev).filter(([k]) => k !== txId)),
    );
  };

  const dismissRecurring = (key: string) => {
    const trimmed = String(key || "").trim();
    if (!trimmed) return;
    setDismissedRecurring((prev) =>
      prev.includes(trimmed) ? prev : [...prev, trimmed],
    );
  };

  const restoreDismissedRecurring = (key: string | null | undefined) => {
    if (!key) {
      setDismissedRecurring([]);
      return;
    }
    setDismissedRecurring((prev) => prev.filter((k) => k !== key));
  };

  /**
   * Створити підписку з кандидата автодетекції. Повертає новий sub.
   * @param {object} candidate — елемент з detectRecurring(...)
   */
  const addSubscriptionFromRecurring = (
    candidate: RecurringCandidate | null | undefined,
  ) => {
    if (!candidate || !candidate.key) return null;
    const id = `auto_${Date.now().toString(36)}_${crypto.randomUUID()}`;
    const sub = buildSubscriptionFromRecurring(candidate, id);
    setSubscriptions((prev) => [...prev, sub]);
    // Автоматично прибираємо з пропозицій — sub з таким keyword уже його покриває,
    // але ключ лишиться в localStorage як запасна страховка.
    dismissRecurring(candidate.key);
    notifyFinykRoutineCalendarSync();
    return sub;
  };

  const updateSubscription = (
    subId: string,
    patch: Record<string, unknown>,
  ) => {
    setSubscriptions((subs) =>
      subs.map((s) => {
        if (s.id !== subId) return s;
        const next: Subscription = { ...s };
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === undefined) delete next[k];
          else next[k] = v;
        }
        return next;
      }),
    );
    notifyFinykRoutineCalendarSync();
  };

  const overrideCategory = (txId: string, catId: string | null | undefined) => {
    setTxCategories((prev: TxCategoriesMap) =>
      catId
        ? { ...prev, [txId]: catId }
        : Object.fromEntries(Object.entries(prev).filter(([k]) => k !== txId)),
    );
  };

  /** Порожня нотатка = відсутність нотатки — видаляє запис, не зберігає "". */
  const setTxNote = (txId: string, note: string | null | undefined) => {
    const trimmed = String(note ?? "").trim();
    setTxNotes((prev: TxNotesMap) =>
      trimmed
        ? { ...prev, [txId]: trimmed }
        : Object.fromEntries(Object.entries(prev).filter(([k]) => k !== txId)),
    );
  };

  const addCustomCategory = (
    label: string,
    {
      color,
      icon,
      parentId,
      kind = "expense",
    }: {
      color?: string;
      icon?: string;
      parentId?: string;
      kind?: "expense" | "income";
    } = {},
  ) => {
    // AI-CONTEXT (2026-08-21): підпис нормалізується на ЗАПИСІ, а не на
    // кожному рендері. Вбудовані категорії втратили емодзі-префікси того
    // ж дня, тож власна категорія лишалась єдиним джерелом гліфа в
    // списку — і поверхні розходились: пікер зрізав префікс
    // (`stripLeadingEmoji`), картка ліміту показувала як є. Зріз на
    // вході робить це неможливим для НОВИХ записів; уже збережені
    // нормалізуються на рендері.
    const trimmed = stripCategoryEmoji(String(label || "").trim());
    if (!trimmed || trimmed.length > 80) return;
    setCustomCategories((prev) => {
      if (prev.length >= 80) return prev;
      if (
        prev.some(
          (c) =>
            (c.kind ?? "expense") === kind &&
            c.label.toLowerCase() === trimmed.toLowerCase(),
        )
      )
        return prev;
      const id = `cus_${Date.now().toString(36)}_${crypto.randomUUID()}`;
      const entry: {
        id: string;
        label: string;
        color?: string;
        icon?: string;
        parentId?: string;
        kind?: "expense" | "income";
      } = { id, label: trimmed };
      if (kind === "income") entry.kind = kind;
      if (color) entry.color = color;
      if (icon) entry.icon = icon;
      if (parentId) entry.parentId = parentId;
      return [...prev, entry];
    });
  };

  const editCustomCategory = (id: string, patch: Partial<CustomCategory>) => {
    setCustomCategories((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c };
        if (patch.label != null)
          next.label =
            stripCategoryEmoji(String(patch.label).trim()) || c.label;
        if (patch.color !== undefined) next.color = patch.color || undefined;
        if (patch.icon !== undefined) next.icon = patch.icon || undefined;
        if (patch.parentId !== undefined)
          next.parentId = patch.parentId || undefined;
        return next;
      }),
    );
  };

  /**
   * Видалити власну категорію; витрати з нею переходять в «Інше» свого напряму
   * (рішення власника 2026-10-23). Повертає знімок для `restoreCustomCategory`
   * (undo в тості) або `null`, якщо такої категорії немає.
   */
  const removeCustomCategory = (id: string): CustomCategoryRemoval | null => {
    const removal = planCustomCategoryRemoval({
      id,
      categories: customCategories,
      budgets,
      txCategories,
      txSplits,
      manualExpenses,
    });
    if (!removal) return null;
    const target = removal.reassignedTo;
    setCustomCategories((prev) => prev.filter((c) => c.id !== id));
    setTxCategories((prev: TxCategoriesMap) => {
      const next = { ...prev };
      for (const k of Object.keys(next)) {
        if (next[k] === id) next[k] = target;
        // Повернення за видаленою категорією переходить туди ж, куди пішли її витрати.
        else if (parseRefundCategory(next[k]) === id) {
          next[k] = encodeRefundCategory(
            target,
            parseRefundPreviousCategory(next[k]),
          );
        }
      }
      return next;
    });
    setManualExpenses((prev) =>
      prev.map((e) => (e.category === id ? { ...e, category: target } : e)),
    );
    if (removal.manualExpenseIds.length > 0) invalidateFinykPreview();
    setTxSplits((prev: TxSplitsMap) => {
      const out: TxSplitsMap = { ...prev };
      for (const txId of Object.keys(out)) {
        const splits = out[txId];
        if (!Array.isArray(splits)) continue;
        const nextSplits: TxSplit[] = splits.map((s) =>
          s.categoryId === id ? { ...s, categoryId: target } : s,
        );
        const multi = nextSplits.filter(
          (s) => s.categoryId && (Number(s.amount) || 0) > 0,
        );
        if (multi.length >= 2) out[txId] = nextSplits;
        else delete out[txId];
      }
      return out;
    });
    // Комбінований ліміт читається через `limitBudgetCategoryIds` (пара
    // `categoryId` + `categoryIds`), а не лише за першою категорією:
    // фільтр за `b.categoryId` знищував ліміт разом з іншими категоріями,
    // якщо видалена стояла першою, і лишав мертвий id, якщо не першою.
    // Ліміт зникає лише тоді, коли після зняття id категорій не лишилось.
    setBudgets((bs) =>
      bs.flatMap((b): Budget[] => {
        if (b.type !== "limit") return [b];
        const all = limitBudgetCategoryIds(b);
        if (!all.includes(id)) return [b];
        const ids = all.filter((c) => c !== id);
        if (ids.length === 0) return [];
        return [{ ...normalizeLimitBudget({ ...b, categoryIds: ids }) }];
      }),
    );
    return removal;
  };

  /** Відкат `removeCustomCategory`: категорія, ліміти, мітки, спліти й витрати. */
  const restoreCustomCategory = (r: CustomCategoryRemoval) => {
    const id = r.category.id;
    const target = r.reassignedTo;
    setCustomCategories((prev) => restoreCategoryList(prev, r));
    setBudgets((prev) => restoreBudgetList(prev, r));
    setTxCategories((prev: TxCategoriesMap) => {
      const next = { ...prev };
      for (const k of r.txCategoryIds) if (next[k] === target) next[k] = id;
      for (const k of r.refundMarkerTxIds ?? []) {
        if (parseRefundCategory(next[k]) === target) {
          next[k] = encodeRefundCategory(
            id,
            parseRefundPreviousCategory(next[k]),
          );
        }
      }
      return next;
    });
    setTxSplits((prev: TxSplitsMap) => ({ ...prev, ...r.splits }));
    const ids = new Set(r.manualExpenseIds);
    setManualExpenses((prev) =>
      prev.map((e) =>
        ids.has(e.id) && e.category === target ? { ...e, category: id } : e,
      ),
    );
    if (ids.size > 0) invalidateFinykPreview();
  };

  return {
    addManualExpense,
    restoreManualExpense,
    removeManualExpense,
    editManualExpense,
    toggleHideAccount,
    toggleMonoDebtTx,
    setLinkedTxRole,
    hideTx,
    toggleExcludeFromStats,
    setSplitTx,
    setTxNote,
    dismissRecurring,
    restoreDismissedRecurring,
    addSubscriptionFromRecurring,
    updateSubscription,
    overrideCategory,
    addCustomCategory,
    editCustomCategory,
    removeCustomCategory,
    restoreCustomCategory,
  };
}
