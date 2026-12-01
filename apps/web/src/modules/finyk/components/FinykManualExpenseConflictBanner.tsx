import { useCallback } from "react";
import { Button } from "@shared/components/ui/Button";
import { Notice } from "@shared/components/ui/Notice";
import { messages } from "@shared/i18n";
import { useFinykManualExpenseConflicts } from "../lib/conflicts/useFinykManualExpenseConflicts";
import { dismissAllFinykManualExpenseConflicts } from "../lib/conflicts/store";

const t = messages.finyk.manualExpenseConflict;

export interface FinykManualExpenseConflictBannerProps {
  /**
   * Optional override for the dismiss-all action. Tests pass a spy
   * to assert click-flow без зачіпання реального module-level стора.
   * Production callers (FinykApp) залишають дефолт — пряме звертання
   * до `dismissAllFinykManualExpenseConflicts`.
   */
  onDismissAll?: () => void;
}

/**
 * Stage 5 PR #044 (`https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`). Surfaces sync-v2
 * LWW-конфлікти на `finyk_manual_expenses` у вигляді inline-банера на
 * шапці FinykApp.
 *
 * **Що рендериться:** counter «N конфліктів синхронізації», пояснення «на
 * іншому пристрої збережено новішу версію» і одна дія «Зрозуміло».
 * Продюсер: `core/syncEngine/finykManualExpenseConflict.ts` (виклик із
 * `markRejected` у `singleton.ts`). Банер ІНФОРМАЦІЙНИЙ: сервер уже
 * залишив новішу версію, pull її застосував, а «лишити моє / прийняти
 * серверне» не реалізовано, тож другої дії в банері немає.
 *
 * **Чому inline, а не toast:** конфлікт — стійкий стан (висить, поки
 * юзер не вирішить), а toast — ефемерний. Якщо юзер закриє вкладку,
 * conflict-store скине себе у памʼяті, але banner перевідкриється
 * на наступному push-фейлі — це детермінований UX без race-у з
 * toast-черги.
 *
 * **A11y:** `role="status"` + `aria-live="polite"` — сповіщення
 * приходить асинхронно (server response), користувач має бути
 * проінформований через screen reader, але без перебиття активного
 * фокусу (тому polite, не assertive).
 */
export function FinykManualExpenseConflictBanner({
  onDismissAll,
}: FinykManualExpenseConflictBannerProps = {}) {
  const conflicts = useFinykManualExpenseConflicts();

  const handleDismissAll = useCallback(() => {
    if (onDismissAll) {
      onDismissAll();
    } else {
      dismissAllFinykManualExpenseConflicts();
    }
  }, [onDismissAll]);

  if (conflicts.length === 0) return null;

  // Pluralisation. `Intl.PluralRules` для українського «1 / 2-4 / 5+»
  // — «1 конфлікт», «2 конфлікти», «5 конфліктів». Окремий case на
  // 11-14 (few-форма-виняток) хендлиться `Intl.PluralRules` нативно.
  const pluralizer = new Intl.PluralRules("uk-UA");
  const form = pluralizer.select(conflicts.length);
  const noun =
    form === "one" ? t.nounOne : form === "few" ? t.nounFew : t.nounMany;

  return (
    <Notice
      tone="ink"
      role="status"
      aria-live="polite"
      aria-label={t.ariaLabel}
      className="mx-4 mt-3 mb-1"
      data-testid="finyk-manual-expense-conflict-banner"
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleDismissAll}
        >
          {t.dismiss}
        </Button>
      }
    >
      <h3>
        {conflicts.length} {noun} {t.titleSuffix}
      </h3>
      <p className="mt-0.5 font-normal text-muted">{t.body}</p>
    </Notice>
  );
}
