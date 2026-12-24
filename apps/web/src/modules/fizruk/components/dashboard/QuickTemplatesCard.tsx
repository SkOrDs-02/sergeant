/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Картка «Шаблони» на Огляді. Рядок не навігація, а старт: тап по шаблону
 * одразу створює тренування, тому дія названа явно — кнопка «Почати» з
 * `aria-label` із назвою шаблону (аудит Фізрука D1, 2026-11-29).
 */
import { Button } from "@shared/components/ui/Button";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { pluralExercises } from "@sergeant/shared";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";

export interface QuickTemplateRow {
  readonly id: string;
  readonly name: string;
  readonly picks: readonly RawExerciseDef[];
  /** Скільки мʼязів шаблону ще відновлюються. Назви стоять лише в hero. */
  readonly recoveringCount: number;
}

export interface QuickTemplatesCardProps {
  readonly rows: readonly QuickTemplateRow[];
  /** Hero вже пропонує тренування, тож це «Інший план», а не «Шаблони». */
  readonly alternative: boolean;
  readonly onStart: (row: QuickTemplateRow) => void;
}

export function QuickTemplatesCard({
  rows,
  alternative,
  onStart,
}: QuickTemplatesCardProps) {
  const copy = messages.fizruk.dashboardTemplateStart;
  const title = alternative ? copy.otherTitle : copy.title;
  return (
    <section aria-label={title}>
      {/* Була «Швидкий старт», як і кнопка на вкладці «Тренування», яка
          робила інше (власник 2026-09-16). */}
      <SectionHeading as="h2" size="lg" className="mb-1">
        {title}
      </SectionHeading>
      <div className="flex flex-col divide-y divide-line">
        {rows.map((row) => (
          <div key={row.id} className="flex items-center gap-3 min-h-14 py-1">
            <div className="min-w-0 flex-1">
              <div className="text-style-body font-semibold text-text [overflow-wrap:anywhere]">
                {row.name}
              </div>
              <div className="text-style-label text-muted">
                {row.picks.length > 0
                  ? `${row.picks.length} ${pluralExercises(row.picks.length)}`
                  : copy.noExercises}
              </div>
              {row.recoveringCount > 0 && (
                <div className="text-style-label text-muted">
                  {copy.recovering.replace("{n}", String(row.recoveringCount))}
                </div>
              )}
            </div>
            <Button
              variant="text"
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
    </section>
  );
}
