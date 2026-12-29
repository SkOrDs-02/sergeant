/**
 * Last validated: 2026-12-29
 * Status: Active
 *
 * «Зберегти як шаблон» на завершеному тренуванні: аркуш із назвою, далі тост
 * із переходом у «Шаблони». Кнопки немає, коли жодної вправи з каталогу
 * (наприклад, «Заняття й час»): порожній шаблон стартувати не можна.
 */
import { useId, useMemo, useState } from "react";
import type { Workout } from "@sergeant/fizruk-domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { Label } from "@shared/components/ui/FormField";
import { Sheet } from "@shared/components/ui/Sheet";
import { useToast } from "@shared/hooks/useToast";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import type { WorkoutTemplate } from "../../hooks/useWorkoutTemplates";
import { workoutRowTitle } from "../../lib/workoutHistoryRow";
import { workoutToTemplate } from "../../lib/workoutToTemplate";

const copy = fizrukPagesMessages.saveTemplate;

export interface SaveWorkoutAsTemplateProps {
  workout: Workout;
  exercises: readonly RawExerciseDef[];
  templates: readonly WorkoutTemplate[];
  addTemplate: (
    name: string,
    exerciseIds: string[],
    opts?: { groups?: unknown[] },
  ) => WorkoutTemplate;
  onOpenTemplates?: (() => void) | undefined;
}

export function SaveWorkoutAsTemplate({
  workout,
  exercises,
  templates,
  addTemplate,
  onOpenTemplates,
}: SaveWorkoutAsTemplateProps) {
  const toast = useToast();
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const draft = useMemo(() => {
    const ids = new Set(exercises.map((e) => e.id));
    return workoutToTemplate(workout, (id) => ids.has(id));
  }, [workout, exercises]);
  if (draft.exerciseIds.length === 0) return null;

  const setKey = draft.exerciseIds.join("|");
  const existing = templates.find(
    (t) => (t.exerciseIds || []).join("|") === setKey,
  );
  const defaultName = workoutRowTitle(workout);

  const save = () => {
    const saved = addTemplate(name.trim() || defaultName, draft.exerciseIds, {
      groups: draft.groups,
    });
    setOpen(false);
    toast.success(
      copy.saved.replace("{name}", () => saved.name),
      6000,
      onOpenTemplates && { label: copy.open, onClick: onOpenTemplates },
    );
  };

  return (
    <>
      <Button
        variant="outline"
        tone="neutral"
        className="w-full h-12 mt-2"
        onClick={() => {
          setName(defaultName);
          setOpen(true);
        }}
      >
        {copy.cta}
      </Button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={copy.title}
        description={copy.description}
        panelClassName="fizruk-sheet"
        footer={
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1 h-12 min-h-[44px]"
              onClick={() => setOpen(false)}
            >
              {copy.cancel}
            </Button>
            <Button
              variant="solid"
              tone="neutral"
              className="flex-1 h-12 min-h-[44px]"
              onClick={save}
            >
              {copy.save}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 pb-2">
          <div>
            <Label htmlFor={nameId}>{copy.nameLabel}</Label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) save();
              }}
            />
          </div>
          {existing ? (
            <p className="text-style-caption text-muted">
              {copy.exists.replace("{name}", () => existing.name)}
            </p>
          ) : null}
          {draft.skipped.length > 0 ? (
            <p className="text-style-caption text-muted">
              {copy.skipped.replace("{names}", () => draft.skipped.join(", "))}
            </p>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
