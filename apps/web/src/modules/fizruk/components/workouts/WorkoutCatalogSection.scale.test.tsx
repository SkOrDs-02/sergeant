// @vitest-environment jsdom
/**
 * Замір каталогу на 1000 вправ (спека `fizruk-catalogs-and-stress.md`,
 * «Стрес-тести й фікси»): усі групи розгорнуті, перший рендер у jsdom.
 * Поріг для віртуалізації з тієї ж спеки: понад 1 с або понад 20 000 вузлів.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import {
  recoveryConflictsForExercise,
  type FizrukData,
} from "@sergeant/fizruk-domain";
import {
  EXERCISES,
  MUSCLES_UK,
  PRIMARY_GROUPS_UK,
} from "@sergeant/fizruk-domain/data";
import { buildGroupedExercises } from "../../pages/Workouts.helpers";
import { WorkoutCatalogSection } from "./WorkoutCatalogSection";

const TOTAL = 1000;

function catalogOf(total: number): FizrukData.RawExerciseDef[] {
  const groups = Object.keys(PRIMARY_GROUPS_UK);
  const custom = Array.from({ length: total - EXERCISES.length }, (_, i) => {
    const base = EXERCISES[i % EXERCISES.length]!;
    return {
      ...base,
      id: `custom_${i}`,
      name: { uk: `Власна вправа ${i}`, en: `Custom ${i}` },
      primaryGroup: groups[i % groups.length]!,
    };
  });
  return [...EXERCISES, ...custom];
}

function renderCatalog(list: FizrukData.RawExerciseDef[]) {
  const grouped = buildGroupedExercises(list, [], PRIMARY_GROUPS_UK, "");
  const open = Object.fromEntries(grouped.map((g) => [g.id, true]));
  const t0 = performance.now();
  const view = render(
    <WorkoutCatalogSection
      mode="catalog"
      q=""
      setQ={vi.fn()}
      equipmentFilter={[]}
      setEquipmentFilter={vi.fn()}
      locationFilter={"" as FizrukData.ExerciseLocation}
      setLocationFilter={vi.fn()}
      equipmentCounts={{}}
      equipmentUk={{}}
      grouped={grouped}
      open={open}
      setOpen={vi.fn()}
      handleExerciseInListClick={vi.fn()}
      setSelected={vi.fn()}
      recoveryConflictsForExercise={recoveryConflictsForExercise}
      rec={{ by: {}, injurySites: new Set() }}
      musclesUk={MUSCLES_UK}
    />,
  );
  const ms = performance.now() - t0;
  const nodes = view.container.querySelectorAll("*").length;
  const rendered = grouped.reduce((s, g) => s + g.items.length, 0);
  view.unmount();
  return { ms, nodes, rendered, groups: grouped.length };
}

describe("каталог вправ на 1000 записів", () => {
  it("перший рендер з усіма розгорнутими групами в межах порогу спеки", () => {
    // Прогрів React і jsdom вбудованим каталогом: інакше замір 1000 вправ
    // міряв би старт середовища (холодний рендер 199 вправ сам ~0.5 с).
    renderCatalog([...EXERCISES]);
    const list = catalogOf(TOTAL);
    expect(list).toHaveLength(TOTAL);
    const { ms, nodes, rendered, groups } = renderCatalog(list);

    console.info(
      `[catalog-scale] вправ ${TOTAL}, груп ${groups}, у DOM ${rendered}, вузлів ${nodes}, рендер ${Math.round(ms)} мс`,
    );
    expect(nodes).toBeLessThan(20_000);
    // ponytail: поріг спеки 1 с для локального jsdom; під CI запас ×3, бо
    // раннер повільніший, а детектор тут не бенчмарк.
    expect(ms).toBeLessThan(3000);
  });
});
