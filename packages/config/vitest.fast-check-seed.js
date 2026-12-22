/**
 * Vitest setup file: один сід fast-check на весь прогін.
 *
 * Без нього fast-check бере сід з годинника, тож property-тест, який падає
 * на одному наборі з тисячі, червонів на випадковому PR, що його не чіпав, і
 * зеленів на перезапуску. Знахідка губилась, а чужий PR чекав (рішення
 * власника 2026-12-16). Тепер PR і `main` ганяють той самий набір, а новий
 * шукає щотижнева джоба `property-random-seed` у `ci.yml`.
 *
 * `FAST_CHECK_SEED`:
 *  - не задано: фіксований сід нижче;
 *  - число: цей сід, щоб відтворити падіння зі звіту fast-check;
 *  - `random`: сід з годинника, як у fast-check за замовчуванням.
 *
 * Тест із власним `seed` у параметрах `fc.assert` лишається на своєму.
 */
import { configureGlobal } from "fast-check";

const DEFAULT_SEED = 20261215;

const raw = process.env.FAST_CHECK_SEED;
if (raw !== "random") {
  const seed = raw ? Number(raw) : DEFAULT_SEED;
  // Одруківка в `random` інакше мовчки дала б сід 0 замість випадкового.
  if (Number.isNaN(seed)) {
    throw new Error(`FAST_CHECK_SEED: очікую число або "random", маю "${raw}"`);
  }
  configureGlobal({ seed });
}
