/**
 * Status: Active
 *
 * Епоха «історія банку оновилась». Бекфіл історії пише в дзеркало і на
 * сервері, а React Query після інвалідації перезавантажує лише запити з
 * підписниками; історичні діапазони йдуть через `queryClient.fetchQuery`
 * без підписників, тож самі не перечитуються. Споживачі історії (Аналітика,
 * тренд, історія готівки, `historyTx` Операцій) беруть епоху в залежності
 * і перечитують, коли вона зростає. Піднімає її `useMonoBackfillProgress`
 * разом з інвалідацією (завершений або невдалий прогін).
 */
import { useSyncExternalStore } from "react";

let epoch = 0;
const listeners = new Set<() => void>();

export function bumpMonoHistoryEpoch(): void {
  epoch += 1;
  for (const l of [...listeners]) l();
}

export function getMonoHistoryEpoch(): number {
  return epoch;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMonoHistoryEpoch(): number {
  return useSyncExternalStore(
    subscribe,
    getMonoHistoryEpoch,
    getMonoHistoryEpoch,
  );
}
