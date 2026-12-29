import { useEffect, useReducer, useSyncExternalStore } from "react";
import {
  readActiveSqliteVfs,
  subscribeActiveSqliteVfs,
} from "../db/storageBackendState";
import {
  getHubRestoreBlock,
  getHubRestoreModuleBlock,
  type HubRestoreBlock,
  type HubRestoreModule,
} from "./hubBackupReadiness";

const POLL_MS = 500;

/**
 * Сховище може змінитися, коли панель уже відкрита. Готовність модулів
 * і мітка pull не мають підписки, тож хук опитує їх, доки імпорт чекає.
 * Якщо задано `module`, потрібна готовність лише цього модуля.
 */
export function useHubRestoreBlock(module?: HubRestoreModule): HubRestoreBlock {
  useSyncExternalStore(
    subscribeActiveSqliteVfs,
    readActiveSqliteVfs,
    readActiveSqliteVfs,
  );
  const [, poll] = useReducer((tick: number) => tick + 1, 0);
  const block = module
    ? getHubRestoreModuleBlock(module)
    : getHubRestoreBlock();
  useEffect(() => {
    if (block === null || block === "storage") return;
    const id = globalThis.setInterval(poll, POLL_MS);
    return () => globalThis.clearInterval(id);
  }, [block]);
  return block;
}

/** `true`, коли контексти, кеші й (для акаунта) перший pull готові. */
export function useHubRestoreReady(): boolean {
  return useHubRestoreBlock() === null;
}
