/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Замінник порожнього стану Рутини, поки порожнеча ще неправдива.
 *
 * AI-CONTEXT: два незалежні «ще не знаємо». (1) Локальний read-boot SQLite не
 * дав першого рішення: теплий кеш порожній, хоч на диску звички є (гість
 * бачив «Звичок ще немає» ~3,3 с після кожного перезавантаження). Це чекає
 * `useRoutineReadBootPending`. (2) Копія не наздогнала акаунт — це вже
 * `FirstCloudPullGate` (журнал 2026-11-26 п.4). Поки йде перший pull, його
 * текст «Завантажую з хмари…» точніший, тож локальний стан показуємо лише
 * коли хмарна фаза `idle`: інакше підпис стрибав би між двома рядками.
 * Стеля й вихід при збої буту — у `lib/readBootState.ts`.
 */
import type { ReactNode } from "react";
import {
  EmptyState,
  FirstCloudPullGate,
} from "@shared/components/ui/EmptyState";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { useRoutineReadBootPending } from "../hooks/useRoutineReadBootPending";

export const ROUTINE_LOCAL_LOADING_TITLE = "Завантажую звички…";

export interface RoutineEmptyGateProps {
  /** Звичайний порожній стан: показується, коли читати вже нічого. */
  children: ReactNode;
  compact?: boolean | undefined;
  className?: string | undefined;
}

export function RoutineEmptyGate({
  children,
  compact = false,
  className,
}: RoutineEmptyGateProps) {
  const localPending = useRoutineReadBootPending();
  const cloudPhase = useFirstCloudPullPhase();
  if (localPending && cloudPhase === "idle") {
    return (
      <EmptyState
        title={ROUTINE_LOCAL_LOADING_TITLE}
        size={compact ? "sm" : "md"}
        className={className}
      />
    );
  }
  return (
    <FirstCloudPullGate compact={compact} className={className}>
      {children}
    </FirstCloudPullGate>
  );
}
