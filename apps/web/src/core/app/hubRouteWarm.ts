/**
 * Last validated: 2026-12-16
 * Status: Active
 */

/**
 * Чи хаб уже рендерився в цьому документі, тобто чи його лінивий маршрут
 * завантажений. Окремий легкий модуль, щоб `useHubNavigation` міг спитати
 * це, не тягнучи `HubPage` у критичний шлях.
 *
 * `goToHub` комітить хаб синхронно лише на теплому маршруті: на холодному
 * (застосунок відкрито одразу в модулі) синхронний коміт на замірі був
 * повільнішим за типовий перехід роутера.
 */
let warm = false;

export function markHubRouteWarm(): void {
  warm = true;
}

export function isHubRouteWarm(): boolean {
  return warm;
}
