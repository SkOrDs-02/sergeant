/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Шторка рядка підписки в «Найближчих платежах»: вибір операції, що є
 * оплатою, і вхід у редагування чи видалення. Сама нічого не пише: віддає
 * вибір батькові (`PlanningSubscriptions`).
 *
 * AI-CONTEXT: «Сплачено» тут означає «ось ця операція». Закриття циклу без
 * операції навмисно немає (рішення власника 2026-12-14, спека
 * `finyk-subscription-charge-matching.md`): операція, що прийшла б пізніше,
 * закрила б наступний цикл, і денна норма з push розійшлись би з банком.
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { Sheet } from "@shared/components/ui/Sheet";
import { Switch } from "@shared/components/ui/Switch";
import { finykUpcomingMessages } from "@shared/i18n/uk.finykUpcoming";
import { fmtDate } from "@sergeant/finyk-domain/lib/formatting";
import { CURRENCY_SYMBOL } from "@sergeant/finyk-domain/constants";
import { txAmountCurrencyCode } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import type { SubscriptionChargeCandidate } from "@sergeant/finyk-domain/domain/subscriptionCandidates";
import { HIDDEN_AMOUNT_MASK } from "../../lib/balanceVisibility";

const t = finykUpcomingMessages;

export interface SheetCandidateTx {
  id: string;
  amount: number;
  time?: number | undefined;
  description?: string | undefined;
  currencyCode?: number | undefined;
  operationAmount?: number | undefined;
  accountCurrencyCode?: unknown;
}

/** Символ валюти рахунку операції; порожній, коли валюта невідома. */
function txSymbol(tx: SheetCandidateTx): string {
  const code = txAmountCurrencyCode(tx);
  return code === null ? "" : (CURRENCY_SYMBOL[code] ?? "");
}

export interface UpcomingSubscriptionSheetProps {
  open: boolean;
  onClose: () => void;
  /** Назва підписки. */
  name: string;
  /** Сума підписки підписом («86,29 ₴»), `null` коли невідома. */
  amountText: string | null;
  /** «через 3 дні» та дата списання, вже підписані. */
  dueHint: string;
  dueDateLabel: string;
  candidates: SubscriptionChargeCandidate<SheetCandidateTx>[];
  /** Чи пропонувати запамʼятати слово (у підписки ще немає ключового слова). */
  canRemember: boolean;
  showBalance: boolean;
  onPick: (tx: SheetCandidateTx, keyword: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
}

export function UpcomingSubscriptionSheet(
  props: UpcomingSubscriptionSheetProps,
) {
  const {
    open,
    onClose,
    name,
    amountText,
    showBalance,
    dueHint,
    dueDateLabel,
    onEdit,
    onDelete,
  } = props;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={showBalance && amountText ? `${name} · ${amountText}` : name}
      description={`${t.nextCharge} ${dueHint} · ${dueDateLabel}`}
      footer={
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="md"
            className="flex-1"
            onClick={onEdit}
          >
            {t.editSubscription}
          </Button>
          <Button
            type="button"
            variant="outline"
            tone="danger"
            size="md"
            className="flex-1"
            onClick={onDelete}
          >
            {t.deleteSubscription}
          </Button>
        </div>
      }
    >
      {open && <CandidatesBody {...props} />}
    </Sheet>
  );
}

function CandidatesBody({
  candidates,
  canRemember,
  showBalance,
  onPick,
}: UpcomingSubscriptionSheetProps) {
  // Кожен рядок запамʼятовує СВОЄ слово. Конкретне слово в підписі лише
  // тоді, коли воно одне на всі рядки; інакше підпис загальний.
  const tokens = new Set(candidates.map((c) => c.matchedToken ?? null));
  const anyToken = canRemember && candidates.some((c) => c.matchedToken);
  const [onlyToken] = tokens;
  const sharedToken = tokens.size === 1 && onlyToken ? onlyToken : null;
  const [remember, setRemember] = useState(true);

  if (candidates.length === 0) {
    return (
      <p className="text-style-body text-subtle" role="status">
        {t.noCandidates}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <h3 className="text-style-label text-text">{t.candidatesTitle}</h3>
      <ul className="space-y-2">
        {candidates.map((c) => (
          <li key={c.tx.id}>
            <button
              type="button"
              onClick={() =>
                onPick(
                  c.tx,
                  remember && anyToken ? (c.matchedToken ?? null) : null,
                )
              }
              className="focus-ring touch-target min-h-[44px] w-full rounded-lg border border-line bg-panel px-3 py-2.5 text-left flex items-center justify-between gap-3"
            >
              <span className="min-w-0">
                <span className="block text-style-body truncate">
                  {c.tx.description || "—"}
                </span>
                <span className="block text-style-caption text-subtle">
                  {c.tx.time != null ? fmtDate(c.tx.time) : ""}
                  {c.likely ? ` · ${t.candidateLikely}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-style-body tabular-nums">
                {showBalance ? (
                  <Money
                    amount={c.tx.amount / 100}
                    signed
                    symbol={txSymbol(c.tx)}
                    tone="inherit"
                    maxFractionDigits={2}
                  />
                ) : (
                  HIDDEN_AMOUNT_MASK
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {anyToken && (
        <Switch
          checked={remember}
          onChange={setRemember}
          label={
            sharedToken
              ? t.rememberKeyword.replace("{token}", sharedToken)
              : t.rememberKeywordAny
          }
        />
      )}
    </div>
  );
}
