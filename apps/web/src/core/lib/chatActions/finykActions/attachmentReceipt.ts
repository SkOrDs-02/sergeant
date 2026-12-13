/**
 * Status: Active
 *
 * Запис чека, розпізнаного з фото в чаті (спека
 * `docs/work/specs/hubchat-attachments.md`, PR-4). Той самий шлях, що скан
 * чека у Фініку (`useReceiptSave`): `POST /api/finyk/receipts` створює чек і
 * ручну витрату на сервері, а клієнт одразу пише ту саму витрату локально,
 * бо серверний рядок іде в обхід `sync_op_log` і сам не доїде (докстрінг
 * `useReceiptSave.ts`). Дубль ловить сервер: той самий фіскальний номер чи
 * ключ спроби дає `alreadyExists`, тоді нічого не пишеться вдруге.
 */
import type { ReceiptDraft, ReceiptSaveResponse } from "@sergeant/api-client";
import { apiClient } from "@shared/api";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { writeReceiptLink } from "../../../../modules/finyk/lib/receiptLinks";
import { emitFinykExpenseRoutineAutoMark } from "../../../../modules/finyk/lib/routineAutoMark";
import { finykChatWrite } from "./dualWriteBridge";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";

export class AttachmentReceiptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentReceiptError";
  }
}

export interface AttachmentReceiptResult {
  alreadyExists: boolean;
  receiptId: number;
}

export async function recordAttachmentReceipt(
  draft: ReceiptDraft,
  category: string,
  clientScanId: string | undefined,
): Promise<AttachmentReceiptResult> {
  // Без прогрітого кешу локальну копію витрати не записати, а сервер її
  // через sync не віддасть: краще не писати зовсім, ніж загубити рядок.
  if (!warmFinykCache())
    throw new AttachmentReceiptError(FINYK_COLD_CACHE_MESSAGE);
  const res: ReceiptSaveResponse = await apiClient.finyk.saveReceipt({
    ...draft,
    category,
    ...(draft.fiscalNum === null && clientScanId ? { clientScanId } : {}),
  });
  const { receipt } = res;
  const link = receipt.link;
  if (link) {
    writeReceiptLink(link.txRef, receipt.id);
    const cache = warmFinykCache();
    const known = cache?.manualExpenses.some(
      (e) => String(e.id) === link.txRef,
    );
    if (link.txKind === "manual" && cache && !known) {
      const date = getKyivDayKey(new Date(receipt.purchasedAt));
      const entry = {
        id: link.txRef,
        date,
        description: receipt.store,
        amount: receipt.totalKopiykas / 100,
        category,
        kind: "expense",
      };
      const write = finykChatWrite("finyk_manual_expenses_v1", [
        entry,
        ...cache.manualExpenses,
      ]);
      // Чек людина надіслала сама: це записана витрата для Рутини.
      void write.then(
        (ok) => {
          if (ok) emitFinykExpenseRoutineAutoMark(date);
        },
        () => undefined,
      );
    }
  }
  // Їжа сама вирішує, чи пропонувати «додати в комору».
  // Як скан у Фініку: пропозиція йде й для повтору, Їжа сама бачить,
  // що чек уже застосовано до комори.
  emitHubBus("receiptPantryOffer", { receipt });
  return { alreadyExists: res.alreadyExists, receiptId: receipt.id };
}
