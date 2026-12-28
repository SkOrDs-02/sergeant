/** Status: Active */

let requested = false;

/** Порожній журнал Фізрука просить відкрити імпорт одразу після переходу. */
export function requestStrongImport(): void {
  requested = true;
}

export function isStrongImportRequested(): boolean {
  return requested;
}

export function clearStrongImportRequest(): void {
  requested = false;
}
