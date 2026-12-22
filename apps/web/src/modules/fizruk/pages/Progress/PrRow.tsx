/**
 * Last validated: 2026-12-22
 * Status: Active
 */
import type { ReactNode } from "react";
import { NavRow } from "@shared/components/ui/NavRow";

/** Роздільник фактів у рядку рекорду; скрінрідеру не потрібен. */
export function PrDot() {
  return <span aria-hidden>{" · "}</span>;
}

/**
 * Рядок рекорду: назва, факти, число, шеврон на сторінку вправи. Один
 * компонент і для силових, і для групи «Час і дистанція».
 */
export function PrRow({
  name,
  value,
  facts,
  footer,
  onSelect,
}: {
  name: string;
  /** Головне число праворуч. */
  value: ReactNode;
  /** Факти під назвою (дата, оцінка, позначки). */
  facts: ReactNode;
  /** Додатковий блок під рядком (шкала повернення силових). */
  footer?: ReactNode;
  onSelect: () => void;
}) {
  return (
    <li>
      <NavRow
        title={name}
        caption={facts}
        value={<span className="font-semibold text-text">{value}</span>}
        onClick={onSelect}
      />
      {footer && <div className="pb-3">{footer}</div>}
    </li>
  );
}
