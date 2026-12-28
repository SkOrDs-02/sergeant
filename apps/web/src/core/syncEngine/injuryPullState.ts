// Status: Active. Отримані позначки болю ще не потрапили в кеш Фізрука.
const listeners = new Set<() => void>();
let applying = 0;

export function subscribeInjuryPull(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isApplyingInjuries() {
  return applying > 0;
}

// Старий reader може завершити запис уже після запуску нового.
export function beginInjuryPull() {
  applying++;
  if (applying === 1) listeners.forEach((listener) => listener());
  return () => {
    applying--;
    if (applying === 0) listeners.forEach((listener) => listener());
  };
}
