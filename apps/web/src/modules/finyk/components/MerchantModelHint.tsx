/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Крок 5 каскаду в аркуші банківської операції (спека
 * `docs/work/specs/finyk-smart-categorization.md`, етап 2, варіант А):
 *   - впевнено (≥ 0,8): категорія вже стоїть, тут лише пояснення звідки;
 *   - невпевнено: підказка «Схоже на «X»» і кнопка, яка ставить категорію
 *     явно. Після цього аркуш сам запропонує «Завжди так для магазину».
 */
import { Button } from "@shared/components/ui/Button";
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
}

export function MerchantModelHint({
  verdict,
  customCategories,
  onAccept,
}: MerchantModelHintProps) {
  const copy = messages.finyk.transactionDetails;
  if (verdict.auto) {
    return (
      <p
        className="mt-2 px-2 text-style-caption text-muted"
        data-testid="merchant-model-auto"
      >
        {copy.modelAutoNote}
      </p>
    );
  }
  const category = merchantRuleCategoryName(
    "expense",
    verdict.categoryId,
    customCategories,
  );
  if (!category) return null;
  return (
    <div
      className="mt-2 space-y-2 rounded-panel border border-line bg-panel p-3"
      data-testid="merchant-model-suggestion"
    >
      <p className="text-style-label text-text">
        {fillRuleCopy(copy.modelSuggestion, { category })}
      </p>
      <Button
        variant="outline"
        size="md"
        className="w-full"
        onClick={() => onAccept(verdict.categoryId)}
      >
        {fillRuleCopy(copy.modelSuggestionAccept, { category })}
      </Button>
    </div>
  );
}
