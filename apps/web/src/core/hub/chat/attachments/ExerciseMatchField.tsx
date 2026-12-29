/**
 * Status: Active
 *
 * Вправа каталогу для назви з файлу: кнопка-поле відкриває аркуш із
 * пошуком. Нативний `<select>` на 400+ вправ пошуку не має, і виправити
 * хибне зіставлення означало гортати весь каталог.
 */
import { useId, useMemo, useState } from "react";
import { FizrukData } from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { SearchClearButton } from "@shared/components/ui/SearchClearButton";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Sheet } from "@shared/components/ui/Sheet";
import { cn } from "@shared/lib/ui/cn";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";

type ExerciseDef = FizrukData.RawExerciseDef;

const SIMILAR_LIMIT = 8;

function exerciseName(d: ExerciseDef): string {
  return d.name?.uk || d.name?.en || d.id;
}

interface ExerciseMatchFieldProps {
  /** Назва вправи точно як у файлі. */
  nameSource: string;
  /** Обрана вправа; `null` означає «створити нову». */
  catalogId: string | null;
  pool: ExerciseDef[];
  onChange: (catalogId: string | null) => void;
}

export function ExerciseMatchField({
  nameSource,
  catalogId,
  pool,
  onChange,
}: ExerciseMatchFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = catalogId ? pool.find((d) => d.id === catalogId) : undefined;
  const value = selected
    ? exerciseName(selected)
    : COPY.createExercise(nameSource);
  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${COPY.exerciseLabel(nameSource)}: ${value}`}
        onClick={() => setOpen(true)}
        className="focus-ring flex min-h-12 w-full items-center gap-2 rounded-lg border border-control bg-panelHi py-2 pl-4 pr-3 text-left text-style-body text-text"
      >
        <span className="min-w-0 flex-1 wrap-break-word">{value}</span>
        <Icon
          name="chevron-down"
          size="sm"
          className="shrink-0 text-subtle"
          aria-hidden
        />
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={COPY.pickerTitle}
        description={COPY.pickerSource(nameSource)}
        footer={
          <Button
            variant="outline"
            className="h-auto min-h-11 w-full whitespace-normal py-2 wrap-break-word"
            onClick={() => pick(null)}
          >
            {COPY.createExercise(nameSource)}
          </Button>
        }
      >
        <ExerciseChoices
          nameSource={nameSource}
          selected={selected}
          pool={pool}
          onPick={pick}
        />
      </Sheet>
    </>
  );
}

function ExerciseChoices({
  nameSource,
  selected,
  pool,
  onPick,
}: {
  nameSource: string;
  selected: ExerciseDef | undefined;
  pool: ExerciseDef[];
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const similar = useMemo(() => {
    const near = FizrukData.similarExercises(nameSource, pool, SIMILAR_LIMIT);
    return selected
      ? [selected, ...near.filter((d) => d.id !== selected.id)]
      : near;
  }, [nameSource, pool, selected]);
  const found = useMemo(() => {
    if (!q) return [];
    const exact = FizrukData.searchExercises(q, pool);
    // Запит російською чи з назвою обладнання іншими словами: найближчі.
    return exact.length > 0
      ? exact
      : FizrukData.similarExercises(q, pool, SIMILAR_LIMIT);
  }, [q, pool]);

  return (
    <div className="space-y-4">
      <div className="relative">
        <Input
          {...searchFieldProps("attachment-exercise-search")}
          aria-label={COPY.pickerSearch}
          placeholder={COPY.pickerSearch}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pr-12"
        />
        {query && (
          <SearchClearButton
            label={COPY.pickerSearchClear}
            onClear={() => setQuery("")}
            className="absolute right-1 top-1/2 -translate-y-1/2"
          />
        )}
      </div>
      {q && found.length === 0 && (
        <p role="status" className="text-style-body text-muted">
          {COPY.pickerEmpty}
        </p>
      )}
      {q ? (
        <ExerciseList items={found} selected={selected} onPick={onPick} />
      ) : (
        <>
          <ExerciseList
            title={COPY.pickerSimilar}
            items={similar}
            selected={selected}
            onPick={onPick}
          />
          <ExerciseList
            title={COPY.pickerAll}
            items={pool}
            selected={selected}
            onPick={onPick}
          />
        </>
      )}
    </div>
  );
}

function ExerciseList({
  title,
  items,
  selected,
  onPick,
}: {
  title?: string;
  items: readonly ExerciseDef[];
  selected: ExerciseDef | undefined;
  onPick: (id: string) => void;
}) {
  const titleId = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={title ? titleId : undefined}>
      {title && (
        <SectionHeading as="h3" size="xs" className="mb-2" id={titleId}>
          {title}
        </SectionHeading>
      )}
      <ul className="divide-y divide-line overflow-hidden rounded-panel bg-panel">
        {items.map((d) => {
          const active = d.id === selected?.id;
          return (
            <li key={d.id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onPick(d.id)}
                className="focus-ring flex min-h-[48px] w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-panelHi"
              >
                <span
                  className={cn(
                    "min-w-0 flex-1 text-style-body text-text wrap-break-word",
                    active && "font-semibold",
                  )}
                >
                  {exerciseName(d)}
                </span>
                {active && (
                  <Icon
                    name="check"
                    size="sm"
                    className="shrink-0"
                    aria-hidden
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
