import { MorphChevron } from "@shared/components/ui/MorphChevron";
/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type {
  FizrukData,
  recoveryConflictsForExercise as recoveryConflictsForExerciseFn,
} from "@sergeant/fizruk-domain";
import { equipmentForLocation } from "@sergeant/fizruk-domain/data";
import { Input } from "@shared/components/ui/Input";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { Icon } from "@shared/components/ui/Icon";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { cn } from "@shared/lib/ui/cn";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { Sheet } from "@shared/components/ui/Sheet";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { fmt } from "../../lib/numberFmt";

const copy = fizrukPagesMessages.references;

type RecExerciseFn = typeof recoveryConflictsForExerciseFn;
type RecoveryByMap = Parameters<RecExerciseFn>[1];
type InjurySites = NonNullable<Parameters<RecExerciseFn>[2]>;

export type CatalogGroup = {
  id: string;
  label: string;
  items: FizrukData.RawExerciseDef[];
  total: number;
};

/**
 * Локація — це не нове поле в каталозі, а прочитане `equipment`
 * (`getExerciseLocations`). Підписи живуть тут, бо це UI-копія.
 */
const LOCATION_OPTIONS: ReadonlyArray<{
  id: FizrukData.ExerciseLocation;
  label: string;
}> = [
  { id: "gym", label: "Зал" },
  { id: "home", label: "Дім" },
  { id: "outdoor", label: "Вулиця" },
];

type WorkoutCatalogSectionProps = {
  mode: "log" | "catalog" | "replace";
  q: string;
  setQ: Dispatch<SetStateAction<string>>;
  equipmentFilter: string[];
  setEquipmentFilter: Dispatch<SetStateAction<string[]>>;
  locationFilter: FizrukData.ExerciseLocation;
  setLocationFilter: Dispatch<SetStateAction<FizrukData.ExerciseLocation>>;
  /** Скільки вправ дає кожен вид обладнання сам по собі в цій локації. */
  equipmentCounts: Record<string, number>;
  equipmentUk: Record<string, string>;
  grouped: CatalogGroup[];
  open: Record<string, boolean>;
  setOpen: Dispatch<SetStateAction<Record<string, boolean>>>;
  handleExerciseInListClick: (ex: FizrukData.RawExerciseDef) => void;
  setSelected: (ex: FizrukData.RawExerciseDef) => void;
  recoveryConflictsForExercise: RecExerciseFn;
  /**
   * `injurySites` обовʼязковий навмисно: без нього доменна перевірка мовчки
   * падає в дефолт «позначок немає» і травма не видна в каталозі (ADR-0083).
   */
  rec: { by: RecoveryByMap; injurySites: InjurySites };
  musclesUk: Record<string, string>;
  /**
   * Скільки разів кожна вправа вже лежить в активному тренуванні.
   * Аркуш каталогу навмисно не закривається після додавання, тож без
   * цієї позначки успішний тап не давав жодного сигналу — рядок мав
   * лише `hover`/`active` підсвітку, а на тачі вона зникає разом із
   * пальцем (звіт власника 2026-09-12). Дублі дозволені, тому
   * показуємо саме лічильник, а не булеве «додано».
   */
  addedCountByExerciseId?: Record<string, number>;
};

const catalogCopy = messages.fizruk.session;

function toggleArr(arr: string[] | null | undefined, value: string): string[] {
  const a = Array.isArray(arr) ? arr : [];
  return a.includes(value) ? a.filter((x) => x !== value) : [...a, value];
}

export function WorkoutCatalogSection({
  mode,
  q,
  setQ,
  equipmentFilter,
  setEquipmentFilter,
  locationFilter,
  setLocationFilter,
  equipmentUk,
  equipmentCounts,
  grouped,
  open,
  setOpen,
  handleExerciseInListClick,
  setSelected,
  recoveryConflictsForExercise,
  rec,
  musclesUk,
  addedCountByExerciseId,
}: WorkoutCatalogSectionProps) {
  const [equipmentOpen, setEquipmentOpen] = useState(false);

  /**
   * `gym` — найширший кошик (там доступний увесь каталог), тож він не
   * звужує список і не рахується за активний фільтр.
   */
  const hasQuery =
    q.trim().length > 0 ||
    (equipmentFilter || []).length > 0 ||
    locationFilter !== "gym";
  const availableEquipment = equipmentForLocation(locationFilter).filter(
    (id) => equipmentUk?.[id],
  );
  const hasEquipmentOptions = availableEquipment.length > 0;
  const selectedEquipment = (equipmentFilter || []).filter((id) =>
    availableEquipment.includes(id),
  );

  const resetFilters = () => {
    setQ("");
    setEquipmentFilter([]);
    setLocationFilter("gym");
  };

  /**
   * Обладнання, якого в новому місці немає, знімається одразу: інакше
   * фільтр мовчки дає нуль вправ і список виглядає зламаним.
   */
  const changeLocation = (next: FizrukData.ExerciseLocation) => {
    setLocationFilter(next);
    const allowed = equipmentForLocation(next);
    setEquipmentFilter((prev) =>
      (prev || []).filter((id) => allowed.includes(id)),
    );
  };

  return (
    <>
      <div className="relative mb-3">
        <Input
          {...searchFieldProps("workout-catalog-search")}
          placeholder="Пошук вправи"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ("")}
            aria-label="Очистити пошук"
            className="touch-target absolute right-1 top-1/2 -translate-y-1/2 text-subtle hover:text-text"
          >
            <Icon name="close" size="md" aria-hidden />
          </button>
        )}
      </div>

      {/* Місце перемикається одним дотиком, обладнання обирають списком.
          На найвужчому екрані кнопка обладнання переходить у другий рядок. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <ChoiceGroup
          items={LOCATION_OPTIONS.map(({ id, label }) => ({
            value: id,
            label,
          }))}
          value={locationFilter}
          onChange={changeLocation}
          size="sm"
          ariaLabel="Де тренуюсь"
        />
        {hasEquipmentOptions && (
          <Button
            {...(selectedEquipment.length > 0
              ? ({ variant: "solid", tone: "ink" } as const)
              : ({ variant: "outline" } as const))}
            size="sm"
            className="ml-auto px-3"
            onClick={() => setEquipmentOpen(true)}
          >
            {selectedEquipment.length > 0
              ? `${copy.equipment} · ${selectedEquipment.length}`
              : copy.equipment}
          </Button>
        )}
      </div>

      <Sheet
        open={equipmentOpen}
        onClose={() => setEquipmentOpen(false)}
        title="Обладнання"
        description={`${fmt(availableEquipment.length)} з ${fmt(
          Object.keys(equipmentUk || {}).length,
        )} видів має сенс тут`}
        footer={
          <div className="flex gap-2">
            {selectedEquipment.length > 0 && (
              <Button
                variant="ghost"
                className="flex-1"
                onClick={() => setEquipmentFilter([])}
              >
                {copy.equipmentReset}
              </Button>
            )}
            <Button
              variant="solid"
              tone="ink"
              className="flex-1"
              onClick={() => setEquipmentOpen(false)}
            >
              Готово
            </Button>
          </div>
        }
      >
        <ul className="divide-y divide-line">
          {availableEquipment.map((id) => {
            const active = (equipmentFilter || []).includes(id);
            return (
              <li key={id}>
                <button
                  type="button"
                  // Функціональний апдейт: два швидкі тапи поспіль інакше
                  // рахуються від одного застарілого масиву, і перший губиться.
                  onClick={() =>
                    setEquipmentFilter((prev) => toggleArr(prev, id))
                  }
                  aria-pressed={active}
                  className="focus-ring flex min-h-[44px] w-full items-center gap-3 py-2 text-left text-sm text-text"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-check border transition-colors",
                      active
                        ? "border-line bg-panelHi text-text"
                        : "border-border-strong",
                    )}
                  >
                    {active ? <span aria-hidden>✓</span> : null}
                  </span>
                  <span className="flex-1">{equipmentUk[id]}</span>
                  <span className="text-style-caption tabular-nums text-muted">
                    {fmt(equipmentCounts[id] ?? 0)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Sheet>

      {mode === "replace" && (
        <p className="text-style-body text-muted mb-2 leading-relaxed">
          Розкрий групу й обери вправу на заміну. Щоб переглянути мʼязи й
          обладнання, відкрий «Деталі вправи».
        </p>
      )}
      {mode === "log" && (
        <p className="text-style-body text-muted mb-2 leading-relaxed">
          Розкрий групу й тапни по вправі: вона додасться в тренування. «Деталі
          вправи» праворуч покажуть мʼязи й обладнання без додавання.
        </p>
      )}

      <div>
        {grouped.length === 0 ? (
          /*
            Порожній каталог і порожній РЕЗУЛЬТАТ ПОШУКУ — різні стани, і
            плутати їх не можна: каталог непорожній, а на запит без збігів
            екран радив «Додай першу через кнопку «+ Додати»» (браузерне QA
            2026-08-23). Друга гілка називає причину й пропонує дію, яка
            справді допоможе, — скинути запит/фільтр.
          */
          hasQuery ? (
            <EmptyState
              title="Нічого не знайшлось"
              description={
                q
                  ? `За запитом «${q}» вправ немає. Спробуй іншу назву, групу мʼязів або скинь пошук.`
                  : "За цими фільтрами вправ немає. Скинь їх або обери інші."
              }
              action={
                <button
                  type="button"
                  onClick={resetFilters}
                  className="focus-ring min-h-[44px] rounded-lg border border-line px-4 text-style-caption text-text transition-colors hover:bg-panelHi"
                >
                  Скинути пошук
                </button>
              }
            />
          ) : (
            <EmptyState
              title="Поки немає вправ"
              description="Додай першу через «+ Своя»."
            />
          )
        ) : (
          grouped.map((g) => {
            const isOpen = open[g.id] ?? false;
            const panelId = `catalog-panel-${g.id}`;
            return (
              <div key={g.id}>
                <button
                  type="button"
                  onClick={() => setOpen((o) => ({ ...o, [g.id]: !isOpen }))}
                  className="focus-ring flex min-h-[52px] w-full items-center justify-between border-b border-line py-3 text-left"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                >
                  <div className="text-style-body font-semibold text-text">
                    {g.label}
                  </div>
                  <div className="flex items-center gap-2 text-style-label tabular-nums text-muted">
                    <span>{g.total}</span>
                    <MorphChevron open={isOpen} className="text-muted" />
                  </div>
                </button>

                {isOpen && (
                  <div id={panelId} className="border-b border-line">
                    {g.items.map((ex) => {
                      const catCf = recoveryConflictsForExercise(
                        ex,
                        rec.by,
                        rec.injurySites,
                      );
                      const addedCount =
                        mode === "log"
                          ? (addedCountByExerciseId?.[ex.id] ?? 0)
                          : 0;
                      return (
                        <div
                          key={ex.id}
                          className="flex border-t border-line first:border-t-0"
                        >
                          <button
                            type="button"
                            onClick={() => handleExerciseInListClick(ex)}
                            className={cn(
                              "flex-1 min-w-0 text-left px-2 py-3 transition-colors",
                              mode === "log"
                                ? "hover:bg-panelHi active:bg-panelHi"
                                : "hover:bg-panelHi",
                              addedCount > 0 && "bg-panelHi",
                            )}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-style-label text-text truncate flex items-center gap-2">
                                  {ex?.name?.uk || ex?.name?.en}
                                </div>
                                {catCf.hasWarning && (
                                  <p
                                    className={
                                      catCf.injury.blocked
                                        ? "text-style-body text-danger-strong"
                                        : "text-style-body text-muted"
                                    }
                                  >
                                    {catCf.injury.blocked
                                      ? messages.fizruk.recoveryWarnings.injury
                                      : messages.fizruk.recoveryWarnings
                                          .recovering}
                                  </p>
                                )}
                                <div className="text-style-caption text-muted mt-0.5">
                                  Мʼязи:{" "}
                                  <span className="font-semibold text-muted">
                                    {(ex?.muscles?.primary || [])
                                      .map((id) => musclesUk?.[id] || id)
                                      .join(", ") || "—"}
                                  </span>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span className="text-style-caption text-muted tabular-nums">
                                  {typeof ex["rating"] === "number"
                                    ? fmt(ex["rating"], 1)
                                    : ""}
                                </span>
                                {mode === "log" &&
                                  (addedCount > 0 ? (
                                    // Стан праворуч, де око шукає результат
                                    // тапу, і заливкою чорнилом. Раніше
                                    // «Додано» було сірим чипом на білому
                                    // рядку — того самого кольору, що й
                                    // рядок (фідбек власника 2026-11-19).
                                    <span className="inline-flex items-center gap-1 rounded-lg bg-text px-2 py-1 text-style-caption font-semibold text-bg tabular-nums">
                                      <Icon
                                        name="check"
                                        size="sm"
                                        aria-hidden
                                      />
                                      {catalogCopy.addedBadge}
                                      {addedCount > 1
                                        ? ` ${catalogCopy.addedBadgeTimes}${addedCount}`
                                        : ""}
                                    </span>
                                  ) : (
                                    // «+» на ще не доданих рядках каже, що
                                    // тап по рядку додає, а не відкриває.
                                    <span
                                      aria-hidden
                                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-control text-muted"
                                    >
                                      <Icon name="plus" size="sm" />
                                    </span>
                                  ))}
                              </div>
                            </div>
                          </button>

                          {mode !== "catalog" && (
                            <button
                              type="button"
                              className="shrink-0 w-12 min-h-[48px] flex items-center justify-center border-l border-line text-muted hover:text-text hover:bg-panelHi transition-colors"
                              aria-label="Деталі вправи"
                              onClick={() => setSelected(ex)}
                            >
                              <Icon name="info" size="lg" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {g.total > g.items.length && (
                      <div className="px-4 py-3 text-style-caption text-muted border-t border-line">
                        Показано {g.items.length} з {g.total} (уточни пошук щоб
                        звузити)
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </>
  );
}
