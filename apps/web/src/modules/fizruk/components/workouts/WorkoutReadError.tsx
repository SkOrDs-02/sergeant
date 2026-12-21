/**
 * Status: Active
 * Вихід без перезавантаження, якщо журнал не вдалося прочитати.
 */
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";

export function WorkoutReadError({ onBack }: { onBack: () => void }) {
  return (
    <div role="alert" className="space-y-3 p-4">
      <p>{messages.fizruk.session.journalLoadFailed}</p>
      <Button variant="outline" size="sm" onClick={onBack}>
        {messages.fizruk.workoutSummary.backToWorkouts}
      </Button>
    </div>
  );
}
