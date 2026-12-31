/**
 * Last validated: 2026-12-31
 * Status: Active
 *
 * Одноразова пропозиція надбавки білка: після першого тренування з вимкненим
 * тумблером. Відповідь (будь-яка) прибирає її назавжди на цьому пристрої.
 */
import { useState } from "react";
import { messages } from "@shared/i18n/uk";
import { Button } from "@shared/components/ui/Button";
import { useToast } from "@shared/hooks/useToast";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import { patchNutritionPrefs } from "../lib/nutritionStorage";

const COPY = messages.nutrition.trainingDayOffer;
const LS_KEY = "nutrition:training-protein-offer-answered";

export function TrainingDayProteinOffer({ offerG }: { offerG: number }) {
  const toast = useToast();
  const [answered, setAnswered] = useState(
    () => safeReadStringLS(LS_KEY) !== null,
  );
  if (answered || !(offerG > 0)) return null;

  const close = () => {
    safeWriteLS(LS_KEY, "1");
    setAnswered(true);
  };
  const accept = () => {
    if (!patchNutritionPrefs({ trainingDayProteinEnabled: true })) {
      toast.error(messages.nutrition.myNorm.stillLoading, undefined, {
        label: messages.nutrition.myNorm.retry,
        onClick: () => accept(),
      });
      return;
    }
    close();
    toast.success(COPY.accepted);
  };

  return (
    <div
      className="border-y border-line py-3"
      data-testid="training-day-protein-offer"
    >
      <p className="text-style-body font-semibold text-text">{COPY.title}</p>
      <p className="mt-0.5 text-style-label text-muted">
        {COPY.body.replace("{grams}", String(Math.round(offerG)))}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={accept}>
          {COPY.accept}
        </Button>
        <Button variant="text" size="sm" onClick={close}>
          {COPY.decline}
        </Button>
      </div>
    </div>
  );
}
