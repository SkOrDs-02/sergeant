/**
 * Status: Active
 *
 * Вправи, схожі на назву з чужого застосунку. `searchExercises` вимагає
 * кожне слово запиту, тож на «Шраги в машине Смита» чи «Shrug (Smith
 * Machine)» не дає нічого. Тут рахується частка спільних слів (рідкісне слово
 * важить більше за «лежачи»), а російське й українське написання зводяться
 * до спільної основи.
 */
import type { RawExerciseDef } from "./index.js";

const STEM_LENGTH = 4;

/** «Сміта» і «Смита», «розгинання» і «разгибание» дають однакову основу. */
function foldLetters(word: string): string {
  return word
    .replace(/^сг/, "зг")
    .replace(/гиба/, "гина")
    .replace(/[иіїы]/g, "и")
    .replace(/[еєэё]/g, "е")
    .replace(/[ґ]/g, "г")
    .replace(/[оа]/g, "а")
    .replace(/[ьъ]/g, "");
}

function stems(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/['’ʼ`]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);
  return new Set(words.map((w) => foldLetters(w).slice(0, STEM_LENGTH)));
}

type Weight = (stem: string) => number;

/** Вага основи за рідкістю серед вправ набору. */
function stemWeights(perExercise: readonly Set<string>[][]): Weight {
  const uses = new Map<string, number>();
  for (const labels of perExercise) {
    for (const stem of new Set(labels.flatMap((l) => [...l]))) {
      uses.set(stem, (uses.get(stem) ?? 0) + 1);
    }
  }
  return (stem) => Math.log(1 + perExercise.length / (uses.get(stem) ?? 1));
}

/** Зважений коефіцієнт Дайса: частка спільних основ двох назв, 0..1. */
function overlap(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
  weight: Weight,
): number {
  const sum = (stems: Iterable<string>) =>
    [...stems].reduce((n, stem) => n + weight(stem), 0);
  const total = sum(a) + sum(b);
  if (total === 0) return 0;
  return (2 * sum([...a].filter((stem) => b.has(stem)))) / total;
}

/** До `limit` вправ, найближчих за назвою чи аліасом; без збігу порожньо. */
export function similarExercises(
  name: string,
  pool: readonly RawExerciseDef[],
  limit: number,
): RawExerciseDef[] {
  const query = stems(name);
  const labels = pool.map((ex) =>
    [ex.name?.uk, ex.name?.en, ...(ex.aliases ?? [])].map((l) =>
      stems(l ?? ""),
    ),
  );
  const weight = stemWeights(labels);
  return pool
    .map((ex, index) => ({
      ex,
      index,
      score: Math.max(
        ...(labels[index] ?? []).map((l) => overlap(query, l, weight)),
      ),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((row) => row.ex);
}
