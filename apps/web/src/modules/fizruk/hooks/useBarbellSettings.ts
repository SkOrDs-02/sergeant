import { useCallback, useMemo, useState } from "react";
import { safeReadLSValidated, safeWriteLS } from "@shared/lib/storage/storage";
import { STORAGE_KEYS } from "@sergeant/shared";
import {
  BAR_WEIGHTS_KG,
  DEFAULT_BAR_KG,
  PLATE_SIZES_KG,
  WARMUP_STEPS,
  type WarmupStepId,
} from "@sergeant/fizruk-domain";
import {
  BarbellSettingsSchema,
  type BarbellSettings,
} from "./useBarbellSettings.schema";

const KEY = STORAGE_KEYS.FIZRUK_BARBELL_SETTINGS;

const read = () =>
  safeReadLSValidated(KEY, BarbellSettingsSchema, {} as BarbellSettings);

/**
 * Гриф, наявні диски й памʼять розминкових кроків за вправою. Живе на
 * пристрої, як `useRestSettings`: зал у телефоні один, синхронізації немає.
 */
export function useBarbellSettings() {
  const [settings, setSettings] = useState<BarbellSettings>(read);

  const patch = useCallback((next: Partial<BarbellSettings>) => {
    // Читаємо сховище наново: екран іншої вправи міг записати свою памʼять.
    const merged = { ...read(), ...next };
    setSettings(merged);
    safeWriteLS(KEY, merged);
  }, []);

  const barKg = BAR_WEIGHTS_KG.some((kg) => kg === settings.barKg)
    ? (settings.barKg as number)
    : DEFAULT_BAR_KG;
  const missing = settings.missingPlates;
  const plates = useMemo(
    () => PLATE_SIZES_KG.filter((kg) => !missing?.includes(kg)),
    [missing],
  );

  const setBarKg = useCallback((kg: number) => patch({ barKg: kg }), [patch]);

  const setPlates = useCallback(
    (available: readonly number[]) =>
      patch({
        missingPlates: PLATE_SIZES_KG.filter((kg) => !available.includes(kg)),
      }),
    [patch],
  );

  /** Без запису для вправи пропонуємо всі кроки. */
  const warmupStepsFor = useCallback(
    (exerciseId: string | null | undefined): WarmupStepId[] => {
      const saved = exerciseId
        ? settings.warmupByExercise?.[exerciseId]
        : undefined;
      return WARMUP_STEPS.map((s) => s.id).filter(
        (id) => !saved || saved.includes(id),
      );
    },
    [settings.warmupByExercise],
  );

  const rememberWarmupSteps = useCallback(
    (exerciseId: string, steps: readonly WarmupStepId[]) =>
      patch({
        warmupByExercise: {
          ...read().warmupByExercise,
          [exerciseId]: [...steps],
        },
      }),
    [patch],
  );

  return {
    barKg,
    plates,
    setBarKg,
    setPlates,
    warmupStepsFor,
    rememberWarmupSteps,
  };
}

export type BarbellSettingsApi = ReturnType<typeof useBarbellSettings>;
