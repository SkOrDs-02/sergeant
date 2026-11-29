import { messages } from "@shared/i18n/uk";

interface TrainingDayProteinNoteProps {
  /** Надбавка до цілі білка, г; 0 або менше - підпису немає. */
  bonusG: number;
}

/**
 * Нейтральний підпис біля цілі білка в тренувальний день. Прогрес білка
 * при цьому рахується від ефективної цілі, а підпис лише називає причину.
 */
export function TrainingDayProteinNote({
  bonusG,
}: TrainingDayProteinNoteProps) {
  if (!(bonusG > 0)) return null;
  return (
    <p
      className="text-style-caption text-muted text-pretty"
      data-testid="training-day-protein-note"
    >
      {messages.nutrition.trainingDayNote.label.replace(
        "{grams}",
        String(Math.round(bonusG)),
      )}
    </p>
  );
}
