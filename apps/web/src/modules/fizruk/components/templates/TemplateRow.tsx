/** Status: Active */
import { useId, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import type { WorkoutTemplate } from "../../hooks/useWorkoutTemplates";
import {
  TemplateExercisePlanList,
  type TemplateExercisePlanListProps,
} from "./TemplateExercisePlanList";

const copy = fizrukPagesMessages.references;
const card = messages.fizruk.templateCard;

/** Рядок шаблону: назва, вправи, «Почати». План і правка за тапом по назві. */
export function TemplateRow({
  template,
  nameOf,
  plans,
  onStart,
  onEdit,
  onDelete,
}: {
  template: WorkoutTemplate;
  nameOf: (id: string) => string;
  plans: TemplateExercisePlanListProps["plans"];
  onStart?: ((template: WorkoutTemplate) => void) | undefined;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const ids = template.exerciseIds || [];
  const groups = (template.groups || []).length;
  return (
    <li>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="focus-ring flex min-h-[56px] min-w-0 flex-1 items-center gap-2 py-3 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-style-body font-semibold text-text wrap-break-word">
              {template.name}
            </span>
            <span className="block text-style-caption text-muted">
              {ids.map(nameOf).join(", ")}
              {groups > 0 &&
                ` · ${groups} ${pluralUa(groups, {
                  one: card.supersetOne,
                  few: card.supersetFew,
                  many: card.supersetMany,
                })}`}
            </span>
          </span>
          <MorphChevron open={open} className="shrink-0 text-subtle" />
        </button>
        {onStart && (
          <Button
            variant="text"
            className="-mr-2 shrink-0"
            onClick={() => onStart(template)}
            disabled={ids.length === 0}
            aria-label={`${card.start}: ${template.name}`}
          >
            {card.start}
          </Button>
        )}
      </div>
      <div id={panelId} hidden={!open} className="pb-3">
        <TemplateExercisePlanList
          exerciseIds={ids}
          nameOf={nameOf}
          plans={plans}
        />
        <div className="-mx-2 mt-1 flex gap-2">
          <Button variant="text" onClick={onEdit}>
            {copy.editTemplate}
          </Button>
          <Button
            variant="text"
            className="text-danger-strong hover:text-danger-strong dark:text-danger dark:hover:text-danger"
            onClick={onDelete}
            aria-label={`Видалити шаблон ${template.name}`}
          >
            {copy.deleteTemplate}
          </Button>
        </div>
      </div>
    </li>
  );
}
