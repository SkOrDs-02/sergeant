/**
 * Last validated: 2026-07-20
 * Status: Active
 *
 * Thin `@tanstack/react-virtual` wrapper replacing `react-virtuoso`
 * for fixed-height-ish lists (S10-T2 bundle cut).
 *
 * AI-CONTEXT: із зовнішнім `scrollElement` список рідко стоїть на самому
 * верху скрол-контейнера: над ним заголовок, пошук, картки пропозицій. Без
 * `scrollMargin` віртуалізатор вважає, що рядок 0 починається на scrollTop 0,
 * і рахує видиме вікно зі зсувом на висоту всього, що вище: верхні рядки
 * на екрані не рендеряться, і при скролі «зникає верхня третина» (Фінік,
 * операції під п'ятьма картками «Схоже на купівлю ОВДП», фідбек власника
 * 2026-11-30). Тому відступ списку від початку контенту міряється і
 * переміряється, коли щось вище змінює висоту.
 */

import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { measureElement, useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@shared/lib/ui/cn";

export interface VirtualListProps<T> {
  items: readonly T[];
  /** Estimated row height in px (used for initial layout). */
  estimateSize: number | ((index: number) => number);
  /**
   * Вид рядка для навчання оцінки: середня виміряна висота виду замінює
   * `estimateSize` для ще не виміряних рядків.
   *
   * AI-CONTEXT: на iOS віртуалізатор не чіпає `scrollTop` під час інерції, а
   * накопичує різницю «виміряне мінус оцінка» рядків над екраном і застосовує
   * її одним рухом після зупинки. Статична оцінка розходиться з реальною
   * висотою (розмір шрифту, coarse pointer), і сторінка «прострибувала»
   * (фідбек власника 2026-12-22).
   */
  sizeKind?: (index: number) => string;
  /** Fixed viewport height. Omit when using an external scroll parent. */
  height?: number | string;
  /**
   * Висота за вмістом, але не більше за цю межу: контейнер росте до
   * ВИМІРЯНОЇ суми рядків, а не до оцінки. Фіксована `height`, порахована з
   * `estimateSize`, обрізала рядок, вищий за оцінку (журнал їжі, 2026-11-30).
   */
  maxHeight?: number;
  /** External scroll element (e.g. PullToRefresh scroll parent). */
  scrollElement?: HTMLElement | null;
  initialOffset?: number;
  overscan?: number;
  className?: string;
  style?: CSSProperties;
  getItemKey?: (index: number, item: T) => string | number;
  children: (item: T, index: number) => ReactNode;
}

export function VirtualList<T>({
  items,
  estimateSize,
  sizeKind,
  height,
  maxHeight,
  scrollElement,
  initialOffset = 0,
  overscan = 8,
  className,
  style,
  getItemKey,
  children,
}: VirtualListProps<T>) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const getScrollElement = () => scrollElement ?? internalRef.current;
  const [scrollMargin, setScrollMargin] = useState(0);
  const measuredKinds = useRef(new Map<string, { sum: number; n: number }>());

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!scrollElement || !list) {
      setScrollMargin(0);
      return;
    }
    const measure = () => {
      const offset =
        list.getBoundingClientRect().top -
        scrollElement.getBoundingClientRect().top +
        scrollElement.scrollTop;
      const next = Math.max(0, Math.round(offset));
      setScrollMargin((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // Відступ змінюється, коли росте/зменшується будь-що вище списку, а
    // це видно як зміну розміру предків між списком і скрол-контейнером.
    const observer = new ResizeObserver(measure);
    for (
      let el: HTMLElement | null = list.parentElement;
      el && el !== scrollElement;
      el = el.parentElement
    ) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [scrollElement]);

  // eslint-disable-next-line react-hooks/incompatible-library -- useVirtualizer returns measurement callbacks that React Compiler cannot safely memoize; this is a known @tanstack/react-virtual + React Compiler interop constraint.
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement,
    estimateSize: (index) => {
      const seen = sizeKind && measuredKinds.current.get(sizeKind(index));
      if (seen) return seen.sum / seen.n;
      return typeof estimateSize === "function"
        ? estimateSize(index)
        : estimateSize;
    },
    initialOffset,
    overscan,
    scrollMargin,
    ...(sizeKind
      ? {
          measureElement: (el, entry, instance) => {
            const size = measureElement(el, entry, instance);
            const kind = sizeKind(instance.indexFromElement(el));
            const seen = measuredKinds.current.get(kind) ?? { sum: 0, n: 0 };
            measuredKinds.current.set(kind, {
              sum: seen.sum + size,
              n: seen.n + 1,
            });
            return size;
          },
        }
      : {}),
    // Conditional spread avoids passing `getItemKey: undefined` which
    // @tanstack/react-virtual rejects under `exactOptionalPropertyTypes`.
    ...(getItemKey
      ? {
          getItemKey: (index: number) => {
            const item = items[index];
            return item === undefined ? index : getItemKey(index, item);
          },
        }
      : {}),
  });

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollElement ? undefined : internalRef}
      // Прокручує зовнішній елемент: власний overflow лише зрізав би рамку фокуса.
      className={cn(!scrollElement && "overflow-y-auto", className)}
      style={{
        height: scrollElement
          ? undefined
          : maxHeight !== undefined
            ? Math.min(virtualizer.getTotalSize(), maxHeight)
            : height,
        ...style,
      }}
    >
      <div
        ref={listRef}
        className="relative w-full"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualItems.map((virtualRow) => {
          const item = items[virtualRow.index];
          if (item === undefined) return null;
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              // Наступний рядок лежить вище в шарах і накрив би рамку знизу.
              className="absolute top-0 left-0 w-full has-[:focus-visible]:z-10"
              style={{
                transform: `translateY(${virtualRow.start - scrollMargin}px)`,
              }}
            >
              {children(item, virtualRow.index)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
