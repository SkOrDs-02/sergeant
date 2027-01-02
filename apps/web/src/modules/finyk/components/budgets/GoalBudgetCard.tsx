/**
 * Last validated: 2026-07-29
 * Status: Active
 */
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { WHOLE_HRYVNIA_MESSAGE, hasKopiyky } from "./wholeHryvnia";
import { memo, useEffect, useId, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { Input } from "@shared/components/ui/Input";
import { MoneyInput } from "@shared/components/ui/MoneyInput";
import { Label } from "@shared/components/ui/FormField";
import { DateField } from "@shared/components/ui/DateField";
import { classifyDateBound } from "@shared/lib/time/dateBounds";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { GoalContributionHistory } from "./GoalContributionHistory";
import { webKVStore } from "@shared/lib/storage/storage";
import {
  dismissNudge,
  formatNumberUk,
  isNudgeDismissed,
  pluralDays,
  toKyivISODate,
} from "@sergeant/shared";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { Money } from "@shared/components/ui/Money";
import { useCelebration } from "@shared/components/ui/CelebrationModal";
import { JarSelector, type JarOption } from "../JarSelector";
import { messages } from "@shared/i18n";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import { clampSaved } from "../../lib/goalContributions";

const t = messages.finyk.goalPlan;
const tPlan = finykPagesMessages.plan;

interface GoalBudgetInput {
  id: string;
  type?: "goal" | "limit" | undefined;
  emoji?: string | undefined;
  name?: string | undefined;
  targetAmount: number;
  targetDate?: string | undefined;
  [extra: string]: unknown;
}

export interface GoalContributionLike {
  id: string;
  amountUah: number;
  date: string;
  note?: string | undefined;
}

interface GoalBudgetCardProps {
  budget: GoalBudgetInput;
  /** «Приховати суми» (PR-F3) — маскує прогрес/розбивку/історію поповнень. */
  showBalance?: boolean;
  /** Прогрес = баланс привʼязаної банки + сума ручних поповнень. */
  saved: number;
  pct: number;
  daysLeft: number | null;
  monthlyLabel?: string | null;
  /** Частка `saved`, що прийшла з привʼязаної банки (в грн). */
  fromJar?: number;
  /** Частка `saved`, що прийшла з ручних поповнень (в грн). */
  fromContributions?: number;
  contributions?: readonly GoalContributionLike[];
  linkedJarId?: string | undefined;
  linkedJarLabel?: string | undefined;
  /** Список банок для дропдауна привʼязки в режимі редагування. */
  jars?: readonly JarOption[];
  isEditing: boolean;
  onBeginEdit: () => void;
  onAddContribution?: (amountUah: number, note?: string) => void;
  onDeleteContribution?: (id: string) => void;
  /** Зняття з цілі: додатна сума, у сховищі стає відʼємним внеском. */
  onWithdraw?: (amountUah: number, note?: string) => void;
  /** Скільки можна зняти (лише відкладене вручну); 0 ховає кнопку. */
  maxWithdraw?: number;
  /** «Перенести в архів» для досягнутої цілі. */
  onArchive?: () => void;
  onSave: (draft: GoalEditDraft) => void;
  onCancel: () => void;
  onDelete: () => void;
}

/** Результат редагування цілі: у сховище йде лише по «Зберегти». */
export interface GoalEditDraft {
  name: string;
  targetAmount: number;
  /** Порожній рядок — без дедлайну. */
  targetDate: string;
  /** Порожній рядок — без привʼязаної банки. */
  linkedJarId: string;
}

/** Внутрішня чернетка: порожня сума лишається `null`, а не нулем. */
interface GoalDraftState {
  name: string;
  targetAmount: number | null;
  targetDate: string;
  linkedJarId: string;
}

// Картка бюджету-цілі. Прогрес більше не редагується напряму — рахується
// з привʼязаної банки Monobank + логу ручних поповнень
// (goal-progress-auto-sync). Детерміновані пропси, memo дозволяє не
// перераховувати розмітку при перерендерах сторінки Budgets.
function GoalBudgetCardComponent({
  budget,
  showBalance = true,
  saved,
  pct,
  daysLeft,
  monthlyLabel,
  fromJar = 0,
  fromContributions = 0,
  contributions = [],
  linkedJarId,
  linkedJarLabel,
  jars = [],
  isEditing,
  onBeginEdit,
  onAddContribution,
  onDeleteContribution,
  onWithdraw,
  maxWithdraw = 0,
  onArchive,
  onSave,
  onCancel,
  onDelete,
}: GoalBudgetCardProps) {
  // W3 — fire goal-completed celebration exactly once per goal id. Persist
  // the dedup state because navigating away remounts the card and resets refs.
  const { goalCompleted, CelebrationComponent } = useCelebration();
  const fieldId = useId();
  const nameId = `${fieldId}-name`;
  const targetId = `${fieldId}-target`;
  const jarId = `${fieldId}-jar`;
  const dateId = `${fieldId}-date`;
  const contribAmountId = `${fieldId}-contrib-amount`;
  const contribNoteId = `${fieldId}-contrib-note`;

  const todayIso = toKyivISODate(new Date(useKyivDayNow()));
  // Форма внеску одна на два режими: поповнення і зняття.
  const [contribMode, setContribMode] = useState<"deposit" | "withdraw" | null>(
    null,
  );
  const addingContribution = contribMode !== null;
  const [contribAmount, setContribAmount] = useState("");
  const [contribNote, setContribNote] = useState("");
  // Список поповнень згорнутий за замовчуванням (design decision #2).
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Назва, сума, дата й банка редагуються в ЛОКАЛЬНІЙ чернетці й потрапляють
  // у стан бюджетів (а отже і на синхронізацію) лише на «Зберегти». Раніше
  // назва, дата й банка писалися наживо: стерту назву можна було зберегти
  // (картка без заголовка й без aria-label), а `onChangeTarget` на кожен
  // символ рахував pct від недописаної суми й спрацьовувало святкування.
  // Чернетка ініціалізується при вході в редагування (патерн «стан із
  // пропів під час рендера», без ефекту й зайвого кадру зі старим станом).
  const initialDraft = (): GoalDraftState => ({
    name: budget.name ?? "",
    targetAmount: budget.targetAmount > 0 ? budget.targetAmount : null,
    targetDate: budget.targetDate ?? "",
    linkedJarId: linkedJarId ?? "",
  });
  const [draft, setDraft] = useState<GoalDraftState>(initialDraft);
  const [wasEditing, setWasEditing] = useState(isEditing);
  if (wasEditing !== isEditing) {
    setWasEditing(isEditing);
    if (isEditing) setDraft(initialDraft());
  }
  const draftTarget = draft.targetAmount;
  // Як і створення: цілі гривні (збережене дробове значення можна лишити).
  const draftTargetFractional =
    draftTarget !== null &&
    draftTarget !== budget.targetAmount &&
    hasKopiyky(draftTarget);
  const draftTargetValid =
    draftTarget !== null &&
    Number.isFinite(draftTarget) &&
    draftTarget > 0 &&
    !draftTargetFractional;
  const draftNameValid = draft.name.trim() !== "";
  const draftDateValid =
    draft.targetDate === "" ||
    classifyDateBound(draft.targetDate) !== "invalid";
  const draftChanged =
    draft.name.trim() !== (budget.name ?? "") ||
    draftTarget !== budget.targetAmount ||
    draft.targetDate !== (budget.targetDate ?? "") ||
    draft.linkedJarId !== (linkedJarId ?? "");
  const canSave =
    draftNameValid && draftTargetValid && draftDateValid && draftChanged;

  const handleSave = () => {
    if (!canSave || draftTarget === null) return;
    onSave({
      name: draft.name.trim(),
      targetAmount: draftTarget,
      targetDate: draft.targetDate,
      linkedJarId: draft.linkedJarId,
    });
  };

  useEffect(() => {
    // Святкуємо лише від ЗБЕРЕЖЕНОГО стану: у режимі редагування картка
    // показує чернетку, а не ціль, тож «досягнення» тут було б хибним, а
    // дедуп-ключ спалився б назавжди.
    if (isEditing) return;
    if (pct < 100) return;
    const celebrationId = `finyk:goal-completed:${budget.id}`;
    if (isNudgeDismissed(webKVStore, celebrationId)) return;
    dismissNudge(webKVStore, celebrationId);
    // Сума рядком із розділювачем розрядів: число без нього модалка
    // друкує впритул («12500»).
    goalCompleted(
      budget.name ?? "Ціль закрито",
      formatNumberUk(saved, { maximumFractionDigits: 2 }),
      "₴",
      "finyk",
    );
  }, [isEditing, pct, budget.id, budget.name, saved, goalCompleted]);

  const contribAmountNum = Number(contribAmount);
  const withdrawing = contribMode === "withdraw";
  const contribAmountPositive =
    contribAmount.trim() !== "" &&
    Number.isFinite(contribAmountNum) &&
    contribAmountNum > 0;
  const withdrawTooMuch =
    withdrawing && contribAmountPositive && contribAmountNum > maxWithdraw;
  const contribAmountValid = contribAmountPositive && !withdrawTooMuch;

  const handleAddContribution = () => {
    if (!contribAmountValid) return;
    const note = contribNote.trim() || undefined;
    if (withdrawing) onWithdraw?.(contribAmountNum, note);
    else onAddContribution?.(contribAmountNum, note);
    setContribAmount("");
    setContribNote("");
    setContribMode(null);
    setHistoryOpen(true);
    setDetailsOpen(true);
  };

  const openContribMode = (mode: "deposit" | "withdraw") => {
    setContribAmount("");
    setContribMode((cur) => (cur === mode ? null : mode));
  };

  // Показуємо розбивку лише коли обидва джерела дійсно внесли щось —
  // якщо ціль лише з банки або лише з поповнень, сума вже й так очевидна.
  const hasBreakdown = fromJar > 0 && fromContributions > 0;

  return (
    <>
      {CelebrationComponent}
      <Card
        as="article"
        aria-label={budget.name}
        prominence="ghost"
        padding="none"
        className="border-t border-line rounded-none py-2"
      >
        {isEditing ? (
          <div className="space-y-2">
            <div>
              <Label htmlFor={nameId}>Назва цілі</Label>
              <Input
                id={nameId}
                size="sm"
                placeholder="Назва"
                maxLength={NAME_MAX_LEN}
                aria-invalid={draftNameValid ? undefined : true}
                value={draft.name}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, name: e.target.value }))
                }
              />
              {!draftNameValid && (
                <p
                  className="mt-1 text-style-caption text-danger-strong"
                  role="alert"
                >
                  {messages.validation.goalNameRequired}
                </p>
              )}
            </div>
            <div>
              <Label htmlFor={targetId}>Сума цілі</Label>
              <MoneyInput
                id={targetId}
                size="sm"
                placeholder="Сума"
                value={draftTarget ?? ""}
                onValueChange={(next) =>
                  setDraft((d) => ({ ...d, targetAmount: next }))
                }
              />
              {!draftTargetValid && (
                <p
                  className="mt-1 text-style-caption text-danger-strong"
                  role="alert"
                >
                  {draftTargetFractional
                    ? `${WHOLE_HRYVNIA_MESSAGE}.`
                    : messages.validation.goalAmountRequired}
                </p>
              )}
            </div>
            {jars.length > 0 && (
              <div>
                <Label htmlFor={jarId}>Банка Monobank</Label>
                <JarSelector
                  value={draft.linkedJarId}
                  onChange={(id) =>
                    setDraft((d) => ({ ...d, linkedJarId: id }))
                  }
                  jars={jars}
                />
              </div>
            )}
            <DateField
              id={dateId}
              size="sm"
              label="Дата завершення"
              emptyLabel="Дата"
              value={draft.targetDate}
              onChange={(e) =>
                setDraft((d) => ({ ...d, targetDate: e.target.value }))
              }
            />
            <div className="flex gap-2">
              <Button
                className="flex-1"
                size="sm"
                onClick={handleSave}
                disabled={!canSave}
                tone="ink"
                variant="solid"
              >
                Зберегти
              </Button>
              <Button
                className="flex-1"
                size="sm"
                variant="outline"
                onClick={onCancel}
              >
                Скасувати
              </Button>
            </div>
            <Button
              className="w-full"
              size="sm"
              variant="soft"
              tone="danger"
              onClick={onDelete}
            >
              Видалити
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setDetailsOpen((v) => !v)}
                aria-expanded={detailsOpen}
                className="min-h-[44px] min-w-0 flex-1 text-left focus-ring"
              >
                <span className="block text-style-body font-semibold text-text wrap-break-word">
                  {budget.name}
                </span>
                <span className="block text-style-caption text-muted tabular-nums">
                  {showBalance ? (
                    <>
                      <Money amount={clampSaved(saved)} />{" "}
                      {messages.finykRedesign.spentOf}{" "}
                      <Money amount={budget.targetAmount} />
                    </>
                  ) : (
                    "••••"
                  )}
                </span>
                <span className="sr-only">. {tPlan.goalDetails}</span>
              </button>
              {onArchive && pct >= 100 ? (
                <Button size="sm" variant="text" onClick={onArchive}>
                  {t.archive}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="text"
                  className="shrink-0"
                  onClick={() => openContribMode("deposit")}
                >
                  {tPlan.topUp}
                </Button>
              )}
            </div>
            {detailsOpen && (
              <>
                <div className="mt-2 h-1.5 bg-line rounded-[3px] overflow-hidden">
                  <div
                    className="h-full rounded-[3px] bg-finyk"
                    style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                  />
                </div>
                {monthlyLabel && (
                  <div className="text-style-caption text-muted mt-1.5">
                    {monthlyLabel}
                  </div>
                )}
                <div className="text-style-caption text-muted mt-1.5">
                  {Math.max(0, pct)}% ·{" "}
                  {daysLeft !== null
                    ? daysLeft > 0
                      ? `${daysLeft} ${pluralDays(daysLeft)} до мети`
                      : daysLeft === 0
                        ? t.lastDay
                        : "Термін минув"
                    : "Без дедлайну"}
                </div>
                {hasBreakdown && (
                  <div className="text-style-caption text-muted mt-3 border-l border-line pl-3">
                    {showBalance ? (
                      <>
                        з банки{linkedJarLabel ? ` «${linkedJarLabel}»` : ""}{" "}
                        <Money amount={fromJar} /> · вручну{" "}
                        <Money amount={fromContributions} />
                      </>
                    ) : (
                      "••••"
                    )}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {pct >= 100 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openContribMode("deposit")}
                    >
                      {tPlan.topUp}
                    </Button>
                  )}
                  {onWithdraw && maxWithdraw > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openContribMode("withdraw")}
                    >
                      {t.withdraw}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={onBeginEdit}>
                    Редагувати ціль
                  </Button>
                  {contributions.length > 0 && (
                    <Button
                      variant="text"
                      onClick={() => setHistoryOpen((v) => !v)}
                      aria-expanded={historyOpen}
                    >
                      Історія ({contributions.length})
                      <MorphChevron
                        open={historyOpen}
                        className="text-subtle"
                      />
                    </Button>
                  )}
                </div>
              </>
            )}
            {addingContribution && (
              <div className="mt-2 space-y-2 p-3 rounded-panel bg-bg border border-line">
                <div>
                  <Label htmlFor={contribAmountId}>
                    {withdrawing ? t.withdrawAmountLabel : "Сума поповнення"}
                  </Label>
                  <MoneyInput
                    id={contribAmountId}
                    size="sm"
                    placeholder="Сума"
                    value={contribAmount}
                    onValueChange={(next) =>
                      setContribAmount(next == null ? "" : String(next))
                    }
                  />
                  {withdrawTooMuch && (
                    <p
                      className="mt-1 text-style-caption text-danger-strong"
                      role="alert"
                    >
                      {t.withdrawTooMuch}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor={contribNoteId}>Нотатка (необовʼязково)</Label>
                  <Input
                    id={contribNoteId}
                    size="sm"
                    placeholder="Нотатка"
                    value={contribNote}
                    onChange={(e) => setContribNote(e.target.value)}
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    size="sm"
                    onClick={handleAddContribution}
                    disabled={!contribAmountValid}
                    tone="ink"
                    variant="solid"
                  >
                    {withdrawing ? t.withdrawSubmit : "Додати"}
                  </Button>
                  <Button
                    className="flex-1"
                    size="sm"
                    variant="outline"
                    onClick={() => setContribMode(null)}
                  >
                    Скасувати
                  </Button>
                </div>
              </div>
            )}
            {detailsOpen && historyOpen && contributions.length > 0 && (
              <GoalContributionHistory
                contributions={contributions}
                showBalance={showBalance}
                todayIso={todayIso}
                onDelete={onDeleteContribution}
              />
            )}
          </>
        )}
      </Card>
    </>
  );
}

export const GoalBudgetCard = memo(GoalBudgetCardComponent);
