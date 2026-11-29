import { Card } from "@shared/components/ui/Card";
import { useMemo } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { toKyivISODate } from "@sergeant/shared";
import { cn } from "@shared/lib/ui/cn";
import type { MonoJarDto } from "@shared/api";
import {
  calculateGoalProgress,
  calculateGoalSavedAmount,
  getGoalMonthlyLabel,
  migrateGoalSavedAmountToContribution,
  sumGoalContributions,
} from "@sergeant/finyk-domain/domain/budget";
import type { Budget, GoalBudget } from "@sergeant/finyk-domain/domain/types";
import { GoalBudgetCard } from "../../components/budgets/GoalBudgetCard";
import { maskAmountsInText } from "../../lib/balanceVisibility";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import type { useToast } from "@shared/hooks/useToast";

export interface BudgetsGoalsSectionProps {
  goalsOpen: boolean;
  toggleGoals: () => void;
  goalBudgets: GoalBudget[];
  budgets: Budget[];
  setBudgets: Dispatch<SetStateAction<Budget[]>>;
  /** «Приховати суми» (PR-F3) — прокидається в кожну `GoalBudgetCard`. */
  showBalance?: boolean;
  editIdx: number | null;
  setEditIdx: Dispatch<SetStateAction<number | null>>;
  now: Date;
  toast: ReturnType<typeof useToast>;
  /** Банки Monobank юзера — для розрахунку прогресу і дропдауна привʼязки. */
  jars?: readonly MonoJarDto[];
  /** Щойно додана ціль: коротка підсвітка (як у лімітів із deep-link). */
  highlightedGoalId?: string | null;
  /** id цілі → вузол картки; потрібен сторінці, щоб проскролити до нової. */
  goalCardRefs?: MutableRefObject<Map<string, HTMLDivElement | null>>;
}

/**
 * Collapsible "Цілі накопичення" section: header toggle, empty state, and
 * the list of {@link GoalBudgetCard}s with edit/save/delete handlers.
 *
 * Прогрес кожної цілі (goal-progress-auto-sync) рахується тут:
 * `баланс привʼязаної банки + сума ручних поповнень`. Стара ціль з
 * `savedAmount > 0` і без `contributions` мігрується "на льоту"
 * (`migrateGoalSavedAmountToContribution`) — без запису назад у storage
 * (persist трапляється органічно на перший add/delete-поповнення через
 * `setBudgets`, ponytail: skip окрему background-міграцію, додати якщо
 * знадобиться примусова реконсиляція).
 *
 * Goal cards are simpler than limits — no proactive advice, no deep-link
 * highlight — so this component only owns the collapsible chrome and the
 * per-card handler wiring.
 */
export function BudgetsGoalsSection({
  goalsOpen,
  toggleGoals,
  goalBudgets,
  budgets,
  setBudgets,
  showBalance = true,
  editIdx,
  setEditIdx,
  now,
  toast,
  jars = [],
  highlightedGoalId = null,
  goalCardRefs,
}: BudgetsGoalsSectionProps) {
  const migrationDate = toKyivISODate(now);

  const jarsById = useMemo(
    () => new Map(jars.map((j) => [j.monoJarId, j])),
    [jars],
  );
  const jarOptions = useMemo(
    () =>
      jars.map((j) => ({
        id: j.monoJarId,
        label: j.title?.trim() || j.monoJarId,
      })),
    [jars],
  );

  return (
    <Card padding="none" className="px-4">
      <button
        type="button"
        onClick={toggleGoals}
        aria-expanded={goalsOpen}
        className="w-full flex items-center justify-between gap-3 py-3 text-left bg-panel hover:bg-line/40 transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0">
          <SectionHeading
            as="span"
            size="lg"
            className="mb-0! normal-case tracking-normal"
            variant="text"
          >
            Цілі накопичення
            {goalBudgets.length > 0 && (
              <span className="ml-1 text-subtle font-normal">
                ({goalBudgets.length})
              </span>
            )}
          </SectionHeading>
        </span>
        <MorphChevron open={goalsOpen} className="text-subtle" />
      </button>
      {goalsOpen && goalBudgets.length === 0 && (
        <EmptyState
          compact
          title="Поки немає цілей"
          description="Постав ціль накопичення."
        />
      )}
      {goalsOpen &&
        goalBudgets.map((b, i) => {
          // `b` is a `GoalBudget` (union narrowed by `getGoalBudgets`), so
          // goal fields are read type-safely — no more `(b as { … }).x`
          // unknown casts (page-audit-05 F15).
          const migrated = migrateGoalSavedAmountToContribution(
            b,
            migrationDate,
          );
          const linkedJar = b.linkedJarId
            ? jarsById.get(b.linkedJarId)
            : undefined;
          // Monobank balances are minor units (копійки) — convert to UAH
          // before combining with contributions (Hard Rule money invariant).
          const jarBalanceUah =
            linkedJar?.balance != null ? linkedJar.balance / 100 : undefined;
          const fromContributions = sumGoalContributions(
            migrated.contributions,
          );
          const saved = calculateGoalSavedAmount({
            contributions: migrated.contributions,
            linkedJarBalanceUah: jarBalanceUah,
          });
          const goalInput = {
            targetAmount: b.targetAmount,
            savedAmount: saved,
            targetDate: b.targetDate,
          };
          const cardBudget = {
            id: b.id,
            type: "goal" as const,
            emoji: b.emoji,
            name: b.name,
            targetAmount: b.targetAmount,
            targetDate: b.targetDate,
          };
          const progress = calculateGoalProgress(goalInput, now);
          // PR-F3 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): підпис
          // «Потрібно відкладати: N ₴/міс.» це доменний рядок із сумою, і він
          // єдиний на картці цілі ішов повз «Приховати суми».
          const rawMonthlyLabel = getGoalMonthlyLabel(progress);
          const monthlyLabel =
            rawMonthlyLabel === null
              ? null
              : maskAmountsInText(rawMonthlyLabel, !showBalance);
          const globalIdx = budgets.indexOf(b);
          const isEditing = editIdx === globalIdx;
          return (
            <div
              key={b.id || i}
              ref={(node) => {
                if (!goalCardRefs || !b.id) return;
                if (node) goalCardRefs.current.set(b.id, node);
                else goalCardRefs.current.delete(b.id);
              }}
              className={cn(
                "rounded-panel transition-shadow duration-slow",
                highlightedGoalId != null &&
                  highlightedGoalId === b.id &&
                  "ring-2 ring-finyk/60 ring-offset-2 ring-offset-bg",
              )}
            >
              <GoalBudgetCard
                budget={cardBudget}
                showBalance={showBalance}
                saved={progress.saved}
                pct={progress.pct}
                daysLeft={progress.daysLeft}
                monthlyLabel={monthlyLabel}
                fromJar={jarBalanceUah ?? 0}
                fromContributions={fromContributions}
                contributions={migrated.contributions}
                linkedJarId={b.linkedJarId ?? ""}
                linkedJarLabel={
                  linkedJar?.title?.trim() || linkedJar?.monoJarId
                }
                jars={jarOptions}
                isEditing={isEditing}
                onBeginEdit={() => setEditIdx(globalIdx)}
                onAddContribution={(amountUah, note) =>
                  setBudgets((bs) =>
                    bs.map((x, j) => {
                      if (j !== globalIdx || x.type !== "goal") return x;
                      const base = migrateGoalSavedAmountToContribution(
                        x,
                        migrationDate,
                      );
                      return {
                        ...base,
                        contributions: [
                          ...base.contributions,
                          {
                            id: crypto.randomUUID(),
                            amountUah,
                            // eslint-disable-next-line no-restricted-syntax -- wall-clock instant passed straight into Kyiv-time helper toKyivISODate
                            date: toKyivISODate(new Date()),
                            note,
                          },
                        ],
                      };
                    }),
                  )
                }
                onDeleteContribution={(contributionId) =>
                  setBudgets((bs) =>
                    bs.map((x, j) => {
                      if (j !== globalIdx || x.type !== "goal") return x;
                      const base = migrateGoalSavedAmountToContribution(
                        x,
                        migrationDate,
                      );
                      return {
                        ...base,
                        contributions: base.contributions.filter(
                          (c) => c.id !== contributionId,
                        ),
                      };
                    }),
                  )
                }
                onCancel={() => setEditIdx(null)}
                onSave={(draft) => {
                  setBudgets((bs) =>
                    bs.map((x, j) => {
                      if (j !== globalIdx || x.type !== "goal") return x;
                      const { targetDate: _t, linkedJarId: _l, ...rest } = x;
                      return {
                        ...rest,
                        name: draft.name,
                        targetAmount: draft.targetAmount,
                        ...(draft.targetDate
                          ? { targetDate: draft.targetDate }
                          : {}),
                        ...(draft.linkedJarId
                          ? { linkedJarId: draft.linkedJarId }
                          : {}),
                      };
                    }),
                  );
                  setEditIdx(null);
                }}
                onDelete={() => {
                  const removed = b;
                  const removedIdx = globalIdx;
                  setBudgets((bs) => bs.filter((_, j) => j !== removedIdx));
                  setEditIdx(null);
                  showUndoToast(toast, {
                    msg: "Видалено ціль",
                    onUndo: () =>
                      setBudgets((bs) => {
                        const next = [...bs];
                        next.splice(removedIdx, 0, removed);
                        return next;
                      }),
                  });
                }}
              />
            </div>
          );
        })}
    </Card>
  );
}
