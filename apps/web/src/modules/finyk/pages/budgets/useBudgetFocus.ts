import { useState, useEffect, useRef } from "react";
import type {
  LimitBudget,
  GoalBudget,
} from "@sergeant/finyk-domain/domain/types";
import { HIGHLIGHT_CLEAR_MS } from "@shared/lib/ui/timeouts";
import { motionScrollBehavior } from "@shared/lib/ui/motion";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { useToast } from "@shared/hooks/useToast";
import { finykLimitPeriodKey } from "@sergeant/finyk-domain/domain/limitPush";
import { isGoalArchived } from "../../lib/goalContributions";
type PendingFocus =
  /** `key`: id категорії (deep-link) або id щойно доданого ліміту. */
  { kind: "limit"; key: string } | { kind: "goal"; id: string };

interface Options {
  focusLimitId: string | null;
  focusLimitPeriod: string | null;
  focusGoalId: string | null;
  limitBudgets: readonly LimitBudget[];
  goalBudgets: readonly GoalBudget[];
  waiting: boolean;
  nowMs: number;
  clearCatParam: () => void;
}
export function useBudgetFocus({
  focusLimitId,
  focusLimitPeriod,
  focusGoalId,
  limitBudgets,
  goalBudgets,
  waiting,
  nowMs,
  clearCatParam,
}: Options) {
  const toast = useToast();
  const firstPull = useFirstCloudPullPhase();
  const limitCardRefs = useRef(new Map<string, HTMLDivElement | null>());
  const goalCardRefs = useRef(new Map<string, HTMLDivElement | null>());
  const [highlightedLimitKey, setHighlightedLimitKey] = useState<string | null>(
    null,
  );
  const [highlightedGoalId, setHighlightedGoalId] = useState<string | null>(
    null,
  );
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null);

  const key =
    !waiting && firstPull !== "loading" && (focusLimitId || focusGoalId)
      ? JSON.stringify([focusLimitId, focusLimitPeriod, focusGoalId])
      : null;
  const [handled, setHandled] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  if (handled !== key) {
    setHandled(key);
    setNotice(null);
    if (key && focusLimitId) {
      const limit = limitBudgets.find((b) => b.id === focusLimitId);
      if (!limit) setNotice("Не вдалося знайти ліміт у плані.");
      else if (
        focusLimitPeriod &&
        finykLimitPeriodKey(limit, nowMs) !== focusLimitPeriod
      )
        setNotice(
          "Сповіщення стосується іншого періоду. У плані показано поточний.",
        );
      else setPendingFocus({ kind: "limit", key: "limit:" + focusLimitId });
    } else if (key && focusGoalId) {
      const goal = goalBudgets.find((b) => b.id === focusGoalId);
      if (!goal) setNotice("Не вдалося знайти ціль у плані.");
      else if (isGoalArchived(goal)) setNotice("Ця ціль в архіві.");
      else setPendingFocus({ kind: "goal", id: focusGoalId });
    }
  }
  const consumed = useRef<string | null>(null);
  useEffect(() => {
    if (consumed.current === key) return;
    consumed.current = key;
    if (!key) return;
    if (notice) toast.info(notice);
    clearCatParam();
  }, [key, notice, clearCatParam, toast]);
  useEffect(() => {
    if (!pendingFocus) return;
    // Дочекатись рендеру картки.
    const raf = requestAnimationFrame(() => {
      const node =
        pendingFocus.kind === "limit"
          ? limitCardRefs.current.get(pendingFocus.key)
          : goalCardRefs.current.get(pendingFocus.id);
      if (node) {
        node.scrollIntoView?.({
          behavior: motionScrollBehavior(),
          block: "center",
        });
        if (pendingFocus.kind === "limit") {
          setHighlightedLimitKey(pendingFocus.key);
        } else {
          setHighlightedGoalId(pendingFocus.id);
        }
      }
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingFocus]);
  useEffect(() => {
    if (!highlightedLimitKey) return;
    const t = setTimeout(
      () => setHighlightedLimitKey(null),
      HIGHLIGHT_CLEAR_MS,
    );
    return () => clearTimeout(t);
  }, [highlightedLimitKey]);
  useEffect(() => {
    if (!highlightedGoalId) return;
    const t = setTimeout(() => setHighlightedGoalId(null), HIGHLIGHT_CLEAR_MS);
    return () => clearTimeout(t);
  }, [highlightedGoalId]);

  return {
    limitCardRefs,
    goalCardRefs,
    highlightedLimitKey,
    highlightedGoalId,
    setPendingFocus,
  };
}
