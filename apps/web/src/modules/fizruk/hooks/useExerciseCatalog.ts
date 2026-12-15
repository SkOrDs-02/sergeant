import { useCallback, useMemo } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import { FizrukData } from "@sergeant/fizruk-domain";
import { triggerFizrukDualWrite } from "../lib/sqliteWriter/index";
import { extractCustomExerciseSnapshots } from "../lib/fizrukDualWriteState";
import {
  fizrukDualWriteTransition,
  useFizrukIntendedSlice,
} from "../lib/fizrukDualWriteIntent";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";
import { isSameExerciseName } from "../lib/customExerciseId";

type RawExerciseDef = FizrukData.RawExerciseDef;

/**
 * Хук-обгортка над каталогом вправ із пакета `@sergeant/fizruk-domain`.
 *
 * Stage 8 PR #057f-tombstone: користувацькі вправи персистяться лише
 * через SQLite (`fizruk_custom_exercises`), а базові — беруться зі
 * статично імпортованого JSON-каталогу пакета. LS-сторінка
 * (`fizruk_custom_exercises_v1`) дренажиться у SQLite на першому boot
 * через `importFizrukResidualFromLs` і після того видаляється.
 */
export function useExerciseCatalog() {
  const catalogData = FizrukData.EXERCISE_CATALOG;
  const sqliteCacheTick = useFizrukSqliteReadTick();
  const [customExercises, setCustomExercises] = useSqliteTickOverlay<
    RawExerciseDef[]
  >(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null ? undefined : cache.customExercises;
    },
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null ? [] : cache.customExercises;
    },
  );

  const primaryGroupsUk = FizrukData.PRIMARY_GROUPS_UK;
  const equipmentUk = FizrukData.EQUIPMENT_UK;
  const musclesUk = FizrukData.MUSCLES_UK;
  const musclesByPrimaryGroup = FizrukData.MUSCLES_BY_PRIMARY_GROUP;

  const intended = useFizrukIntendedSlice<"customExercises">(sqliteCacheTick);

  const persistCustom = useCallback(
    (next: RawExerciseDef[]) => {
      setCustomExercises(next);
      const transition = fizrukDualWriteTransition(
        "customExercises",
        intended,
        extractCustomExerciseSnapshots(next),
      );
      try {
        triggerFizrukDualWrite(transition.prev, transition.next);
      } catch {
        /* trigger is fire-and-forget — never propagate */
      }
    },
    [intended, setCustomExercises],
  );

  const exercises = useMemo(
    () =>
      FizrukData.mergeExerciseCatalog(customExercises, FizrukData.EXERCISES),
    [customExercises],
  );

  const search = useCallback(
    (query: string) =>
      query.trim() ? FizrukData.searchExercises(query, exercises) : exercises,
    [exercises],
  );

  const addExercise = useCallback(
    (ex: RawExerciseDef) => {
      if (!ex?.id) throw new Error("id is required");
      if (!ex?.name?.uk) throw new Error("name.uk is required");
      // id випадковий (`custom_<uuid>`, аудит data-01), тож «та сама назва =
      // та сама вправа» більше не виходить саме з id, як було зі slug: беремо
      // id наявної вправи з тією самою назвою і перезаписуємо її, а не
      // плодимо дубль (підходи в тренуваннях посилаються на старий id).
      const sameName = customExercises.find(
        (x) => x?.id !== ex.id && isSameExerciseName(x?.name?.uk, ex.name?.uk),
      );
      const id = sameName?.id ?? ex.id;
      const next = [
        { ...ex, id, _custom: true },
        ...customExercises.filter((x) => x?.id !== id),
      ];
      persistCustom(next);
    },
    [customExercises, persistCustom],
  );

  const removeExercise = useCallback(
    (id: string) => {
      if (!id) return false;
      const next = customExercises.filter((x) => x?.id !== id);
      if (next.length === customExercises.length) return false;
      persistCustom(next);
      return true;
    },
    [customExercises, persistCustom],
  );

  return {
    catalog: catalogData,
    exercises,
    search,
    primaryGroupsUk,
    equipmentUk,
    musclesUk,
    musclesByPrimaryGroup,
    addExercise,
    removeExercise,
    customExercises,
    catalogLoading: false,
  };
}
