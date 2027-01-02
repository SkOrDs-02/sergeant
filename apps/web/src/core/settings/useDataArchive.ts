/**
 * Status: Active
 *
 * Збереження «Мої дані»: увесь архів, лише Фінік або операції за місяць.
 */
import { useEffect, useRef, useState } from "react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { deviceDayKey } from "@sergeant/shared";
import { useFinykHistoryTable } from "@finyk/hooks/useFinykHistoryTable";
import { useToast } from "@shared/hooks/useToast";
import { failedCopy } from "@shared/i18n/failedCopy";
import { dataArchiveMessages as t } from "@shared/i18n/uk.dataArchive";
import { saveFile } from "@shared/lib/ui/export";
import { withNutritionFoods } from "../../modules/nutrition/domain/nutritionBackupFoods";
import { withNutritionRecipes } from "../../modules/nutrition/domain/nutritionBackupSections";
import { buildDataArchive, type ArchivePayload } from "../hub/dataArchive";
import { buildHubBackupPayload } from "../hub/hubBackup";

export type ArchiveScope = "all" | "finyk";

export function useDataArchive(onSaved: () => void, restoring = false) {
  const toast = useToast();
  const table = useFinykHistoryTable();
  const { transactions, toCsv } = table;
  // «Повторити» збирає копію заново, тож і операції бере свіжі, а не з дотику,
  // що впав: інакше таблиця й файл відновлення розійдуться.
  const tableRef = useRef(table);
  const restoringRef = useRef(restoring);
  const runningRef = useRef(false);
  useEffect(() => {
    tableRef.current = table;
    restoringRef.current = restoring;
  });
  const [busy, setBusy] = useState(false);

  const deliver = async (file: File, isArchive: boolean): Promise<void> => {
    const result = await saveFile(file);
    if (result === "cancelled") return;
    if (result === "blocked") {
      // iOS дозволяє «Поділитись» лише з дотику, а він уже минув. Тост чекає
      // відповіді: файл тримає лише його кнопка.
      toast.info(t.readyToast, null, {
        label: t.readyAction,
        onClick: () => void deliver(file, isArchive),
      });
      return;
    }
    toast.success(t.savedToast);
    if (isArchive) onSaved();
  };

  const run = async (
    build: () => Promise<File>,
    isArchive: boolean,
  ): Promise<void> => {
    // «Повторити» зі старого тосту читає стан відновлення на цей момент.
    if (restoringRef.current || runningRef.current) return;
    runningRef.current = true;
    setBusy(true);
    try {
      await deliver(await build(), isArchive);
    } catch {
      toast.error(failedCopy(t.failWhat), undefined, {
        label: t.retry,
        onClick: () => void run(build, isArchive),
      });
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  };

  const saveArchive = (scope: ArchiveScope) =>
    run(async () => {
      const base = buildHubBackupPayload({ includeChat: false });
      const payload: ArchivePayload =
        scope === "all"
          ? await withNutritionRecipes(await withNutritionFoods(base))
          : {
              kind: base.kind,
              schemaVersion: base.schemaVersion,
              exportedAt: base.exportedAt,
              finyk: base.finyk,
            };
      const latest = tableRef.current;
      const zip = buildDataArchive({
        payload,
        operationsCsv: latest.toCsv(latest.transactions),
        transactions: latest.transactions,
      });
      const day = deviceDayKey(new Date());
      return new File(
        [zip],
        scope === "all" ? `sergeant-${day}.zip` : `sergeant-finyk-${day}.zip`,
        { type: "application/zip" },
      );
    }, scope === "all");

  const saveOperations = (txs: readonly Transaction[], month: string) =>
    run(async () => {
      return new File(["\uFEFF" + (toCsv(txs) ?? "")], `finyk-${month}.csv`, {
        type: "text/csv",
      });
    }, false);

  return { busy, transactions, saveArchive, saveOperations };
}

export type DataArchive = ReturnType<typeof useDataArchive>;
