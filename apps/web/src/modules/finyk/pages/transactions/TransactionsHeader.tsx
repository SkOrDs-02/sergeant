import { useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { IconButton } from "@shared/components/ui/IconButton";
import { messages } from "@shared/i18n";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import {
  MonthPickSheet,
  PeriodNav,
} from "../../components/analytics/PeriodNav";

export interface TransactionsHeaderProps {
  monthLabel: string;
  isCurrentMonth: boolean;
  goMonth: (delta: number) => void;
  selectMode: boolean;
  exitSelectMode: () => void;
  setSelectMode: (v: boolean) => void;
  /** Рядок пошуку з фільтрами відкрито. */
  searchOpen: boolean;
  onToggleSearch: () => void;
  /** Batch selection size — drives the inline "Обери транзакції" hint. */
  selectedCount?: number;
  /** «Обрати всі» операції видимого списку. */
  onSelectAll?: (() => void) | undefined;
  /** Підписи місяців від поточного назад для аркуша вибору. */
  recentMonths?: readonly string[];
  /** Скільки місяців тому обраний місяць. */
  monthsBack?: number;
}

const copy = messages.finyk.analyticsPage;
const listCopy = finykOpsMessages.list;

/** «1 прихована», «3 приховані», «5 прихованих» (операція — жіночий рід). */
const HIDDEN_FORMS = {
  one: "прихована",
  few: "приховані",
  many: "прихованих",
} as const;

/**
 * Шапка «Операцій» (макет решти екранів, рішення власника 2026-12-22): місяць
 * ліворуч, праворуч два значки, пошук і вибір кількох. Приховані й експорт
 * стоять у відкритому рядку пошуку ({@link TransactionsListActions}). У режимі
 * вибору весь рядок займають хрестик, «Обрано N» і «Обрати всі».
 */
export function TransactionsHeader({
  monthLabel,
  isCurrentMonth,
  goMonth,
  selectMode,
  exitSelectMode,
  setSelectMode,
  searchOpen,
  onToggleSearch,
  selectedCount = 0,
  onSelectAll,
  recentMonths = [monthLabel],
  monthsBack = 0,
}: TransactionsHeaderProps) {
  const [picking, setPicking] = useState(false);
  if (selectMode) {
    return (
      <div className="-ml-3 flex min-h-11 flex-wrap items-center gap-1">
        <IconButton
          variant="ghost"
          aria-label={listCopy.exitSelect}
          onClick={exitSelectMode}
        >
          <Icon name="close" size="md" />
        </IconButton>
        <h2
          className="min-w-0 flex-[1_1_7rem] text-style-title text-text [overflow-wrap:anywhere]"
          aria-live="polite"
        >
          {selectedCount > 0
            ? listCopy.selectedCount.replace("{n}", String(selectedCount))
            : listCopy.selectPrompt}
        </h2>
        {onSelectAll && (
          <Button
            variant="text"
            className="ml-auto -mr-2"
            onClick={onSelectAll}
          >
            {listCopy.selectAll}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <div className="-ml-3 min-w-0">
        <PeriodNav
          label={monthLabel}
          prevAria={copy.prev.month}
          nextAria={copy.next.month}
          pickAria={copy.choosePeriod}
          onPrev={() => goMonth(-1)}
          onNext={() => goMonth(1)}
          onPick={() => setPicking(true)}
          nextDisabled={isCurrentMonth}
        />
      </div>
      {picking && (
        <MonthPickSheet
          months={recentMonths}
          selectedBack={monthsBack}
          onClose={() => setPicking(false)}
          onPick={(back) => {
            setPicking(false);
            if (back !== monthsBack) goMonth(monthsBack - back);
          }}
        />
      )}
      <div className="-mr-3 flex items-center">
        <IconButton
          variant="ghost"
          aria-label={searchOpen ? listCopy.closeSearch : listCopy.openSearch}
          aria-expanded={searchOpen}
          onClick={onToggleSearch}
        >
          <Icon name={searchOpen ? "close" : "search"} size="md" />
        </IconButton>
        <IconButton
          variant="ghost"
          aria-label={listCopy.selectMany}
          onClick={() => setSelectMode(true)}
        >
          <Icon name="list-checks" size="md" />
        </IconButton>
      </div>
    </div>
  );
}

export interface TransactionsListActionsProps {
  showHidden: boolean;
  setShowHidden: (updater: (v: boolean) => boolean) => void;
  hiddenCount: number;
  onExportCsv: () => void;
  /**
   * Скільки рядків піде у файл. `0` ховає кнопку: порожній CSV із самою шапкою
   * виглядає як поламаний експорт, а не як порожній місяць.
   */
  exportCount: number;
}

/** Рідкісні дії над видимим списком: приховані операції та експорт у CSV. */
export function TransactionsListActions({
  showHidden,
  setShowHidden,
  hiddenCount,
  onExportCsv,
  exportCount,
}: TransactionsListActionsProps) {
  if (hiddenCount === 0 && exportCount === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hiddenCount > 0 && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowHidden((v) => !v)}
        >
          {showHidden
            ? "Сховати приховані"
            : `${hiddenCount} ${pluralUa(hiddenCount, HIDDEN_FORMS)}`}
        </Button>
      )}
      {exportCount > 0 && (
        <Button
          variant="outline"
          size="sm"
          onClick={onExportCsv}
          title={`Вивантажити ${exportCount} у CSV`}
          aria-label={`Експорт операцій у CSV: ${exportCount}`}
        >
          Експорт
        </Button>
      )}
    </div>
  );
}

export function ReviewToggle({
  filters,
}: {
  filters: {
    reviewCount: number;
    reviewOnly: boolean;
    setReviewOnly: (active: boolean) => void;
  };
}) {
  const {
    reviewCount: count,
    reviewOnly: active,
    setReviewOnly: onChange,
  } = filters;
  if (!active && count === 0) return null;
  return (
    <button
      type="button"
      className="min-h-11 text-style-caption text-text underline focus-ring"
      onClick={() => onChange(!active)}
    >
      {active
        ? messages.finyk.transactionReview.clear
        : messages.finyk.transactionReview.show}{" "}
      · {count}
    </button>
  );
}
