/**
 * Купа «Закрито» — друга купа осі дії (A1, спека `hub-action-axis.md`), у
 * формі мови H (redesign v3): заголовок `muted`, назва 600, факт другим сірим.
 * Порожня купа не рендериться: «закрито 0» — це не стан, а відсутність.
 *
 * Два джерела рядків: твердження модулів (`closedToday.ts`, одне на
 * активний модуль; тап відкриває модуль) і нагадування, сховані до завтра
 * хрестиком («Повернути» ставить їх назад). Сховане не зроблене: такий рядок
 * без галочки, з підписом «Нагадування приховано до завтра», і в лічильник
 * не входить (рішення власника 2026-12-22). Зроблені кроки онбордингу сюди
 * більше не потрапляють: це не справи дня, а в лічильнику «закрито N» вони
 * перебивали справжні (рішення власника 2026-12-14).
 *
 * Last validated: 2026-12-22
 * Status: Active
 */
import { useMemo } from "react";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useAnnounce } from "@shared/components/ui/ScreenReaderAnnouncer";
import { coreMessages } from "@shared/i18n/uk.core";
import { computeClosedToday } from "./closedToday";
import type { NowItem } from "./nowItems";
import type { Rec } from "../../lib/recommendationEngine";

export interface ClosedTodayPileProps {
  activeModules: readonly string[];
  recs: readonly Rec[];
  onOpenModule: (module: string) => void;
  /** Тік сховища з батька — перерахувати після запису в модулі. */
  storageBump?: number | undefined;
  /** Нагадування, сховані сьогодні хрестиком. */
  checked?: readonly NowItem[] | undefined;
  /** Повертає сховане нагадування. */
  onUncheck?: ((item: NowItem) => void) | undefined;
  /** «Зараз» уже каже, що всі звички закрито: другий рядок про те саме зайвий. */
  habitsClosed?: boolean | undefined;
}

const ROW = "flex min-h-11 w-full items-center gap-3 py-1.5 text-left";

export function ClosedTodayPile({
  activeModules,
  recs,
  onOpenModule,
  storageBump,
  checked = [],
  onUncheck,
  habitsClosed = false,
}: ClosedTodayPileProps) {
  const { announce } = useAnnounce();
  const items = useMemo(() => {
    void storageBump; // storage-write tick — перерахувати після запису
    return computeClosedToday({ activeModules, recs }).filter(
      (item) => !(habitsClosed && item.module === "routine"),
    );
  }, [activeModules, recs, storageBump, habitsClosed]);
  if (items.length + checked.length === 0) return null;

  // Рядок розмонтовується разом зі сфокусованою кнопкою (останній ще й
  // прибирає всю купу), тож фокус іде в «Зараз», куди повертається пункт.
  const handleUncheck = (item: NowItem) => {
    document.getElementById("now-pile-heading")?.focus({ preventScroll: true });
    onUncheck?.(item);
    announce(coreMessages.hub.closedPile.unchecked);
  };

  return (
    <section aria-labelledby="closed-pile-heading">
      <SectionHeading
        as="h2"
        size="lg"
        variant="muted"
        id="closed-pile-heading"
        meta={items.length > 0 ? items.length : undefined}
      >
        {coreMessages.hub.closedPile.heading}
      </SectionHeading>
      <ul className="mt-1">
        {items.map((item) => (
          <li key={item.module}>
            <button
              type="button"
              data-testid="closed-row"
              onClick={() => onOpenModule(item.module)}
              className={cn(ROW, "rounded-lg focus-ring")}
            >
              <Icon name="check" size="sm" className="text-text" aria-hidden />
              <span className="text-style-body font-semibold text-text">
                {item.label}
              </span>
              <span className="ml-auto text-right text-style-label tnum text-muted">
                {item.value
                  ? `${item.statement} · ${item.value}`
                  : item.statement}
              </span>
            </button>
          </li>
        ))}
        {checked.map((item) => (
          <li key={item.id} data-testid="hidden-now-row" className={ROW}>
            <span className="min-w-0 flex-1">
              <span className="block text-style-body font-semibold leading-snug text-text">
                {item.title}
              </span>
              <span className="mt-0.5 block text-style-label text-muted">
                {item.pauseSince !== undefined
                  ? coreMessages.hub.nowPile.hiddenPause
                  : coreMessages.hub.closedPile.hidden}
              </span>
            </span>
            <Button
              variant="text"
              className="-mr-2 shrink-0"
              aria-label={`${coreMessages.hub.closedPile.uncheck}: ${item.title}`}
              onClick={() => handleUncheck(item)}
            >
              {coreMessages.hub.closedPile.uncheck}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
