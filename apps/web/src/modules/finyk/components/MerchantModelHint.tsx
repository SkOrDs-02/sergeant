/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Крок 5 каскаду в аркуші банківської операції (спека
 * `docs/work/specs/finyk-smart-categorization.md`, етап 2, варіант А):
 *   - впевнено (≥ 0,8): категорія вже стоїть, тут лише пояснення звідки;
 *   - невпевнено: підказка «Схоже на «X»» і кнопка, яка ставить категорію
 *     явно. Після цього аркуш сам запропонує «Завжди так для магазину».
 *     Хрестик «Не те» ховає підказку для цього мерчанта назавжди.
 */
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { IconButton } from "@shared/components/ui/IconButton";
import { messages } from "@shared/i18n/uk";
import type { MerchantModelVerdict } from "@sergeant/finyk-domain/lib/merchantModelCategory";
import {
  fillRuleCopy,
  merchantRuleCategoryName,
} from "../lib/merchantRuleCopy";

interface MerchantModelHintProps {
  verdict: MerchantModelVerdict;
  customCategories: readonly unknown[];
  onAccept: (categoryId: string) => void;
  onDismiss: () => void;
}

export function MerchantModelHint({
  verdict,
  customCategories,
  onAccept,
  onDismiss,
}: MerchantModelHintProps) {
  const copy = messages.finyk.merchantModelHint;
  if (verdict.auto) {
    return (
      <p
        className="mt-2 px-2 text-style-caption text-muted"
        data-testid="merchant-model-auto"
      >
        {copy.autoNote}
      </p>
    );
  }
  const category = merchantRuleCategoryName(
    verdict.kind,
    verdict.categoryId,
    customCategories,
  );
  if (!category) return null;
  return (
    <div
      className="mt-2 flex items-center gap-3 rounded-panel border border-line bg-panel py-2 pl-3 pr-2"
      data-testid="merchant-model-suggestion"
    >
      <p className="min-w-0 flex-1 truncate text-style-label text-text">
        {fillRuleCopy(copy.suggestion, { category })}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        aria-label={fillRuleCopy(copy.accept, { category })}
        onClick={() => onAccept(verdict.categoryId)}
      >
        {copy.acceptShort}
      </Button>
      <IconButton
        variant="ghost"
        size="sm"
        className="shrink-0"
        aria-label={copy.dismiss}
        onClick={onDismiss}
      >
        <Icon name="close" size="sm" aria-hidden />
      </IconButton>
    </div>
  );
}
