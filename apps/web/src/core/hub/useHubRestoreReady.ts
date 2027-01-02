import { useEffect, useReducer, useSyncExternalStore } from "react";
import {
  readActiveSqliteVfs,
  subscribeActiveSqliteVfs,
} from "../db/storageBackendState";
import { getHubRestoreBlock, type HubRestoreBlock } from "./hubBackupReadiness";

const POLL_MS = 500;

/**
 * Сховище може змінитися, коли панель уже відкрита. Готовність модулів
 * і мітка pull не мають підписки, тож хук опитує їх, доки імпорт чекає.
 */
export function useHubRestoreBlock(): HubRestoreBlock {
  useSyncExternalStore(
    subscribeActiveSqliteVfs,
    readActiveSqliteVfs,
    readActiveSqliteVfs,
  );
  const [, poll] = useReducer((tick: number) => tick + 1, 0);
  const block = getHubRestoreBlock();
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
