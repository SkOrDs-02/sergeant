import { useEffect, useState } from "react";
import {
  getHubRestoreBlock,
  getHubRestoreModuleBlock,
  type HubRestoreBlock,
  type HubRestoreModule,
} from "./hubBackupReadiness";

const POLL_MS = 500;

/**
 * Чому імпорт ще заблокований (`loading` / `sync`) або `null`, коли можна.
 * Стан у памʼяті модулів і в мітці pull без підписки, тож хук опитує, доки не
 * отримає `null`, і далі перестає (`hubBackupReadiness.ts`). З `module`
 * чекає лише цей модуль: імпорту тренувань байдуже до Фініка.
 */
export function useHubRestoreBlock(module?: HubRestoreModule): HubRestoreBlock {
  const read = () =>
    module ? getHubRestoreModuleBlock(module) : getHubRestoreBlock();
  const [block, setBlock] = useState<HubRestoreBlock>(read);
  useEffect(() => {
    if (block === null) return;
    const id = globalThis.setInterval(() => {
      const next = module
        ? getHubRestoreModuleBlock(module)
        : getHubRestoreBlock();
      setBlock(next);
      if (next === null) globalThis.clearInterval(id);
    }, POLL_MS);
    return () => globalThis.clearInterval(id);
  }, [block, module]);
  return block;
}

/** `true`, коли контексти, кеші й (для акаунта) перший pull готові. */
export function useHubRestoreReady(): boolean {
  return useHubRestoreBlock() === null;
}
