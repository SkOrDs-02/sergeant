/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Один спокійний рядок на Огляді для відключеного банку зі збереженою
 * історією: «Банк відключено · дані станом на {дата}». Замість банера
 * застарілості, без надж-тону (рішення власника 2026-11-29).
 */
import { memo } from "react";

import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { KYIV_TIME_ZONE, formatDateFull } from "@shared/lib/time/formatDate";

interface MonoDisconnectedLineProps {
  readonly historyAsOf: Date | null;
  readonly onOpenSettings?: (() => void) | undefined;
}

function MonoDisconnectedLineComponent({
  historyAsOf,
  onOpenSettings,
}: MonoDisconnectedLineProps) {
  const copy = messages.finyk.monoDisconnect;
  const text = historyAsOf
    ? copy.disconnectedWithHistory.replace(
        "{date}",
        formatDateFull(historyAsOf, { timeZone: KYIV_TIME_ZONE }),
      )
    : copy.disconnectedWithHistoryNoDate;
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 text-style-caption text-muted"
    >
      <p className="min-w-0">{text}</p>
      {onOpenSettings && (
        <Button size="sm" variant="ghost" onClick={onOpenSettings}>
          {messages.nav.settings}
        </Button>
      )}
    </div>
  );
}

export const MonoDisconnectedLine = memo(MonoDisconnectedLineComponent);
