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
import { cn } from "@shared/lib/ui/cn";
import { fmtDate } from "@sergeant/finyk-domain/lib/formatting";
import type { SubscriptionChargeCandidate } from "@sergeant/finyk-domain/domain/subscriptionCandidates";
import { HIDDEN_AMOUNT_MASK } from "../../lib/balanceVisibility";

const t = finykUpcomingMessages;

export interface SheetCandidateTx {
  id: string;
  amount: number;
  time?: number | undefined;
  description?: string | undefined;
}

export interface UpcomingSubscriptionSheetProps {
  open: boolean;
  onClose: () => void;
  /** Назва підписки. */
  name: string;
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
  const { open, onClose, name, dueHint, dueDateLabel, onEdit, onDelete } =
    props;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={name}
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
  const rememberToken = canRemember
    ? (candidates.find((c) => c.matchedToken)?.matchedToken ?? null)
    : null;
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
                  remember && rememberToken && c.matchedToken === rememberToken
                    ? rememberToken
                    : null,
                )
              }
              className={cn(
                "focus-ring touch-target min-h-[44px] w-full rounded-xl border px-3 py-2.5 text-left flex items-center justify-between gap-3",
                c.likely
                  ? "border-finyk-strong bg-finyk-tint"
                  : "border-line bg-panel",
              )}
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
                    symbol="₴"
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
      {rememberToken && (
        <Switch
          checked={remember}
          onChange={setRemember}
          label={t.rememberKeyword.replace("{token}", rememberToken)}
        />
      )}
    </div>
  );
}
