/** @status Active */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { AddAction } from "@shared/components/ui/CornerAction";

const Layout = createContext<{
  page: string;
  slot: HTMLDivElement | null;
  setSlot: (slot: HTMLDivElement | null) => void;
  setEnd: (end: HTMLSpanElement | null) => void;
} | null>(null);

// Коли видно край прокручуваного вмісту, його кінцевий відступ повністю
// вміщує кнопку. Інакше «+» живе у шапці, поза сумами й діями рядків.
export function FinykAddLayout({
  page,
  children,
}: {
  page: string;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [end, setEnd] = useState<HTMLSpanElement | null>(null);
  const [visibleEnd, setVisibleEnd] = useState<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!end || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const latest = entries.at(-1);
      setVisibleEnd(latest?.isIntersecting ? end : null);
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [end]);
  const value = useMemo(
    () => ({
      page,
      setSlot,
      setEnd,
      slot: end && visibleEnd === end ? null : slot,
    }),
    [page, end, visibleEnd, slot],
  );
  return <Layout.Provider value={value}>{children}</Layout.Provider>;
}

export function FinykAddSlot() {
  const layout = useContext(Layout);
  return <div ref={layout?.setSlot} className="empty:hidden" />;
}

export function FinykContentEnd() {
  const layout = useContext(Layout);
  return (
    <span
      ref={layout?.setEnd}
      aria-hidden
      className="pointer-events-none absolute bottom-0 right-0 my-0 h-1 w-px"
    />
  );
}

export function FinykAddAction(
  props: Omit<
    ComponentProps<typeof AddAction>,
    "className" | "docked" | "compactSlot"
  >,
) {
  const layout = useContext(Layout);
  return (
    <AddAction
      key={layout?.page}
      {...props}
      docked={false}
      compactSlot={layout?.slot ?? null}
      className="my-0 max-w-4xl pt-2"
    />
  );
}
