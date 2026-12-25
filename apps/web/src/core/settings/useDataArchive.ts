/**
 * Status: Active
 *
 * Збереження «Мої дані»: увесь архів, лише Фінік або операції за місяць.
 */
import { useState } from "react";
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

export function useDataArchive(onSaved: () => void) {
  const toast = useToast();
  const { transactions, toCsv } = useFinykHistoryTable();
  const [busy, setBusy] = useState(false);

  const deliver = async (file: File, isArchive: boolean): Promise<void> => {
    const result = await saveFile(file);
    if (result === "cancelled") return;
    if (result === "blocked") {
      // iOS дозволяє «Поділитись» лише з дотику, а він уже минув.
      toast.info(t.readyToast, undefined, {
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
    setBusy(true);
    try {
      await deliver(await build(), isArchive);
    } catch {
      toast.error(failedCopy(t.failWhat), undefined, {
        label: t.retry,
        onClick: () => void run(build, isArchive),
      });
    } finally {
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
      const zip = buildDataArchive({
        payload,
        operationsCsv: toCsv(transactions),
        transactions,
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
