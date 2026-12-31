/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";
import { useWaterTracker } from "../hooks/useWaterTracker";
import { Card } from "@shared/components/ui/Card";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Input } from "@shared/components/ui/Input";
import { Button } from "@shared/components/ui/Button";
import { Notice } from "@shared/components/ui/Notice";
import { Sheet } from "@shared/components/ui/Sheet";
import { WaterHistorySheet } from "./WaterHistorySheet";
import { messages } from "@shared/i18n/uk";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { formatNumberUk } from "@sergeant/shared";

const QUICK_ML = [200, 300, 500, 750];

// Ціль задається з точністю до мілілітра, а поточний обʼєм складається з
// довільних доливів — фіксований один знак після коми брехав на обох
// (2350 мл читалось як «2.4 л»). Тримаємо до двох знаків і зрізаємо зайві
// нулі, щоб рівні значення лишались короткими: 2000 → «2 л», 2350 → «2,35 л».
export function fmt(ml: number) {
  if (ml < 1000) return `${ml} мл`;
  const litres = formatNumberUk(ml / 1000, {
    maximumFractionDigits: 2,
  });
  return `${litres} л`;
}

// Round-3 UI audit T4: undo has to invert whatever the last mutation was —
// an add (subtract it back) or a reset (add the pre-reset total back) —
// so it never shows up with nothing left to undo, and never no-ops after
// a reset the way a bare "last added amount" number did.
type LastAction = { type: "add"; amount: number } | null;

interface WaterTrackerCardProps {
  goalMl?: number;
}

export function WaterTrackerCard({ goalMl = 2000 }: WaterTrackerCardProps) {
  const { todayMl, log, add, subtract, reset, setDay, syncing, storageErr } =
    useWaterTracker(goalMl);
  const [resetPending, setResetPending] = useState(false);
  const resetTimerRef = useRef<number | null>(null);
  const [customMl, setCustomMl] = useState("");
  const [lastAction, setLastAction] = useState<LastAction>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const firstPullLoading = useFirstCloudPullPhase() === "loading";

  const handleAdd = (ml: number) => {
    const n = Number(ml);
    if (syncing || !Number.isFinite(n) || n <= 0) return false;
    const clamped = Math.min(Math.floor(n), 5000);
    if (!add(clamped)) return false;
    setLastAction({ type: "add", amount: clamped });
    return true;
  };

  // «Мінус склянка» (200 мл, як перша швидка сума): не нижче нуля, домен
  // сам прибирає порожній день. Окремо від «Відмінити», яке скасовує лише
  // останнє додавання.
  const handleMinusGlass = () => {
    if (subtract(Math.min(QUICK_ML[0] ?? 200, todayMl))) setLastAction(null);
  };

  const handleUndo = () => {
    if (!lastAction) return;
    if (subtract(lastAction.amount)) setLastAction(null);
  };

  const handleCustomAdd = () => {
    const n = Number(customMl);
    if (!handleAdd(n)) return;
    setCustomMl("");
    setAddOpen(false);
  };

  // Перший pull свіжого пристрою: «0 мл» читалось би як факт, хоча вода за
  // сьогодні ще їде з хмари (prod-2026-11-30). Тире, доки нічого немає.
  const todayText = firstPullLoading && todayMl === 0 ? "—" : fmt(todayMl);

  const pct = goalMl > 0 ? Math.min(100, (todayMl / goalMl) * 100) : 0;
  const done = todayMl >= goalMl && goalMl > 0;

  useEffect(() => {
    // Очищуємо pending-таймер при unmount, щоб не тригернути setState на
    // розмонтованому компоненті.
    return () => {
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, []);

  return (
    <Card as="section" padding="md">
      {/* Власний ряд, а не `meta` і `action`: з великим текстом обсяг і перехід
          до історії переносяться, а не виходять за край картки. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <SectionHeading size="lg">Вода</SectionHeading>
        <div className="flex flex-wrap items-center gap-x-3">
          <span className="text-style-label tabular-nums text-muted">
            {todayText}
            {goalMl > 0 && ` із ${fmt(goalMl)}`}
          </span>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="touch-target inline-flex items-center gap-1 rounded-lg text-style-label font-semibold text-text focus-ring"
            aria-label={`${messages.nutrition.waterHistory.openLabel}: ${todayText}${goalMl > 0 ? ` із ${fmt(goalMl)}` : ""}`}
          >
            Історія
            <Icon name="chevron-right" size="sm" aria-hidden />
          </button>
        </div>
      </div>

      <WaterHistorySheet
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        log={log}
        goalMl={goalMl}
        onSetDay={syncing ? undefined : setDay}
        storageErr={storageErr}
      />

      {syncing && (
        <Notice role="status" tone="ink" className="mt-2">
          Оновлюю записи про воду. Після цього можна буде додати.
        </Notice>
      )}
      {storageErr && !addOpen && !historyOpen && (
        <Notice tone="danger" className="mt-2">
          {storageErr}
        </Notice>
      )}

      {/* Progress bar */}
      {goalMl > 0 && (
        <div className="mt-2 mb-3 h-[5px] rounded-[3px] bg-line overflow-hidden">
          <div
            className={cn(
              "h-full rounded-[3px] transition-[width] duration-slower",
              done ? "bg-text" : "bg-chart-nutrition",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {/* Quick-add buttons */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_ML.map((ml) => (
          <button
            key={ml}
            type="button"
            onClick={() => handleAdd(ml)}
            disabled={syncing}
            className="min-h-11 min-w-11 flex-[1_0_3em] rounded-lg border border-border-strong text-style-label font-semibold text-text tabular-nums hover:bg-line/40 focus-ring"
          >
            +{ml < 1000 ? ml : `${ml / 1000}л`}
          </button>
        ))}
        <Button
          size="sm"
          variant="outline"
          className="min-h-11 grow px-2"
          aria-label={messages.nutrition.addSources.water.otherLabel}
          disabled={syncing}
          onClick={() => setAddOpen(true)}
        >
          {messages.nutrition.addSources.water.other}
        </Button>
      </div>

      <Sheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={messages.nutrition.addSources.water.label}
        footer={
          <Button
            variant="solid"
            className="h-12 w-full"
            onClick={handleCustomAdd}
            disabled={syncing || !customMl || Number(customMl) <= 0}
          >
            {messages.nutrition.waterAdd.submit}
          </Button>
        }
      >
        <div className="p-4">
          <Input
            value={customMl}
            onChange={(e) => setCustomMl(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleCustomAdd();
              }
            }}
            placeholder="мл"
            inputMode="numeric"
            aria-label="Свій обʼєм у мл"
          />
          {storageErr && (
            <Notice role="alert" tone="danger" className="mt-2">
              {storageErr}
            </Notice>
          )}
        </div>
      </Sheet>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {todayMl > 0 && (
          <button
            type="button"
            onClick={handleMinusGlass}
            disabled={syncing}
            title="Мінус склянка"
            className="h-11 px-3 inline-flex items-center rounded-lg text-style-label text-muted hover:text-text border border-border-strong shrink-0 whitespace-nowrap focus-ring"
            aria-label={`Мінус склянка (${Math.min(QUICK_ML[0] ?? 200, todayMl)} мл)`}
          >
            −{Math.min(QUICK_ML[0] ?? 200, todayMl)} мл
          </button>
        )}
        {lastAction && (
          <button
            type="button"
            onClick={handleUndo}
            title={"Відмінити останнє додавання"}
            className="h-11 px-3 inline-flex items-center rounded-lg text-style-label text-muted hover:text-text border border-border-strong shrink-0 whitespace-nowrap focus-ring"
            aria-label={`Відмінити останнє додавання (${lastAction.amount} мл)`}
          >
            Відмінити
          </button>
        )}
        {todayMl > 0 && (
          <button
            type="button"
            title={
              resetPending ? "Підтвердити скидання" : "Скинути воду за сьогодні"
            }
            onClick={() => {
              if (resetPending) {
                if (!reset()) return;
                if (resetTimerRef.current !== null) {
                  clearTimeout(resetTimerRef.current);
                  resetTimerRef.current = null;
                }
                setResetPending(false);
                setLastAction(null);
              } else {
                // Скидаємо попередній таймер, якщо користувач натиснув двічі
                // поспіль — інакше перше повернення в idle зніматиме нове pending.
                if (resetTimerRef.current !== null) {
                  clearTimeout(resetTimerRef.current);
                }
                setResetPending(true);
                // 5s (was 2.5s) — round-2 UI audit M5: on a 320-375px
                // screen the confirm label ("Скинути?") is wider than the
                // idle icon, and 2.5s wasn't reliably enough time to
                // register the wider target and tap it.
                resetTimerRef.current = window.setTimeout(() => {
                  setResetPending(false);
                  resetTimerRef.current = null;
                }, 5000);
              }
            }}
            className={cn(
              "h-11 px-3 inline-flex items-center justify-center rounded-lg text-style-label border shrink-0 whitespace-nowrap focus-ring",
              resetPending
                ? "text-danger-strong border-danger/40"
                : "text-muted hover:text-danger-strong border-line",
            )}
            aria-label={
              resetPending
                ? "Підтвердити скидання води за сьогодні"
                : "Скинути воду за сьогодні"
            }
          >
            {resetPending ? "Скинути?" : <Icon name="refresh-cw" size="sm" />}
          </button>
        )}
      </div>
    </Card>
  );
}
