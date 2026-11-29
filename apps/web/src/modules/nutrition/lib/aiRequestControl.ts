/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Дві дрібні шини для AI-запитів Їжі, які не мають спільного React-предка
 * серед файлів модуля, що їх можна правити: хук запитів живе в `NutritionApp`,
 * кнопка «Скасувати» стоїть у картці плану / рецептів / кроці фото, а
 * paywall — у `NutritionOverlays`.
 *
 *  1. Скасування. Хук реєструє функцію скасування на тип запиту, картка
 *     викликає `cancelAiRequest(kind)`. Скасування обриває мережевий запит
 *     (`AbortController` на запит, `signal` іде в api-client) і знецінює
 *     токен: відповідь, що встигла приїхати, ігнорується без помилки й не
 *     чіпає попередній результат; `AbortError` помилкою не показується.
 *  2. Квота. 429 `AI_QUOTA` від плану / рецептів / списку покупок повідомляє
 *     слухача, що відкриває paywall (так само, як фото через `onQuotaExceeded`).
 */

export type AiRequestKind =
  "dayPlan" | "weekPlan" | "recipes" | "photo" | "shopping";

const cancellers = new Map<AiRequestKind, () => void>();

/** Повертає функцію відписки. Не скасовує запит на розмонтуванні. */
export function registerAiCanceller(
  kind: AiRequestKind,
  cancel: () => void,
): () => void {
  cancellers.set(kind, cancel);
  return () => {
    if (cancellers.get(kind) === cancel) cancellers.delete(kind);
  };
}

export function cancelAiRequest(kind: AiRequestKind): void {
  cancellers.get(kind)?.();
}

const quotaListeners = new Set<() => void>();

export function subscribeAiQuotaExceeded(listener: () => void): () => void {
  quotaListeners.add(listener);
  return () => {
    quotaListeners.delete(listener);
  };
}

export function notifyAiQuotaExceeded(): void {
  for (const listener of [...quotaListeners]) listener();
}
