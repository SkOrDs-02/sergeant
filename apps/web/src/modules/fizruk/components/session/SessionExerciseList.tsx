/**
 * Last validated: 2026-09-11
 * Status: Active
 */
import { useMemo, useState } from "react";
import { focusFallbackProps } from "@shared/lib/ui/focusFallback";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { SESSION_FOCUS_FALLBACK } from "./focusFallback";
import type { WorkoutGroup, WorkoutItem } from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import {
  DropdownMenu,
  type DropdownMenuItem,
} from "@shared/components/ui/DropdownMenu";
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import {
  hasCountedProgress,
  moveBlockedReason,
  type ReplacementExercise,
} from "../../lib/sessionItemOps";
import { ReplaceExerciseSheet } from "./ReplaceExerciseSheet";
import { fmtLoose } from "../../lib/numberFmt";
import type { LastByExerciseEntry } from "../workouts/WorkoutItemLastTimeHint";
import {
  referenceLabel,
  filterNonEmptyStrengthSets,
} from "../workouts/WorkoutItemLastTimeHint";
import { isSetDone } from "../workouts/WorkoutSetRow";
import { itemMeasure, itemUsesSetRows } from "@sergeant/fizruk-domain/domain";
import {
  formatClockMinSec,
  formatDistanceHuman,
  formatMeasureSets,
} from "../../lib/measureFormat";
import { summarizeRecoveryChip } from "../workouts/WorkoutItemRecoveryChip";
import {
  groupMemberPosition,
  itemStates,
  setsProgressLabel,
  type SessionItemState,
} from "./sessionLib";

const copy = messages.fizruk.sessionReorder;

export interface SessionExerciseListProps {
  items: WorkoutItem[];
  groupOf: Map<string, WorkoutGroup>;
  isReadOnly: boolean;
  lastByExerciseId: Record<string, unknown>;
  recBy: Record<string, unknown>;
  /** Активні позначки травми (ADR-0083) для чипа відновлення. */
  injurySites: ReadonlySet<InjurySiteId>;
  onOpenItem: (itemId: string) => void;
  onAddExercise: () => void;
  /** Режим вибору для суперсету: рядки стають чекбоксами. */
  selectMode: boolean;
  selected: Set<string>;
  onToggleSelect: (itemId: string) => void;
  /** Порядок: -1 вище, +1 нижче. Без пропа меню порядку не показується. */
  onMoveItem?:
    | ((
        itemId: string,
        direction: -1 | 1,
        groups: readonly WorkoutGroup[],
      ) => void)
    | undefined;
  /** Заміна вправи на місці (див. `useSessionItemEditing`). */
  onReplaceItem?:
    ((itemId: string, exercise: ReplacementExercise) => void) | undefined;
  /** Свіжі заміни втомлених вправ програми: `item.id` → вправа. */
  freshReplacements?: ReadonlyMap<string, ReplacementExercise> | undefined;
  /** Відкрити пікер каталогу в режимі заміни вправи `itemId`. */
  onBrowseCatalogForReplace?: ((itemId: string) => void) | undefined;
}

/**
 * Один короткий факт під назвою вправи — те, чого людині бракує, щоб
 * вирішити «відкривати чи ні»: скільки підходів зроблено, або ціль із
 * минулого разу, або біль. Один рядок, найважливіше першим.
 */
function rowSubline(
  it: WorkoutItem,
  state: SessionItemState,
  last: LastByExerciseEntry | undefined,
  recBy: Record<string, unknown>,
  injurySites: ReadonlySet<InjurySiteId>,
): { text: string; danger: boolean } {
  const ss = messages.fizruk.session;
  const rec = summarizeRecoveryChip(it, recBy, injurySites);
  if (rec?.tone === "red") return { text: rec.label, danger: true };
  if (itemUsesSetRows(it)) {
    const sets = it.sets || [];
    const doneSets = sets.filter((s) => isSetDone(s, it));
    const done = doneSets.length;
    const measure = itemMeasure(it);
    if (done > 0 || state === "done") {
      // Вага × повтори — останній підхід «80 кг × 8»; інші типи — підсумок
      // зарахованих («2 × 30 с», спека типу виміру).
      const lastDone = doneSets[doneSets.length - 1];
      const tail =
        measure !== "weight_reps"
          ? done > 0
            ? ` · ${formatMeasureSets(it) ?? ""}`
            : ""
          : lastDone
            ? ` · ${fmtLoose(lastDone.weightKg ?? 0)} кг × ${lastDone.reps}`
            : "";
      return {
        text: `${setsProgressLabel(done, sets.length)}${tail}`,
        danger: false,
      };
    }
    const ghost =
      measure === "weight_reps" && last?.type === "strength"
        ? filterNonEmptyStrengthSets(last.sets)[0]
        : undefined;
    if (ghost) {
      return {
        text: `${ss.lastTime}: ${fmtLoose(ghost.weightKg ?? 0)} кг × ${ghost.reps}${last?._startedAt ? " · " + referenceLabel(last) : ""}`,
        danger: false,
      };
    }
    return { text: setsProgressLabel(done, sets.length), danger: false };
  }
  if (it.type === "time") {
    return {
      text: it.durationSec
        ? formatClockMinSec(it.durationSec)
        : ss.cardioNoTime,
      danger: false,
    };
  }
  return {
    text: it.distanceM
      ? formatDistanceHuman(it.distanceM)
      : ss.cardioNoDistance,
    danger: false,
  };
}

/**
 * Огляд сесії як чекліст вправ (спека `fizruk-active-session.md`,
 * рішення 2): номер, назва, стан «зроблено / поточна / далі» і один факт.
 * Тап відкриває екран вправи. Суперсет позначений A1/A2 у рядках, без
 * окремого контейнера — межа групи тут не потрібна, бо підходів у списку
 * немає.
 */
export function SessionExerciseList({
  items,
  groupOf,
  isReadOnly,
  lastByExerciseId,
  recBy,
  injurySites,
  onOpenItem,
  onAddExercise,
  selectMode,
  selected,
  onToggleSelect,
  onMoveItem,
  onReplaceItem,
  freshReplacements,
  onBrowseCatalogForReplace,
}: SessionExerciseListProps) {
  const ss = messages.fizruk.session;
  const states = itemStates(items);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const replaceItem = items.find((x) => x.id === replaceId) ?? null;
  const sessionExerciseIds = useMemo(
    () => items.map((x) => x.exerciseId).filter(Boolean),
    [items],
  );
  const doneExerciseIds = useMemo(
    () => Object.keys(lastByExerciseId),
    [lastByExerciseId],
  );
  // Усі групи сесії (унікальні) для правил порядку: члени групи суміжні.
  const groups = useMemo(() => [...new Set(groupOf.values())], [groupOf]);
  const canEditRows =
    !isReadOnly && !selectMode && Boolean(onMoveItem || onReplaceItem);

  const rowMenu = (it: WorkoutItem): DropdownMenuItem[] => {
    const entries: DropdownMenuItem[] = [];
    const sr = (label: string) => (
      <>
        {label}
        <span className="sr-only">: {it.nameUk}</span>
      </>
    );
    if (onMoveItem && items.length > 1) {
      const move = (direction: -1 | 1, id: string, label: string) => {
        const blocked = moveBlockedReason(items, groups, it.id, direction);
        return {
          type: "item" as const,
          id,
          label: sr(label),
          textValue: label,
          disabled: blocked !== null,
          description: blocked === "group" ? copy.groupEdgeHint : undefined,
          onSelect: () => onMoveItem(it.id, direction, groups),
        };
      };
      entries.push(move(-1, "up", copy.moveUp), move(1, "down", copy.moveDown));
    }
    if (onReplaceItem) {
      const locked = hasCountedProgress(
        it,
        (st) => isSetDone(st, it),
        itemUsesSetRows(it),
      );
      entries.push({
        type: "item",
        id: "replace",
        label: sr(copy.replace),
        textValue: copy.replace,
        disabled: locked,
        description: locked ? copy.replaceLockedHint : undefined,
        onSelect: () => setReplaceId(it.id),
      });
    }
    return entries;
  };

  if (items.length === 0) {
    return (
      <div className="rounded-panel bg-panel px-4 py-8 text-center">
        <div className="text-style-label text-text">{ss.emptyTitle}</div>
        <div className="mt-1 text-style-caption text-subtle">
          {ss.emptyBody}
        </div>
        {!isReadOnly && (
          <div className="mt-4">
            <Button
              variant="solid"
              tone="neutral"
              className="h-11 w-full"
              onClick={onAddExercise}
              {...focusFallbackProps(SESSION_FOCUS_FALLBACK)}
              aria-label={ss.addExerciseAria}
            >
              <Icon name="plus" size="sm" aria-hidden />
              {ss.addExercise}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-panel bg-panel">
      <ul className="divide-y divide-line">
        {items.map((it, idx) => {
          const state = states[idx] ?? "todo";
          const group = groupOf.get(it.id);
          const pos = groupMemberPosition(it, group);
          const last = it.exerciseId
            ? (lastByExerciseId[it.exerciseId] as
                LastByExerciseEntry | undefined)
            : undefined;
          const sub = rowSubline(it, state, last, recBy, injurySites);
          const isCurrent = state === "current" && !isReadOnly;
          const checked = selected.has(it.id);
          const fresh = canEditRows ? freshReplacements?.get(it.id) : undefined;
          const freshName = fresh?.name?.uk || fresh?.name?.en || fresh?.id;
          return (
            <li key={it.id}>
              <div className="flex items-center">
                <button
                  type="button"
                  role={selectMode ? "checkbox" : undefined}
                  aria-checked={selectMode ? checked : undefined}
                  aria-label={
                    selectMode
                      ? `${it.nameUk}: ${ss.groupIntoSuperset}`
                      : `${ss.openExercise}: ${it.nameUk}`
                  }
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() =>
                    selectMode ? onToggleSelect(it.id) : onOpenItem(it.id)
                  }
                  className={cn(
                    "focus-ring flex min-h-[72px] min-w-0 flex-1 items-center gap-3 py-2.5 pr-3 text-left transition-colors",
                    // Ліва акцентна рейка звʼязує сусідні рядки однієї групи:
                    // самих міток A1/A2 було замало, щоб побачити суперсет як
                    // одне ціле (браузерний прохід 2026-09-11). Контейнера тут
                    // свідомо немає — у списку немає підходів, які він мав би
                    // окреслювати.
                    "pl-3",
                    isCurrent ? "bg-panelHi" : "hover:bg-panelHi",
                    selectMode && checked && "bg-panelHi",
                  )}
                >
                  {selectMode ? (
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border",
                        checked
                          ? "border-line bg-text text-bg dark:text-bg"
                          : "border-border-strong bg-panel",
                      )}
                    >
                      {checked ? "✓" : null}
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className={cn(
                        "flex w-6 shrink-0 items-center justify-center text-style-label-lg font-medium tabular-nums",
                        state === "done" || isCurrent
                          ? "text-text"
                          : "text-subtle",
                      )}
                    >
                      {state === "done" ? "✓" : idx + 1}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      {pos != null ? (
                        <span className="rounded-md bg-panelHi px-1.5 text-style-caption font-bold text-text">
                          A{pos}
                        </span>
                      ) : null}
                      <span
                        className={cn(
                          "truncate text-style-label",
                          isCurrent ? "font-bold text-text" : "font-semibold",
                          state === "done" ? "text-muted" : "text-text",
                        )}
                      >
                        {it.nameUk}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "mt-0.5 block truncate text-style-caption",
                        sub.danger
                          ? "font-semibold text-danger-strong dark:text-danger"
                          : "text-subtle",
                      )}
                    >
                      {sub.text}
                    </span>
                  </span>
                </button>
                {canEditRows ? (
                  <div className="shrink-0 pr-2">
                    <DropdownMenu
                      ariaLabel={`${copy.rowMenu}: ${it.nameUk}`}
                      items={rowMenu(it)}
                      placement="bottom-end"
                      trigger={
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="md"
                          iconOnly
                          type="button"
                          id={`session-exercise-menu-${it.id}`}
                          aria-label={`${copy.rowMenu}: ${it.nameUk}`}
                        >
                          <Icon name="more-horizontal" size="md" aria-hidden />
                        </Button>
                      }
                    />
                  </div>
                ) : null}
              </div>
              {fresh && freshName && onReplaceItem ? (
                <div className="flex min-h-11 items-center gap-3 pb-2 pl-12 pr-2">
                  <p className="min-w-0 flex-1 text-style-caption text-text [overflow-wrap:anywhere]">
                    {copy.freshOffer}{" "}
                    <span className="font-semibold">{freshName}</span>
                  </p>
                  <Button
                    variant="text"
                    size="sm"
                    className="min-h-[44px] min-w-[44px] shrink-0"
                    aria-label={copy.freshOfferAria
                      .replace("{from}", () => it.nameUk)
                      .replace("{to}", () => freshName)}
                    onClick={() => {
                      onReplaceItem(it.id, fresh);
                      // Рядок із кнопкою зникає: фокус лишаємо на вправі.
                      document
                        .getElementById(`session-exercise-menu-${it.id}`)
                        ?.focus();
                    }}
                  >
                    {copy.freshOfferAction}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {onReplaceItem ? (
        <ReplaceExerciseSheet
          open={replaceItem !== null}
          item={replaceItem}
          sessionExerciseIds={sessionExerciseIds}
          doneExerciseIds={doneExerciseIds}
          recBy={recBy}
          injurySites={injurySites}
          onClose={() => setReplaceId(null)}
          onPick={(exercise) => {
            if (replaceItem) onReplaceItem(replaceItem.id, exercise);
            setReplaceId(null);
          }}
          onBrowseCatalog={
            onBrowseCatalogForReplace && replaceItem
              ? () => {
                  onBrowseCatalogForReplace(replaceItem.id);
                  setReplaceId(null);
                }
              : undefined
          }
        />
      ) : null}
      {/* «+ Вправа» тут НЕМАЄ навмисно: дію несе докована панель, яка
          видима завжди. Два однакові CTA на одному короткому екрані —
          те, що показав браузерний прохід 2026-09-11. */}
    </div>
  );
}
