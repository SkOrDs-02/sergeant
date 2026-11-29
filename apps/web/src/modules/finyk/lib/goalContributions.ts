/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті хелпери записів цілей накопичення: зняття (відʼємний внесок), архів і
 * людський підпис дати внеску. Без React і без сховища.
 */
import { sumGoalContributions } from "@sergeant/finyk-domain/domain/budget";
import type {
  GoalBudget,
  GoalContribution,
} from "@sergeant/finyk-domain/domain/types";
import { formatDayMonth } from "@shared/lib/time/formatDate";

/** Ціль із необовʼязковою датою переносу в архів (`YYYY-MM-DD`, Київ). */
export type ArchivableGoal = GoalBudget & { archivedAt?: string | undefined };

/**
 * Зняття з цілі це внесок із відʼємною `amountUah` у тому ж масиві
 * `contributions`: `sumGoalContributions` у домені вже сумує знак.
 */
export function isWithdrawal(c: { amountUah: number }): boolean {
  return Number(c.amountUah) < 0;
}

/** Скільки можна зняти: лише те, що відкладено вручну (банку не торкаємось). */
export function maxWithdrawable(
  contributions: readonly GoalContribution[] | null | undefined,
): number {
  return Math.max(0, sumGoalContributions(contributions));
}

/** Показ прогресу не опускається нижче нуля, навіть коли внески разом відʼємні. */
export function clampSaved(saved: number): number {
  return Math.max(0, saved);
}

export function isGoalArchived(goal: object): boolean {
  const at = (goal as { archivedAt?: unknown }).archivedAt;
  return typeof at === "string" && at !== "";
}

/** Ціль з виставленою чи знятою `archivedAt`; решта полів без змін. */
export function withArchivedAt<G extends GoalBudget>(
  goal: G,
  archivedAt: string | undefined,
): G {
  const { archivedAt: _drop, ...rest } = goal as G & { archivedAt?: string };
  void _drop;
  return (archivedAt ? { ...rest, archivedAt } : rest) as G;
}

/**
 * `14 листопада` для дати поточного року і `14 листопада 2025` для іншого.
 * Вхід `YYYY-MM-DD`; нечитабельний рядок повертається як є, не `Invalid Date`.
 */
export function formatContributionDate(iso: string, todayIso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d));
  const label = formatDayMonth(date);
  if (!label) return iso;
  return y === todayIso.slice(0, 4) ? label : `${label} ${y}`;
}
