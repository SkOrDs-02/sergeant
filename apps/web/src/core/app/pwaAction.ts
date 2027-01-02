import {
  safeReadStringLSDurable,
  safeReadStringSS,
  safeRemoveLSDurable,
  safeRemoveSS,
  safeWriteSS,
} from "@shared/lib/storage/storage";

export const PWA_ACTION_KEY = "pwa_pending_action";

export function rememberPwaAction(action: string): void {
  safeWriteSS(PWA_ACTION_KEY, action);
}

export function readPendingPwaAction(): string | null {
  return (
    safeReadStringSS(PWA_ACTION_KEY) ||
    safeReadStringLSDurable(PWA_ACTION_KEY) ||
    null
  );
}

export function clearPendingPwaAction(): void {
  safeRemoveSS(PWA_ACTION_KEY);
  // Прибираємо також залишок від версій, що записували дію в спільне KV.
  if (safeReadStringLSDurable(PWA_ACTION_KEY) !== null) {
    safeRemoveLSDurable(PWA_ACTION_KEY);
  }
}
