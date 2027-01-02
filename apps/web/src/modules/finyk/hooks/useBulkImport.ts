/**
 * Last validated: 2026-08-28
 * Status: Active
 *
 * Мутації "Масового ведення" (спека § Фаза 2 — скрін банкінгу / CSV-виписка
 * / commit+undo). Batch-чеки (кілька фото чеків) НЕ тут — той шлях це N ×
 * v1 `lookupReceipt`/`analyzeReceipt`/`saveReceipt`, див.
 * `useBulkReceiptsImport.ts`.
 *
 * **Локальна видимість комітнутих рядків.** `commitImport` створює
 * `finyk_manual_expenses` рядки ПРЯМИМ SQL INSERT (той самий патерн, що
 * чекова manual-expense fallback, див. `useReceiptSave.ts`), тому
 * побачити їх на пристрої можна двома шляхами, і тут задіяні обидва:
 *
 *   1. **Серверний `sync_op_log`-оп** (фікс 2026-08-28,
 *      `apps/server/src/modules/finyk/import/syncOps.ts`) — рядок їде
 *      штатним pull-ом на ВСІ пристрої, з фактичним серверним blob-ом.
 *      Це стосується і рядків зі статусом `duplicate`, тобто повторний
 *      імпорт того самого файлу ВИТЯГУЄ рядки, які застрягли на сервері
 *      до фіксу. Pull ходить раз на ~60 с, тож після коміту просимо один
 *      позачерговий цикл (`nudgeSyncPull`).
 *   2. **Локальний write-through** створених рядків — щоб «Операції»
 *      оновились миттєво, не чекаючи мережевого циклу №1.
 *
 * **Per-row статуси замість «все або нічого» (той самий фікс).** Раніше
 * write-through вимагав `skipped.monoMatched === 0 && skipped.duplicate
 * === 0`: сервер повертав лише лічильники, а `createdRowIds` (з окремого
 * `GET .../batches/:id`) не мав «дірок» під пропущені рядки, тож зіставити
 * id з поданими рядками можна було ЛИШЕ коли пропущених немає. Наслідок:
 * один-єдиний дубль чи mono-матч у батчі робив невидимими локально ВСІ
 * створені рядки цього імпорту. Тепер `ImportCommitResponse.rows` несе
 * результат КОЖНОГО рядка 1:1 з запитом (`created` / `duplicate` /
 * `tombstoned` / `mono_matched`), і зіставлення чесне за конструкцією.
 * Порожній `rows` = сервер ще старий (web і server деплояться окремо) —
 * тоді працює легасі-шлях із `getImportBatch`.
 *
 * **Undo дзеркалить write-through назад.** `useImportCommit` повертає
 * `locallyWrittenIds` разом з рештою `ImportCommitResponse` — саме ті id,
 * які щойно пішли в `storage.addManualExpense`. `useImportBatchUndo`
 * приймає їх поруч з `batchId`: спершу видаляє батч на сервері, тоді (лише
 * при успіху) прибирає ті самі id з `storage` через `removeManualExpense`.
 * Без цього кроку "Скасувати імпорт" лишав би на пристрої фантомні рядки.
 * У `locallyWrittenIds` ідуть ЛИШЕ `created`-рядки: `duplicate`-рядки
 * сервер при undo не тонить (їх немає в `batch.createdRowIds`), тож
 * прибирати їх локально означало б знову сховати те, що на сервері живе.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { finykKeys } from "@shared/lib/api/queryKeys";
import { apiClient } from "@shared/api";
import type {
  ImportCommitRequest,
  ImportCommitResponse,
  ImportScreenshotAnalyzeRequest,
  ImportStatementPreviewRequest,
} from "@sergeant/api-client";
import {
  hasLocalManualExpense,
  type ManualExpenseWriteThroughStorage,
} from "./manualExpenseWriteThrough";

const FALLBACK_DESCRIPTION = "Без опису";

/** `ImportCommitResponse` + which ids `useImportCommit` actually wrote
 * through locally — empty when write-through was skipped (any row was
 * skipped server-side) or nothing was created. `useImportBatchUndo` needs
 * this list to reverse the local write on undo (§ докстрінг вище). */
export interface ImportCommitResult extends ImportCommitResponse {
  locallyWrittenIds: readonly string[];
}

export function useImportScreenshotAnalyze() {
  return useMutation({
    mutationFn: (payload: ImportScreenshotAnalyzeRequest) =>
      apiClient.finyk.analyzeImportScreenshot(payload),
  });
}

export function useImportStatementPreview() {
  return useMutation({
    mutationFn: (payload: ImportStatementPreviewRequest) =>
      apiClient.finyk.previewImportStatement(payload),
  });
}

/** Спільний контракт write-through: `opts.source` (джерело запису для
 * аналітики) уже є в `ManualExpenseWriteThroughStorage`. */
export type ImportWriteThroughStorage = ManualExpenseWriteThroughStorage;

export interface UseImportCommitOptions {
  storage: ImportWriteThroughStorage;
}

/** Пише один рядок локально, якщо його там ще немає. Повертає `true`,
 * коли запис реально відбувся (для `locallyWrittenIds` / undo). */
function writeThroughRow(
  storage: ImportWriteThroughStorage,
  id: string,
  row: ImportCommitRequest["rows"][number],
): boolean {
  if (hasLocalManualExpense(storage, id)) return false;
  // `source: "import"`: рядок імпорту виписки не є ручним вводом — без цього
  // 300 рядків давали 300 подій «ручна витрата» і подію активації.
  storage.addManualExpense(
    {
      id,
      date: row.date,
      description: row.description.trim() || FALLBACK_DESCRIPTION,
      amount: row.amountKopiykas / 100,
      category: row.category,
      kind: row.direction,
    },
    undefined,
    { source: "import" },
  );
  return true;
}

/**
 * Повертає ID створених рядків у порядку запиту. Сервер із поштучними
 * статусами дає це зіставлення напряму. Для старого сервера список батчу
 * придатний лише коли створено кожен рядок і довжина списку збігається.
 */
async function readCreatedRowIds(
  response: ImportCommitResponse,
  rowCount: number,
): Promise<ReadonlyArray<string | undefined> | null> {
  const rowResults = response.rows ?? [];
  if (rowResults.length === rowCount) {
    // Дублікати синхронізуються з фактичним серверним blob-ом, зокрема
    // з його категорією. Локальний драфт дубліката не записуємо.
    return rowResults.map((result) =>
      result.status === "created" ? result.id : undefined,
    );
  }

  if (
    response.created === 0 ||
    response.created !== rowCount ||
    response.skipped.monoMatched > 0 ||
    response.skipped.duplicate > 0
  ) {
    return null;
  }

  const { batch } = await apiClient.finyk
    .getImportBatch(response.batchId)
    .catch(() => ({ batch: null }));
  return batch?.createdRowIds.length === rowCount ? batch.createdRowIds : null;
}

/**
 * Позачерговий pull. Серверні опи (створені рядки + ті, що вже лежали на
 * сервері) приїжджають штатним циклом раз на ~60 с — чекати хвилину
 * після «Імпортувати» неприйнятно, тож просимо один цикл одразу.
 *
 * Best-effort і навмисно тихий: рядки вже безпечно на сервері, а
 * наступний штатний pull докотить їх у будь-якому разі. Динамічний
 * імпорт — щоб sync-двигун не заїхав у eager-граф finyk.
 */
async function nudgeSyncPull(): Promise<void> {
  try {
    const { bootSyncEngineReader } =
      await import("../../../core/syncEngine/singleton");
    const reader = await bootSyncEngineReader();
    await reader?.pullOnce();
  } catch {
    /* наступний штатний pull докотить рядки сам */
  }
}

export function useImportCommit({ storage }: UseImportCommitOptions) {
  const queryClient = useQueryClient();
  return useMutation<ImportCommitResult, unknown, ImportCommitRequest>({
    // Історія імпортів щойно змінилась — плашка «залий документи» має
    // зникнути одразу, а не через годину staleTime. Інакше людина щойно
    // залила виписку і далі бачить прохання залити виписку.
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: finykKeys.importRecent(),
      });
    },
    mutationFn: async (params) => {
      const response = await apiClient.finyk.commitImport(params);
      const ids = await readCreatedRowIds(response, params.rows.length);
      const locallyWrittenIds: string[] = [];
      let needsPull = ids === null && response.created > 0;
      for (const [index, row] of params.rows.entries()) {
        const id = ids?.[index];
        if (!id) continue;
        try {
          if (writeThroughRow(storage, id, row)) locallyWrittenIds.push(id);
        } catch {
          // Сервер уже підтвердив батч. Продовжуємо локально з іншими рядками.
          needsPull = true;
        }
      }
      if (
        needsPull ||
        (response.rows ?? []).some((row) => row.status === "duplicate")
      ) {
        void nudgeSyncPull();
      }

      return { ...response, locallyWrittenIds };
    },
  });
}

export interface UseImportBatchUndoOptions {
  storage: ImportWriteThroughStorage;
}

export interface ImportBatchUndoParams {
  batchId: number;
  /** `ImportCommitResult.locallyWrittenIds` from the matching commit —
   * reversed locally only after the server-side delete succeeds. */
  localIds: readonly string[];
}

export function useImportBatchUndo({ storage }: UseImportBatchUndoOptions) {
  return useMutation({
    mutationFn: async ({ batchId, localIds }: ImportBatchUndoParams) => {
      const response = await apiClient.finyk.deleteImportBatch(batchId);
      let needsPull =
        Math.max(
          response.tombstoned,
          response.batch?.createdRowIds?.length ?? 0,
        ) > localIds.length;
      for (const id of localIds) {
        try {
          storage.removeManualExpense(id);
        } catch {
          // Сервер уже записав tombstone. Pull відновить локальний стан.
          needsPull = true;
        }
      }
      if (needsPull) void nudgeSyncPull();
      return response;
    },
  });
}
