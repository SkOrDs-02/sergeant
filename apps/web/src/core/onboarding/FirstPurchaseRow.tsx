/** Status: Active */
import { messages } from "@shared/i18n/uk";
import { useState } from "react";
import { formatMoney } from "@sergeant/shared";
import { maskAmount, useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { Button } from "@shared/components/ui/Button";
import type { FirstPurchase } from "./firstRecord";

export function FirstPurchaseRow({
  purchase,
  onClear,
}: {
  purchase: FirstPurchase;
  onClear: () => void;
}) {
  const hidden = useBalanceHidden();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function undo() {
    setPending(true);
    try {
      const { undoPurchase } = await import("./firstRecord");
      if (await undoPurchase(purchase)) {
        onClear();
        return;
      }
      setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="border-t border-line pt-3">
      <p role="status" className="text-style-label text-subtle">
        {messages.firstAction.saved}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-style-headline text-text">
        <span className="min-w-0 break-words">{purchase.description}</span>
        <span className="tnum min-w-0 break-words">
          {maskAmount(
            formatMoney(purchase.amount, {
              minFractionDigits: Number.isInteger(purchase.amount) ? 0 : 2,
              maxFractionDigits: 2,
            }),
            hidden,
          )}
        </span>
      </div>
      <Button
        type="button"
        variant="text"
        className="min-h-[44px] h-auto whitespace-normal"
        disabled={pending}
        onClick={() => void undo()}
      >
        {messages.firstAction.undo}
      </Button>
      {failed && (
        <p role="alert" className="text-style-body text-danger">
          {messages.firstAction.undoError}
        </p>
      )}
    </section>
  );
}
