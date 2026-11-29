/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Картка «Шаблони» на Огляді. Рядок не навігація, а старт: тап по шаблону
 * одразу створює тренування, тому дія названа явно — кнопка «Почати» з
 * `aria-label` із назвою шаблону (аудит Фізрука D1, 2026-11-29).
 */
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { pluralExercises } from "@sergeant/shared";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";

export interface QuickTemplateRow {
  readonly id: string;
  readonly name: string;
  readonly picks: readonly RawExerciseDef[];
}

export interface QuickTemplatesCardProps {
  readonly rows: readonly QuickTemplateRow[];
  readonly recent: boolean;
  readonly onStart: (row: QuickTemplateRow) => void;
}

export function QuickTemplatesCard({
  rows,
  recent,
  onStart,
}: QuickTemplatesCardProps) {
  const copy = messages.fizruk.dashboardTemplateStart;
  return (
    <Card as="section" prominence="panel" aria-label={copy.title}>
      <div className="flex items-center justify-between gap-2 mb-3">
        {/* Була «Швидкий старт» — так само називалась кнопка на вкладці
            «Тренування», яка робила інше (власник 2026-09-16). */}
        <SectionHeading as="h2" size="lg" variant="fizruk">
          {copy.title}
        </SectionHeading>
        <span className="text-style-caption text-muted">
          {recent ? copy.recent : copy.latest}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        {rows.map((row) => (
          <div
            key={row.id}
            className="flex items-center gap-3 rounded-lg p-3 min-h-[52px]"
          >
            <div className="min-w-0 flex-1">
              <div className="text-style-label text-text truncate">
                {row.name}
              </div>
              <div className="text-style-caption text-muted mt-0.5">
                {row.picks.length > 0
                  ? `${row.picks.length} ${pluralExercises(row.picks.length)}`
                  : copy.noExercises}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="min-h-[44px] min-w-[44px] focus-visible:ring-2 focus-visible:ring-focus/45"
              aria-label={copy.aria.replace("{name}", row.name)}
              disabled={row.picks.length === 0}
              onClick={() => onStart(row)}
            >
              {copy.label}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}
