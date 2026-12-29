/** Status: Active */
import { Suspense, useEffect, useState } from "react";
import { NavRow } from "@shared/components/ui/NavRow";
import { BACKUP_RESTORE_STORAGE_UNAVAILABLE_MESSAGE } from "@shared/lib/backup/restoreMode";
import { externalImportMessages as t } from "@shared/i18n/uk.externalImport";
import { useHubRestoreBlock } from "../hub/useHubRestoreReady";
import { lazyImport } from "../lib/lazyImport";
import { SettingsRows } from "./SettingsRows";
import {
  clearStrongImportRequest,
  isStrongImportRequested,
} from "./strongImportRequest";

const StrongImportEntry = lazyImport(
  () => import("./StrongImportEntry"),
  "StrongImportEntry",
);

/**
 * Разове перенесення з інших застосунків в одному місці (рішення власника
 * 2026-12-28). Виписки банків сюди не входять: їх додають щомісяця у Фініку.
 *
 * AI-CONTEXT: імпорт пише через dual-write Фізрука, а diff бере від теплого
 * кеша. До реєстрації контексту чи першого pull запис або мовчки зникає, або
 * не бачить тренувань акаунта, тож рядок чекає того самого, що й відновлення
 * з файлу (`hubBackupReadiness.ts`).
 */
export function ExternalImportRows() {
  // Прийшли з порожнього журналу Фізрука: рядок стоїть нижче екрана, тож
  // відкриваємо сам імпорт, а не змушуємо шукати його.
  const [open, setOpen] = useState(isStrongImportRequested);
  useEffect(clearStrongImportRequest, []);
  const block = useHubRestoreBlock("fizruk");
  return (
    <SettingsRows title={t.title}>
      <NavRow
        title={t.strongTitle}
        caption={
          block === null
            ? t.strongCaption
            : block === "sync"
              ? t.waitingSync
              : block === "storage"
                ? BACKUP_RESTORE_STORAGE_UNAVAILABLE_MESSAGE
                : t.waitingLoad
        }
        disabled={block !== null}
        onClick={() => setOpen(true)}
      />
      {open && block === null && (
        <Suspense fallback={null}>
          <StrongImportEntry onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </SettingsRows>
  );
}
