/**
 * Status: Active
 *
 * «Схоже, це та сама покупка»: чек відсканували раніше, ніж прийшла операція
 * банку (спека docs/work/specs/finyk-receipt-bank-duplicate.md).
 *
 * Пари шукає й обʼєднує сервер. Тут: черга без відкладених, позначка на рядках,
 * відповідь і скасування. Перед відповіддю чекаємо, поки поїдуть власні правки:
 * нотатка, яка лишилась у черзі, після обʼєднання лягла б на видалену витрату.
 */
import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReceiptBankMatch } from "@sergeant/api-client";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { apiClient, isApiError } from "@shared/api";
import type { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { finykKeys } from "@shared/lib/api/queryKeys";
import { requestCloudPull } from "@shared/lib/modules/cloudPullRequest";
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { useAuthOptional } from "../../../../core/auth/AuthContext";
import type { UseFinykReceiptLinksResult } from "../../hooks/useFinykReceiptLinks";
import type { TxAccount } from "./Transactions";
import { accountLabel } from "./transferSuggestionParts";
import { flushPendingSyncOpsBeforeLogout } from "../../../../core/syncEngine/flushBeforeLogout";

/** «Пізніше» діє до кінця доби на цьому пристрої, як у переказів. */
export const RECEIPT_BANK_SNOOZED_KEY = "finyk_receipt_bank_snoozed_v1";

const copy = messages.finyk.receiptBank;

class UnsyncedError extends Error {}

/** Відмова сервера, яку повтор не виправить. */
function refusal(err: unknown): string | null {
  if (!isApiError(err)) return null;
  const code = (err.body as { code?: unknown } | null | undefined)?.code;
  if (code === "RECEIPT_BANK_MATCH_STALE") return copy.stale;
  if (code === "RECEIPT_BANK_MATCH_BLOCKED") return copy.blocked;
  if (code === "RECEIPT_BANK_MATCH_NOTE_TOO_LONG") return copy.noteTooLong;
  return null;
}

interface LoadedOperations {
  realTx: readonly Transaction[];
  historyTx?: readonly Transaction[] | undefined;
  accounts?: readonly TxAccount[] | undefined;
}

type Answer =
  | { kind: "same"; match: ReceiptBankMatch; monoTxId: string }
  | { kind: "different"; match: ReceiptBankMatch }
  | { kind: "undo"; receiptId: number; monoTxId: string };

export function useReceiptBankMatches(
  toast: ReturnType<typeof useToast>,
  receiptLinks: Pick<UseFinykReceiptLinksResult, "recordReceiptLink">,
  mono?: LoadedOperations,
) {
  const signedIn = Boolean(useAuthOptional()?.user);
  const queryClient = useQueryClient();
  const [snoozed, setSnoozed] = useState<Record<string, string>>(
    () =>
      safeReadLS<Record<string, string>>(RECEIPT_BANK_SNOOZED_KEY, {}) ?? {},
  );
  const { data } = useQuery({
    queryKey: finykKeys.receiptBankMatches,
    queryFn: ({ signal }) => apiClient.finyk.getReceiptBankMatches({ signal }),
    enabled: signedIn,
  });

  const answer = useMutation({
    mutationFn: async (a: Answer) => {
      const left = await flushPendingSyncOpsBeforeLogout();
      if (left.unknown || left.pending > 0) throw new UnsyncedError();
      if (a.kind === "undo") {
        return apiClient.finyk.undoReceiptBankMatch(a.receiptId, a.monoTxId);
      }
      const { receiptId, expenseId, expenseUpdatedAt, candidates } = a.match;
      const send = (monoTxId: string) =>
        apiClient.finyk.decideReceiptBankMatch(receiptId, {
          monoTxId,
          decision: a.kind,
          expenseId,
          expenseUpdatedAt,
        });
      if (a.kind === "same") return send(a.monoTxId);
      // «Жодна»: кожну пару запамʼятовуємо окремо, чек лишається на витраті.
      let link: Awaited<ReturnType<typeof send>>["link"] = null;
      for (const c of candidates) ({ link } = await send(c.monoTxId));
      return { link };
    },
    onSuccess: ({ link }, a) => {
      const receiptId = a.kind === "undo" ? a.receiptId : a.match.receiptId;
      if (link) receiptLinks.recordReceiptLink(link.txRef, receiptId);
      if (a.kind === "same") {
        showUndoToast(toast, {
          msg: copy.merged,
          onUndo: () =>
            answer.mutate({ kind: "undo", receiptId, monoTxId: a.monoTxId }),
        });
      } else if (a.kind === "undo") {
        toast.success(copy.splitDone);
      }
    },
    onError: (err, a) => {
      const refused = refusal(err);
      if (refused) {
        toast.info(refused);
        return;
      }
      const offline =
        err instanceof UnsyncedError ||
        (isApiError(err) && err.kind === "network");
      toast.error(offline ? copy.offline : copy.failed, undefined, {
        label: messages.actions.retry,
        onClick: () => answer.mutate(a),
      });
    },
    onSettled: async () => {
      // Видалення витрати й перенесені правки приїжджають журналом синхронізації.
      await requestCloudPull().catch(() => undefined);
      await queryClient.invalidateQueries({
        queryKey: finykKeys.receiptBankMatches,
      });
    },
  });

  const today = getKyivDayKey();
  const matches = useMemo(() => data?.matches ?? [], [data]);
  const doubled = useMemo(
    () =>
      new Set(
        matches.flatMap((m) => [
          `manual_${m.expenseId}`,
          ...m.candidates.map((c) => c.monoTxId),
        ]),
      ),
    [matches],
  );

  const { mutate, isPending } = answer;
  const snooze = useCallback((match: ReceiptBankMatch) => {
    setSnoozed((current) => {
      const day = getKyivDayKey();
      const next = Object.fromEntries(
        Object.entries(current).filter(([, until]) => until === day),
      );
      next[match.expenseId] = day;
      safeWriteLS(RECEIPT_BANK_SNOOZED_KEY, next);
      return next;
    });
  }, []);

  return {
    visible: matches.filter((m) => snoozed[m.expenseId] !== today),
    maybeDoubled: (txId: string) => doubled.has(txId),
    busy: isPending,
    /**
     * Назва рахунку операції; `null`, якщо її чи рахунку тут немає. Запасний
     * підпис `accountLabel` бере хвіст внутрішнього id, а він схожий на номер
     * картки, тож тут він не годиться.
     */
    accountOf: (txId: string): string | null => {
      const tx = [...(mono?.realTx ?? []), ...(mono?.historyTx ?? [])].find(
        (t) => t.id === txId,
      );
      const id = tx?.accountId ?? tx?._accountId;
      const account = mono?.accounts?.find((a) => a.id === id);
      return id && account?.type
        ? accountLabel(id, mono?.accounts).replace(" • ", "\u00a0•\u00a0")
        : null;
    },
    same: (match: ReceiptBankMatch, monoTxId: string) =>
      mutate({ kind: "same", match, monoTxId }),
    different: (match: ReceiptBankMatch) =>
      mutate({ kind: "different", match }),
    snooze,
    /** Дія «Це дві різні покупки» для обʼєднаної операції, інакше `undefined`. */
    splitFor: (txId: string) => {
      const merged = data?.merged.find((m) => m.monoTxId === txId);
      return merged ? () => mutate({ kind: "undo", ...merged }) : undefined;
    },
  };
}
