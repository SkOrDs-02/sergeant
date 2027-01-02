/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { kyivCalendarDaysBetween, pluralDays } from "@sergeant/shared";
import { Money } from "@shared/components/ui/Money";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { fmtDate } from "../utils";
import { getSubscriptionDueDate } from "@sergeant/finyk-domain/domain/flowSchedule";
import { cn } from "@shared/lib/ui/cn";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { messages } from "@shared/i18n";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import { Card } from "@shared/components/ui/Card";
import { FinanceItemHeading } from "./FinanceItemHeading";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { Select } from "@shared/components/ui/Select";
import { Icon } from "@shared/components/ui/Icon";
import {
  detectSubscriptionPriceChange,
  getLastTxForSubscription,
  getSubscriptionAmountMeta,
  type SubscriptionPeriod,
} from "@sergeant/finyk-domain/domain/subscriptionUtils";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  SUBSCRIPTION_PERIOD_LABEL,
  describeNextCharge,
  readSubscriptionCadence,
} from "../lib/subscriptionDisplay";
import { expectedAmountPatch } from "../lib/subscriptionFormSave";
import { MaxAmountMoneyInput } from "./MaxAmountHint";
import { SubscriptionPeriodFields } from "./SubscriptionPeriodFields";
import { SubscriptionPriceChangeNote } from "./SubscriptionPriceChangeNote";

const tPlan = messages.finyk.subscriptionPlan;

interface SubscriptionInput {
  id: string;
  name: string;
  emoji?: string | undefined;
  keyword?: string | undefined;
  billingDay?: number | string | undefined;
  currency?: string | undefined;
  linkedTxId?: string | undefined;
  /** Періодичність; відсутнє = щомісяця. */
  period?: SubscriptionPeriod | undefined;
  /** Якірний місяць 1-12 для квартальних і річних. */
  billingMonth?: number | undefined;
  expectedAmount?: number | undefined;
  [extra: string]: unknown;
}

interface SubCardProps {
  sub: SubscriptionInput;
  transactions: readonly Transaction[];
  onDelete: () => void;
  onEdit?: (patch: {
    name: string;
    emoji?: string | undefined;
    keyword: string;
    billingDay: number;
    currency: string;
    /** `undefined` = щомісяця: поле знімається із запису. */
    period: SubscriptionPeriod | undefined;
    billingMonth: number | undefined;
    expectedAmount: number | undefined;
  }) => void;
  onLinkTransactions?: () => void;
  showBalance?: boolean;
  /** Квартальна/річна підписка без місяця: показати рядок-перехід у редагування. */
  needsBillingMonth?: boolean;
  /**
   * Лічильник запиту «Редагувати» зі шторки «Найближчих платежів»: кожна
   * зміна значення відкриває форму і прокручує до неї.
   */
  editSignal?: number | undefined;
  /** Запит виконано: батько скидає його, щоб перемонтування не відкрило форму знову. */
  onEditSignalConsumed?: (() => void) | undefined;
}

// Картка підписки. Всередині тримає лише локальний стан редагування,
// тож memo уникає перерендеру при змінах інших підписок/сторінки.
function subscriptionForm(sub: SubCardProps["sub"]) {
  return {
    name: sub.name,
    emoji: sub.emoji,
    keyword: sub.keyword || "",
    billingDay: sub.billingDay,
    currency: sub.currency || "UAH",
    ...readSubscriptionCadence(sub),
    expected:
      Number(sub.expectedAmount) > 0
        ? String(Number(sub.expectedAmount) / 100)
        : "",
  };
}

function SubCardComponent({
  sub,
  transactions,
  onDelete,
  onEdit,
  onLinkTransactions,
  showBalance = true,
  needsBillingMonth = false,
  editSignal,
  onEditSignalConsumed,
}: SubCardProps) {
  const [editing, setEditing] = useState(editSignal !== undefined);
  const editCardRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState(() => subscriptionForm(sub));
  // Підписку міняють і поза формою (ключове слово зі шторки), тож закрита
  // форма щоразу стартує з поточного запису, а не зі знімка монтування.
  const startEditing = () => {
    if (!editing) setForm(subscriptionForm(sub));
    setEditing(true);
  };
  // Новий запит відкриває форму ще під час рендеру (картка, що змонтувалась
  // із ним, уже у формі); ефект лише гасить запит і докручує до картки.
  const [seenEditSignal, setSeenEditSignal] = useState(editSignal);
  if (editSignal !== undefined && editSignal !== seenEditSignal) {
    setSeenEditSignal(editSignal);
    startEditing();
  }
  useEffect(() => {
    if (editSignal === undefined) return;
    onEditSignalConsumed?.();
    // Подвійний кадр: форма зʼявляється рендером після цього ефекту.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        editCardRef.current?.scrollIntoView?.({ block: "center" }),
      ),
    );
  }, [editSignal, onEditSignalConsumed]);

  const lastTx = getLastTxForSubscription(sub, [...transactions]);
  const { amount, currency } = getSubscriptionAmountMeta(sub, [
    ...transactions,
  ]);
  const now = useKyivDayNow();
  const cadence = readSubscriptionCadence(sub);
  const dueDate = getSubscriptionDueDate(
    Number(sub.billingDay) || 1,
    new Date(now),
    lastTx?.time,
    cadence,
  );
  const days = kyivCalendarDaysBetween(dueDate.getTime(), now);
  const priceChange = useMemo(
    () => detectSubscriptionPriceChange(sub, [...transactions]),
    [sub, transactions],
  );
  const veryClose = days <= 1;
  const soon = days <= 3;

  const saveEdit = () => {
    if (!form.name || !form.billingDay) return;
    // Для вільного <input type="number"> min/max — лише підказки браузера:
    // клавіатура, вставка й програмний ввід можуть їх оминути. Приймаємо лише
    // цілі календарні дні, щоб `1.5` не перетворювалося непомітно на день 1.
    const parsedDay = Number(form.billingDay);
    if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      return;
    }
    onEdit?.({
      name: form.name,
      emoji: form.emoji,
      keyword: form.keyword,
      billingDay: parsedDay,
      currency: form.currency,
      period: form.period === "monthly" ? undefined : form.period,
      billingMonth: form.period === "monthly" ? undefined : form.billingMonth,
      expectedAmount: expectedAmountPatch(form.expected).expectedAmount,
    });
    setEditing(false);
  };

  const parsedBillingDay = Number(form.billingDay);
  const editValid =
    form.name.trim().length > 0 &&
    Number.isInteger(parsedBillingDay) &&
    parsedBillingDay >= 1 &&
    parsedBillingDay <= 31 &&
    (form.period === "monthly" || form.billingMonth !== undefined);

  if (editing) {
    return (
      <Card
        ref={editCardRef}
        prominence="panel"
        padding="md"
        className="mb-3 space-y-3"
      >
        <Input
          aria-label="Назва підписки"
          placeholder="Назва"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
        />
        <Input
          aria-label="Пошук операції за описом"
          {...searchFieldProps("subscription-search")}
          placeholder="Ключове слово з операції (якщо без ручної привʼязки)"
          value={form.keyword}
          onChange={(e) => setForm((f) => ({ ...f, keyword: e.target.value }))}
        />
        {/* AI-NOTE: caption навмисно — це підказка під полем «Ключове
            слово», а не текст для читання (density-hierarchy-spec §4). */}
        <p className="text-style-caption text-subtle">
          Якщо немає ручної привʼязки, для суми підписки знайду найновішу
          витратну операцію, опис якої містить це слово.
        </p>
        <div className="flex gap-2">
          <div className="flex-1">
            <Input
              aria-label="День списання (1-31)"
              placeholder="День (1-31)"
              type="number"
              min="1"
              max="31"
              value={form.billingDay}
              onChange={(e) =>
                setForm((f) => ({ ...f, billingDay: e.target.value }))
              }
            />
          </div>
          <div className="flex-1">
            <Select
              value={form.currency}
              aria-label="Валюта"
              onChange={(e) =>
                setForm((f) => ({ ...f, currency: e.target.value }))
              }
            >
              <option value="UAH">₴ UAH</option>
              <option value="USD">$ USD</option>
              <option value="EUR">€ EUR</option>
            </Select>
          </div>
        </div>
        <SubscriptionPeriodFields
          period={form.period}
          billingMonth={form.billingMonth}
          onChange={(next) => setForm((f) => ({ ...f, ...next }))}
        />
        {/* Є списання: сума береться з нього, поле нічого б не змінило. */}
        {!lastTx && showBalance && (
          <MaxAmountMoneyInput
            aria-label={tPlan.expectedAmount}
            placeholder={tPlan.expectedAmount}
            value={form.expected}
            onValueChange={(next) =>
              setForm((f) => ({
                ...f,
                expected: next == null ? "" : String(next),
              }))
            }
          />
        )}
        {!editValid ? (
          <p className="text-style-caption text-subtle" role="status">
            {form.period !== "monthly" && form.billingMonth === undefined
              ? tPlan.monthRequired
              : "Заповни назву та вкажи день списання від 1 до 31."}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button
            size="md"
            className="flex-1"
            onClick={saveEdit}
            disabled={!editValid}
            tone="ink"
            variant="solid"
          >
            Зберегти
          </Button>
          <Button
            variant="outline"
            size="md"
            className="flex-1"
            onClick={() => {
              setForm(subscriptionForm(sub));
              setEditing(false);
            }}
          >
            Скасувати
          </Button>
        </div>
      </Card>
    );
  }

  // Розкладка у два поверхи (звіт власника 2026-09-03: «шумно, обрізано»).
  // Раніше сума, кнопка «Змінити транзакцію» та дві іконки стояли в одній
  // правій колонці й забирали в назви половину ширини — назва рубалась
  // на другому слові, а дата переносилась на два рядки. Тепер права
  // колонка несе лише суму, а дії живуть окремим рядком під текстом.
  return (
    <Card
      as="article"
      aria-label={sub.name}
      prominence="ghost"
      padding="none"
      className="py-4 border-t border-line rounded-none"
    >
      <FinanceItemHeading
        title={sub.name}
        meta={
          <>
            <div
              className={cn(
                "text-style-caption mt-0.5",
                veryClose
                  ? "text-danger-strong dark:text-danger"
                  : soon
                    ? "text-warning-strong dark:text-warning"
                    : "text-subtle",
              )}
            >
              {" "}
              {describeNextCharge(days, dueDate, (n) =>
                n === 0
                  ? "Сьогодні"
                  : n === 1
                    ? "Завтра"
                    : `Через ${n} ${pluralDays(n)}`,
              )}{" "}
              {cadence.period === "monthly"
                ? `· ${sub.billingDay}-го`
                : `· ${SUBSCRIPTION_PERIOD_LABEL[cadence.period].toLowerCase()}`}
            </div>
            {needsBillingMonth && onEdit && (
              <button
                type="button"
                className="mt-0.5 block text-style-caption text-text underline"
                onClick={startEditing}
              >
                {finykOpsMessages.recurring.needsMonth}
              </button>
            )}
            {sub.linkedTxId && lastTx && (
              <div className="text-style-caption text-text mt-0.5">
                Привʼязано до операції · оновлює суму та дату
              </div>
            )}
            {lastTx && lastTx.time != null ? (
              <div className="text-style-caption text-subtle mt-0.5">
                Останнє: {fmtDate(lastTx.time)}
              </div>
            ) : (
              amount == null && (
                <div className="text-style-caption text-subtle mt-0.5">
                  Ще не списувалось
                </div>
              )
            )}
          </>
        }
        value={
          amount == null ? undefined : currency === "" ? (
            tPlan.unknownCurrencyAmount
          ) : showBalance ? (
            <Money amount={amount} symbol={currency} maxFractionDigits={2} />
          ) : (
            "••••"
          )
        }
      />
      <SubscriptionPriceChangeNote
        subId={sub.id}
        change={priceChange}
        nowMs={now}
        showBalance={showBalance}
      />
      <div className="mt-2 flex items-center justify-end gap-1">
        {onLinkTransactions && (
          <Button
            variant="ghost"
            size="xs"
            // AI-DANGER: `text-style-caption` — розмір КОНТРОЛА, не роль тексту.
            // Це `Button` із власним `size="xs"`, якому тут збивають
            // геометрію (`h-auto`, свій падинг), щоб він сів у ряд дій.
            // Роль тексту описувала б інше.
            className="px-1.5 h-auto py-0.5 text-style-caption text-text hover:bg-transparent hover:underline hover:text-text"
            onClick={onLinkTransactions}
          >
            {sub.linkedTxId ? "Змінити операцію" : "Привʼязати операцію"}
          </Button>
        )}
        {onEdit && (
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            aria-label="Редагувати підписку"
            onClick={startEditing}
            className="text-subtle hover:text-text"
          >
            <Icon name="edit" size="md" aria-hidden />
          </Button>
        )}
        <Button
          variant="ghost"
          size="xs"
          iconOnly
          aria-label="Видалити підписку"
          onClick={onDelete}
          className="text-subtle hover:text-danger"
        >
          <Icon name="trash" size="md" aria-hidden />
        </Button>
      </div>
    </Card>
  );
}

export const SubCard = memo(SubCardComponent);
