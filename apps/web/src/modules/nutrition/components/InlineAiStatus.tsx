/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядок «у процесі» для AI-запитів Їжі: спінер + текст + (необовʼязково)
 * «Скасувати». Стоїть там, де людина запустила дію, а не в банері вгорі
 * сторінки (page-audit nutrition-overview-01, issue 3).
 *
 * Скасування не обриває запит у мережі, а знецінює його відповідь: без
 * помилки і без зміни попереднього результату (`aiRequestControl.ts`).
 */
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { Spinner } from "@shared/components/ui/Spinner";
import { cn } from "@shared/lib/ui/cn";

export interface InlineAiStatusProps {
  text: string;
  onCancel?: (() => void) | undefined;
  className?: string | undefined;
}

export function InlineAiStatus({
  text,
  onCancel,
  className,
}: InlineAiStatusProps) {
  return (
    <div
      className={cn(
        "mt-2 flex items-center gap-2 text-style-caption text-muted",
        className,
      )}
    >
      <div role="status" aria-live="polite" className="flex items-center gap-2">
        <Spinner size="xs" />
        <span>{text}</span>
      </div>
      {onCancel && (
        <Button variant="text" size="sm" onClick={onCancel}>
          {messages.actions.cancel}
        </Button>
      )}
    </div>
  );
}
