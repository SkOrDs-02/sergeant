import { messages } from "@shared/i18n/uk";
import { openHubSettingsSection } from "@shared/lib/modules/hubNav";
import { Button } from "@shared/components/ui/Button";
import type { TrainingDaySource } from "../lib/trainingDayProtein";

const COPY = messages.nutrition.trainingDayNote;

interface TrainingDayProteinNoteProps {
  /** Надбавка до цілі білка, г; 0 або менше - підпису немає. */
  bonusG: number;
  source: TrainingDaySource | null;
}

/**
 * Нейтральний підпис біля цілі білка в тренувальний день: називає причину
 * вищої цілі й веде до тумблера, яким вона вмикається.
 */
export function TrainingDayProteinNote({
  bonusG,
  source,
}: TrainingDayProteinNoteProps) {
  if (!(bonusG > 0)) return null;
  const label = source === "planned" ? COPY.planned : COPY.done;
  return (
    <div className="flex flex-wrap items-center gap-x-3 pt-1">
      <p
        className="min-w-0 flex-1 text-style-caption text-text text-pretty"
        data-testid="training-day-protein-note"
      >
        {label.replace("{grams}", String(Math.round(bonusG)))}
      </p>
      <Button
        variant="text"
        size="sm"
        className="-my-1.5 -mr-2"
        aria-label={COPY.settingsAria}
        onClick={() => openHubSettingsSection("nutrition")}
      >
        {COPY.settings}
      </Button>
    </div>
  );
}
