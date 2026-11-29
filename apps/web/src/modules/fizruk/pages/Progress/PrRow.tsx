/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import type { ReactNode } from "react";
import { Icon } from "@shared/components/ui/Icon";

/** Роздільник фактів у рядку рекорду; скрінрідеру не потрібен. */
export function PrDot() {
  return <span aria-hidden>{"· "}</span>;
}

interface PrRowProps {
  name: string;
  /** Головне число праворуч від назви. */
  value: ReactNode;
  /** Факти під назвою (дата, група, позначки), переносяться на вузькому екрані. */
  facts: ReactNode;
  /** Підпис правого краю рядка фактів (що саме є числом). */
  caption: string;
  /** Додатковий блок під фактами (шкала повернення силових). */
  footer?: ReactNode;
  onSelect: () => void;
}

/**
 * Рядок PR-борду: назва, число, факти, шеврон на сторінку вправи. Один
 * компонент і для силових, і для групи «Час і дистанція», щоб рядки не
 * розходились (фідбек власника 2026-11-19: рядок короткий, деталі на сторінці
 * вправи, куди веде тап).
 */
export function PrRow({
  name,
  value,
  facts,
  caption,
  footer,
  onSelect,
}: PrRowProps) {
  return (
    <button
      type="button"
      className="focus-ring flex w-full items-center gap-3 text-left rounded-lg p-3 min-h-[44px] bg-panelHi hover:bg-bg transition-colors"
      onClick={onSelect}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-style-label font-semibold text-text truncate">
            {name}
          </div>
          <div className="shrink-0 text-style-label font-semibold text-text tabular-nums">
            {value}
          </div>
        </div>
        {/*
          П4 — `flex-wrap` + `min-w-0`, щоб усі факти рядка переносились, а не
          обрізались на вузькому екрані.
        */}
        <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 mt-0.5 min-w-0 text-style-caption text-muted">
          {facts}
          <span className="ml-auto shrink-0 text-subtle">{caption}</span>
        </div>
        {footer}
      </div>
      <Icon
        name="chevron-right"
        size={18}
        className="shrink-0 text-subtle"
        aria-hidden
      />
    </button>
  );
}
