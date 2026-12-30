/**
 * Last validated: 2026-12-30
 * Status: Active
 *
 * Аркуш «Розминкові підходи»: кроки до робочої ваги з дисками на кожен і
 * налаштування грифа. Сесію змінює лише кнопка внизу.
 */
import { useId, useState } from "react";
import {
  BAR_WEIGHTS_KG,
  PLATE_SIZES_KG,
  buildWarmupSteps,
  plateLoad,
  type WarmupStep,
  type WarmupStepId,
  type WorkoutItem,
} from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import { ChoiceCheckbox, ChoiceGroup } from "@shared/components/ui/Choice";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { FIELD_LABEL } from "@shared/components/ui/Input";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n/uk";
import { focusFallbackTarget } from "@shared/lib/ui/focusFallback";
import type { BarbellSettingsApi } from "../../hooks/useBarbellSettings";
import { fmtLoose } from "../../lib/numberFmt";
import { kgText, plateLoadText, platesText } from "../../lib/plateText";
import { hasPendingWarmup, stepsAfterDoneWarmup } from "../../lib/warmupRows";
import { SESSION_FOCUS_FALLBACK } from "../session/focusFallback";

const t = messages.fizruk.plates;
// Після «Додати» рядок-тригер зникає, тож фокус іде на «+ Вправа» сесії.
const sessionFocusTarget = focusFallbackTarget(SESSION_FOCUS_FALLBACK);

export interface WarmupSheetProps {
  it: WorkoutItem;
  /** Вага першого робочого підходу; 0 = ще невідома. */
  workingKg: number;
  settings: BarbellSettingsApi;
  onClose: () => void;
  onApply: (steps: WarmupStep[]) => void;
}

function BarbellSettingsRow({ settings }: { settings: BarbellSettingsApi }) {
  const { barKg, plates, setBarKg, setPlates } = settings;
  const [open, setOpen] = useState(false);
  const id = useId();
  const missing = PLATE_SIZES_KG.filter((kg) => !plates.includes(kg));
  const caption = (
    missing.length === 0
      ? t.settingsAll
      : plates.length === 0
        ? t.settingsNone
        : t.settingsWithout.replace("{plates}", platesText(missing, "; "))
  ).replace("{bar}", kgText(barKg));

  return (
    <DisclosureRow
      title={t.settings}
      caption={caption}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <div>
        <div id={`${id}-bar`} className={`${FIELD_LABEL} mb-2`}>
          {t.barLabel}
        </div>
        <ChoiceGroup
          className="grid grid-cols-3"
          ariaLabelledBy={`${id}-bar`}
          value={String(barKg)}
          onChange={(v) => setBarKg(Number(v))}
          items={BAR_WEIGHTS_KG.map((kg) => ({
            value: String(kg),
            label: kgText(kg),
          }))}
        />
      </div>
      <div>
        <div id={`${id}-plates`} className={`${FIELD_LABEL} mb-2`}>
          {t.platesLabel}
        </div>
        <ChoiceGroup
          multiple
          size="sm"
          className="grid grid-cols-4"
          ariaLabelledBy={`${id}-plates`}
          value={plates.map(String)}
          onChange={(v) => setPlates(v.map(Number))}
          items={PLATE_SIZES_KG.map((kg) => ({
            value: String(kg),
            label: fmtLoose(kg, 2),
            ariaLabel: kgText(kg),
          }))}
        />
      </div>
    </DisclosureRow>
  );
}

export function WarmupSheet({
  it,
  workingKg,
  settings,
  onClose,
  onApply,
}: WarmupSheetProps) {
  const { barKg, plates, warmupStepsFor, rememberWarmupSteps } = settings;
  const sets = it.sets || [];
  const [picked, setPicked] = useState<WarmupStepId[]>(() =>
    warmupStepsFor(it.exerciseId),
  );
  const all = buildWarmupSteps(workingKg, barKg, plates);
  const steps = stepsAfterDoneWarmup(all, sets, it);
  const chosen = steps.filter((s) => picked.includes(s.id));
  const pending = hasPendingWarmup(sets, it);

  const empty =
    workingKg <= 0
      ? t.noWeight
      : all.length === 0
        ? t.tooLight
        : steps.length === 0
          ? t.allDone
          : null;

  const submit = () => {
    // Прибрати рядки не означає «більше не пропонуй»: порожній вибір не
    // запамʼятовуємо.
    if (it.exerciseId && chosen.length > 0) {
      rememberWarmupSteps(it.exerciseId, picked);
    }
    onApply(chosen);
    onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t.warmupTitle}
      panelClassName="fizruk-sheet"
      returnFocusFallback={sessionFocusTarget}
      footer={
        steps.length > 0 || pending ? (
          <Button
            type="button"
            variant="solid"
            className="h-12 min-h-[44px] w-full"
            disabled={chosen.length === 0 && !pending}
            onClick={submit}
          >
            {!pending ? t.add : chosen.length > 0 ? t.update : t.remove}
          </Button>
        ) : undefined
      }
    >
      <div
        className="space-y-4 focus:outline-none"
        tabIndex={-1}
        data-autofocus
      >
        {workingKg > 0 ? (
          <div className="tabular-nums">
            <div className="text-style-body font-semibold text-text">
              {t.workingWeight.replace("{weight}", kgText(workingKg))}
            </div>
            <div className="text-style-label text-muted">
              {plateLoadText(plateLoad(workingKg, barKg, plates), barKg)}
            </div>
          </div>
        ) : null}
        {empty ? (
          <p className="text-style-body text-muted">{empty}</p>
        ) : (
          <div role="group" aria-label={t.warmupTitle} className="-mx-3">
            {steps.map((s) => (
              <ChoiceCheckbox
                key={s.id}
                className="tabular-nums"
                checked={picked.includes(s.id)}
                onChange={(on) =>
                  setPicked((prev) =>
                    on ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                  )
                }
                label={`${kgText(s.weightKg)} × ${s.reps}`}
                description={plateLoadText(
                  plateLoad(s.weightKg, barKg, plates),
                  barKg,
                )}
              />
            ))}
          </div>
        )}
        <BarbellSettingsRow settings={settings} />
      </div>
    </Sheet>
  );
}
