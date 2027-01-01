/** Status: Active */
import { AppState } from "react-native";

import { bootSyncEngineReader, bootSyncEngineWriter } from "./singleton";

export function bootSyncOnForeground(
  captureException: (error: unknown, context?: Record<string, unknown>) => void,
): () => void {
  const boot = (): void => {
    void bootSyncEngineWriter({ captureException });
    void bootSyncEngineReader({ captureException });
  };
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") boot();
  });

  boot();
  return () => subscription.remove();
}
