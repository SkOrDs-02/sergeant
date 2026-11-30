/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Злиття `prefs_json` рядка `nutrition_prefs` на pull.
 *
 * AI-CONTEXT: сервер після злиття патчу шле автору злитий повний рядок
 * (follow-up оп). Серверний рядок, створений колись із патчу, може не мати
 * усіх ключів, тож повна заміна стерла б локальні цілі чи шаблони. Тому
 * вхідні ключі перекривають, а локальні ключі, яких у вхідному немає,
 * лишаються. Стару-за-мітками оп до цього не доходить: її відсіює LWW-guard.
 */

function parseObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return parseObject(JSON.parse(value) as unknown);
    } catch {
      return null;
    }
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/**
 * Повертає значення `prefs_json` для запису в локальний рядок: JSON-рядок
 * `{...локальний, ...вхідний}`, а якщо одне зі значень не обʼєкт - вхідне як є.
 */
export function mergeNutritionPrefsJson(
  local: unknown,
  incoming: unknown,
): unknown {
  const incomingObj = parseObject(incoming);
  const localObj = parseObject(local);
  if (incomingObj === null || localObj === null) return incoming;
  return JSON.stringify({ ...localObj, ...incomingObj });
}
