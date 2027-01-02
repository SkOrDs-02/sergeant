/**
 * Last validated: 2026-08-17
 * Status: Active
 *
 * "Чеки пачкою" (спека § Фаза 2а): N × v1-флоу, БЕЗ нової чекової механіки
 * і БЕЗ `import_batches`/`commitImport` (та поверхня — лише
 * bank_screenshot/bank_statement; batch-чеки лишаються на v1 `receipts.*`
 * — кожен чек уже ідемпотентний сам по собі через `(user_id, fiscal_num)`
 * або `clientScanId`, окремий журнал йому не потрібен).
 *
 * Обробка ПОСЛІДОВНА (не паралельна ≤2, як реком. спека) — спрощення
 * заради обсягу PR-у; безпечний підмножина рекомендації (1 ≤ 2), і кожен
 * файл усе одно чекає мережевого round-trip, тож послідовність не змінює
 * порядок величини часу для типового батчу (≤10 файлів, спека § Відкриті
 * питання Фази 2 п.1).
 *
 * Компактний рядок (`BulkReceiptsProgress`) — швидкий шлях: магазин/сума/
 * категорія/галочка. Повне редагування чека пачки (позиції включно) —
 * через `updateItemDraft`: «Редагувати» на рядку відкриває той самий
 * `ReceiptReviewForm`, що й одиночний флоу (бета-фідбек №3, 2026-08-18).
 *
 * Точка входу з бета-фідбеку №2 (2026-08-18) — `ReceiptScanSheet`
 * (пікер `multiple`, 2+ фото → стадія `batch`), НЕ `BulkImportSheet`.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { apiClient } from "@shared/api";
import type { ReceiptDraft, ReceiptLookupRequest } from "@sergeant/api-client";
import { formatReceiptError } from "../lib/receiptErrors";
import {
  readReceiptImageFile,
  type ReceiptImagePayload,
} from "../lib/receiptImage";
import { parseDpsReceiptQrUrl } from "../lib/receiptQr";
import { decodeQrFromImageFile } from "./useReceiptQrScanner";
import { DPS_QR_SCAN_ENABLED } from "../components/receiptScan/dpsQrGate";
import { DEFAULT_CATEGORY } from "../components/manualExpenseCategories";
import {
  draftLooksUnrecognized,
  receiptTotalMissing,
} from "../components/receiptDraftEdit";
import { useReceiptSave, type ReceiptSaveStorageSlice } from "./useReceiptSave";

/** Спека § Відкриті питання Фази 2, п.1 — рекомендація founder-а. */
export const BATCH_RECEIPTS_MAX_FILES = 10;

export type BatchReceiptStatus =
  | "pending"
  | "fetching"
  | "drafted"
  | "fetch-error"
  | "saving"
  | "saved"
  | "already-exists"
  | "save-error";

export interface BatchReceiptItem {
  id: string;
  fileName: string;
  status: BatchReceiptStatus;
  draft: ReceiptDraft | null;
  category: string;
  included: boolean;
  error: string | null;
}

/** Чек, який пачка не збереже сама: «схоже, не чек» або чек із фото без
 * суми (рішення власника 2026-11-19: сума 0 не стає витратою на 0 ₴).
 * Такий рядок приходить невибраним і повертається у вибрані, щойно людина
 * заповнила поля в повному review. */
function draftNeedsAttention(draft: ReceiptDraft): boolean {
  return draftLooksUnrecognized(draft) || receiptTotalMissing(draft);
}

export interface UseBulkReceiptsImportOptions {
  storage: ReceiptSaveStorageSlice;
  onReceiptLinked: (txRef: string, receiptId: number) => void;
}

async function fetchDraftForFile(
  file: File,
  signal: AbortSignal,
  lookup: (req: ReceiptLookupRequest) => Promise<{ draft: ReceiptDraft }>,
  analyze: (payload: ReceiptImagePayload) => Promise<{ draft: ReceiptDraft }>,
): Promise<ReceiptDraft> {
  // QR-lookup лише коли ДПС-гілка жива (`dpsQrGate.ts`) — інакше це
  // гарантована відмова + зайва латентність на КОЖНЕ фото пачки (той
  // самий гейт, що в одиночному `ReceiptScanSheet.handleFileSelected`).
  if (DPS_QR_SCAN_ENABLED) {
    const qrText = await decodeQrFromImageFile(file).catch(() => null);
    signal.throwIfAborted();
    const lookupReq = qrText ? parseDpsReceiptQrUrl(qrText) : null;
    if (lookupReq) {
      try {
        const { draft } = await lookup(lookupReq);
        return draft;
      } catch {
        signal.throwIfAborted();
        // ДПС не відповіла навіть з QR у фото — пробуємо vision на тому
        // самому фото (той самий "не питай юзера вдруге" принцип, що
        // одиночний флоу `ReceiptScanSheet`).
      }
    }
  }
  const imageResult = await readReceiptImageFile(file);
  signal.throwIfAborted();
  if (!imageResult.ok) throw new Error(imageResult.error);
  const { draft } = await analyze(imageResult.payload);
  return draft;
}

export function useBulkReceiptsImport({
  storage,
  onReceiptLinked,
}: UseBulkReceiptsImportOptions) {
  const [items, setItems] = useState<BatchReceiptItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const recognition = useRef<AbortController | null>(null);

  useEffect(() => () => recognition.current?.abort(), []);

  const lookupMutation = useMutation({
    mutationFn: ({
      body,
      signal,
    }: {
      body: ReceiptLookupRequest;
      signal: AbortSignal;
    }) => apiClient.finyk.lookupReceipt(body, { signal }),
  });
  const analyzeMutation = useMutation({
    mutationFn: ({
      body,
      signal,
    }: {
      body: ReceiptImagePayload;
      signal: AbortSignal;
    }) => apiClient.finyk.analyzeReceipt(body, { signal }),
  });
  const { saveReceipt } = useReceiptSave({ storage, onReceiptLinked });

  const patchItem = useCallback(
    (id: string, patch: Partial<BatchReceiptItem>) => {
      setItems((prev) =>
        prev.map((x) => (x.id === id ? { ...x, ...patch } : x)),
      );
    },
    [],
  );

  const startFiles = useCallback(
    async (files: File[]) => {
      recognition.current?.abort();
      const controller = new AbortController();
      recognition.current = controller;
      const { signal } = controller;
      const capped = files.slice(0, BATCH_RECEIPTS_MAX_FILES);
      const initial: BatchReceiptItem[] = capped.map((file, i) => ({
        id: `${i}-${file.name}-${file.size}`,
        fileName: file.name,
        status: "pending",
        draft: null,
        category: DEFAULT_CATEGORY,
        included: true,
        error: null,
      }));
      setItems(initial);
      setIsProcessing(true);
      for (let i = 0; i < capped.length; i++) {
        const file = capped[i];
        const item = initial[i];
        if (!file || !item) continue;
        patchItem(item.id, { status: "fetching" });
        try {
          const draft = await fetchDraftForFile(
            file,
            signal,
            (body) => lookupMutation.mutateAsync({ body, signal }),
            (body) => analyzeMutation.mutateAsync({ body, signal }),
          );
          if (signal.aborted) return;
          // Порожній драфт («схоже, не чек» — бета-фідбек №3) не має чого
          // зберігати: авто-виключаємо з галочки, бейдж пояснює чому;
          // людина може відкрити повний review, заповнити поля — і чек
          // повернеться у вибрані сам (`updateItemDraft` нижче).
          patchItem(item.id, {
            status: "drafted",
            draft,
            included: !draftNeedsAttention(draft),
          });
        } catch (err) {
          if (signal.aborted) return;
          patchItem(item.id, {
            status: "fetch-error",
            included: false,
            error: formatReceiptError(err, "Не вдалось розпізнати чек."),
          });
        }
      }
      recognition.current = null;
      setIsProcessing(false);
    },
    [lookupMutation, analyzeMutation, patchItem],
  );

  const setItemCategory = useCallback(
    (id: string, category: string) => patchItem(id, { category }),
    [patchItem],
  );
  // Повний review-екран одного чека пачки (бета-фідбек №3): форма редагує
  // draft прямо в `items` — сигнатура сумісна з
  // `Dispatch<SetStateAction<ReceiptDraft>>`, тож `ReceiptReviewForm`
  // працює без адаптерів. Якщо чек був авто-виключений як «схоже, не чек»
  // і після редагування перестав бути порожнім — включаємо назад:
  // заповнені поля = людина підтвердила, що це таки чек.
  const updateItemDraft = useCallback(
    (id: string, action: SetStateAction<ReceiptDraft>) => {
      setItems((prev) =>
        prev.map((x) => {
          if (x.id !== id || !x.draft) return x;
          const nextDraft =
            typeof action === "function" ? action(x.draft) : action;
          const autoReinclude =
            draftNeedsAttention(x.draft) && !draftNeedsAttention(nextDraft);
          return {
            ...x,
            draft: nextDraft,
            included:
              !receiptTotalMissing(nextDraft) && (x.included || autoReinclude),
          };
        }),
      );
    },
    [],
  );
  const toggleItemIncluded = useCallback(
    (id: string) =>
      setItems((prev) =>
        prev.map((x) =>
          // Чек із фото без суми галочкою не вмикається: спершу сума.
          x.id === id && !(x.draft && receiptTotalMissing(x.draft))
            ? { ...x, included: !x.included }
            : x,
        ),
      ),
    [],
  );

  // `items` is a dependency on purpose: `saveAll` is recreated every time
  // `items` changes (e.g. after `startFiles` finishes drafting), so the
  // closure the CALLER invokes always sees the latest snapshot. Reading
  // it back out of `setState` via a Promise (an earlier version of this
  // hook did that) deadlocks under `act()` — React only flushes the
  // scheduled update after the surrounding `act()` callback settles, and
  // that callback was itself awaiting this same promise.
  const saveAll = useCallback(async () => {
    setIsSaving(true);
    for (const item of items) {
      if (item.status !== "drafted" || !item.included || !item.draft) continue;
      if (receiptTotalMissing(item.draft)) continue;
      patchItem(item.id, { status: "saving" });
      try {
        const result = await saveReceipt(
          item.draft,
          item.category || DEFAULT_CATEGORY,
        );
        patchItem(item.id, {
          status: result.alreadyExists ? "already-exists" : "saved",
        });
      } catch (err) {
        patchItem(item.id, {
          status: "save-error",
          error: formatReceiptError(err, "Не вдалось зберегти чек."),
        });
      }
    }
    setIsSaving(false);
  }, [items, patchItem, saveReceipt]);

  const reset = useCallback(() => {
    recognition.current?.abort();
    recognition.current = null;
    setItems([]);
    setIsProcessing(false);
    setIsSaving(false);
  }, []);

  return {
    items,
    isProcessing,
    isSaving,
    startFiles,
    setItemCategory,
    toggleItemIncluded,
    updateItemDraft,
    saveAll,
    reset,
  };
}
