import { useState } from "react";

import { formatNumberUk } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import { useLocale } from "@shared/i18n/useLocale";
import type { AdaptiveGoalState } from "../hooks/useAdaptiveNutritionGoal";
import { STALE_NORM_WEIGHT_DELTA_KG } from "../lib/tdee";
import { MyNormSheet } from "./MyNormSheet";

const STALE_DISMISSED_KEY = "nutrition:stale-norm-dismissed-kg";

interface AdaptiveGoalCardProps {
  state: AdaptiveGoalState;
}

/**
 * Скільки днів після перерахунку показуємо підставу зміни цілі.
 *
 * Тут стикаються два правильні рішення, і window їх мирить. Рішення
 * 2026-09-11: «увімкнено й рахує» НЕ потребує картки на кожен день —
 * постійний рядок про те, що все гаразд, це шум, і саме тому `active`
 * рендерив `null`. Вимога спеки: «людина бачить, що ціль змінилась, і
 * чому саме» — без підпису перерахунок читається як свавілля
 * застосунку.
 *
 * Суперечність тут позірна: шумом є ПОСТІЙНА картка, а не пояснення
 * події. Тож показуємо рівно навколо події й замовкаємо. Перерахунок
 * тижневий, тож три дні — менше половини циклу: підпис завжди застає
 * зміну і ніколи не стає меблями.
 */
const EXPLAIN_WINDOW_DAYS = 3;

function withinExplainWindow(lastUpdatedAt: string | null): boolean {
  if (!lastUpdatedAt) return false;
  const ts = Date.parse(lastUpdatedAt);
  if (Number.isNaN(ts)) return false;
  const ageMs = Date.now() - ts;
  // Майбутня дата (перекошений годинник пристрою) — не привід ховати
  // підпис: вікно рахуємо за модулем.
  return Math.abs(ageMs) <= EXPLAIN_WINDOW_DAYS * 86_400_000;
}

/**
 * `−0,4` / `+0,3` — знак несе сенс, тож показуємо його завжди.
 *
 * Кома жорстко, не через `Intl.NumberFormat(locale)`, і це навмисно:
 * `en.ts` не має топ-рівневої групи `nutrition`, а контракт злиття
 * каталогів — shallow по групах (`i18n/index.ts`). Тобто ВЕСЬ цей текст
 * лишається українським за будь-якої локалі, і «0.4» усередині
 * української фрази виглядало б чужорідно.
 *
 * Додаси `nutrition` в `en.ts` — поверни сюди локаль.
 */
function formatDeltaKg(deltaKg: number): string {
  const rounded = Math.round(deltaKg * 10) / 10;
  // `Object.is` відрізняє −0 від 0: без цього «−0,0» лишало б знак мінус
  // там, де зміни немає.
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  const sign = safe > 0 ? "+" : safe < 0 ? "−" : "";
  return `${sign}${Math.abs(safe).toFixed(1).replace(".", ",")}`;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? (values[key] ?? whole) : whole,
  );
}

/**
 * Чесний текст калібрування: коли лічильники вже на порогах, а цілі немає,
 * називаємо справжню причину відмови домену, а не «14/10».
 */
function calibratingText(state: AdaptiveGoalState): string {
  const gap = state.calibrationGap;
  switch (gap?.reason) {
    case "weight-days":
      return `Потрібні зважування щонайменше в ${gap.need} різні дні: зараз ${gap.have}.`;
    case "weight-span":
      return `Потрібні зважування щонайменше за ${gap.need} днів: зараз ${gap.have}.`;
    case "intake-window":
      return `Між першим і останнім зважуванням треба щонайменше ${gap.need} повних днів у журналі: зараз ${gap.have}.`;
    case "implausible":
      return "Розрахунок вийшов неправдоподібним, тому ціль не міняю. Перевір зважування й записи в журналі.";
    default:
      return `Калібрую за журналом: ${state.completeDays}/10 повних днів і ${state.weightPoints}/4 зважувань.`;
  }
}

/**
 * Дашборд показує рядок лише тоді, коли є що сказати: `disabled` мовчить
 * завжди, `active` — лише в вікні після зміни цілі (див. вище).
 * `calibrating` і `profile-needed` лишаються компактним інформаційним
 * рядком (не повною Card), бо це стани, де людині справді може
 * знадобитись дія.
 */
export function AdaptiveGoalCard({ state }: AdaptiveGoalCardProps) {
  const { messages } = useLocale();
  const t = messages.nutrition.adaptiveGoal;
  const [normOpen, setNormOpen] = useState(false);
  const [dismissedKg, setDismissedKg] = useState(() =>
    Number(safeReadStringLS(STALE_DISMISSED_KEY) ?? Number.NaN),
  );

  if (state.mode === "disabled") return null;

  const stale = state.staleNorm;
  // «Не зараз» діє, доки вага знову помітно не зміниться.
  if (
    stale &&
    !(Math.abs(stale.toKg - dismissedKg) < STALE_NORM_WEIGHT_DELTA_KG)
  ) {
    return (
      <div
        className="border-y border-line py-3"
        data-testid="stale-norm-notice"
      >
        <p className="text-style-body font-semibold text-text">
          {t.staleHeading}
        </p>
        <p className="mt-0.5 text-style-label text-muted">
          {fill(t.stale, {
            from: formatNumberUk(stale.fromKg),
            to: formatNumberUk(stale.toKg, { maximumFractionDigits: 1 }),
          })}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setNormOpen(true)}>
            {t.staleAction}
          </Button>
          <Button
            variant="text"
            size="sm"
            onClick={() => {
              safeWriteLS(STALE_DISMISSED_KEY, String(stale.toKg));
              setDismissedKg(stale.toKg);
            }}
          >
            {t.staleDismiss}
          </Button>
        </div>
        <MyNormSheet open={normOpen} onClose={() => setNormOpen(false)} />
      </div>
    );
  }

  const reason = state.lastReason;
  const justChanged =
    state.mode === "active" &&
    reason != null &&
    withinExplainWindow(state.lastUpdatedAt);

  if (state.mode === "active" && !justChanged) return null;

  const heading = justChanged ? t.changedHeading : t.heading;

  const text =
    state.mode === "profile-needed"
      ? "Додай вагу, зріст, дату народження, стать і рівень активності."
      : justChanged && reason
        ? fill(t.reason, {
            intake: String(Math.round(reason.averageIntakeKcal)),
            delta: formatDeltaKg(reason.weightDeltaKg),
            tdee: String(Math.round(reason.tdeeKcal)),
          })
        : calibratingText(state);

  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-y border-line py-3">
      <div className="min-w-0 flex-[1_1_10em] [overflow-wrap:anywhere]">
        <div className="text-style-body font-semibold text-text">{heading}</div>
        <p className="mt-0.5 text-style-label text-muted">{text}</p>
        {justChanged && reason && (
          <p className="mt-0.5 text-style-caption text-text">
            {fill(t.goalNow, { kcal: String(Math.round(reason.goalKcal)) })}
          </p>
        )}
      </div>
      {/* Відкриває аркуш «Моя норма» тут-таки в Їжі: /profile для гостя
          веде на вхід, а біометрика локальна і працює без акаунта. */}
      {state.mode === "profile-needed" && (
        <>
          <button
            type="button"
            onClick={() => setNormOpen(true)}
            className="shrink-0 inline-flex h-9 items-center rounded-[7px] border border-border-strong px-3 pointer-coarse:min-h-[44px] text-style-label font-semibold text-text focus-ring"
          >
            {t.edit}
          </button>
          <MyNormSheet open={normOpen} onClose={() => setNormOpen(false)} />
        </>
      )}
    </div>
  );
}
