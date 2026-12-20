/**
 * Last validated: 2026-12-04
 * Status: Active
 *
 * Слухач пропозиції «додати куплене з чека в комору». Фінік шле
 * `receiptPantryOffer` у hubBus після збереження чека; тут вирішується, чи
 * варто питати: модуль Їжа увімкнений, у чеку є їстівне, чек ще не
 * застосовано. Пропозиція це тост з однією дією і «Не зараз»; сам аркуш
 * лінивий і монтується лише після тапу. Нічого не пишеться без підтвердження.
 */
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { pluralUa } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { useToast } from "@shared/hooks/useToast";
import { onHubBus } from "@shared/lib/modules/hubBus";
import { readActiveModules } from "@shared/lib/modules/moduleFacts";
import { lazyDefault } from "../../../core/lib/lazyImport";
import {
  countEdibleReceiptItems,
  type FinykReceiptLike,
} from "../lib/receiptPantry";
import { isReceiptAppliedAnywhere } from "../lib/receiptPantryServerMark";

const ReceiptPantrySheet = lazyDefault(() => import("./ReceiptPantrySheet"));

const COPY = messages.nutrition.receiptPantry;
/** Пропозиція не мусить висіти вічно, але й не зникати за секунди. */
const OFFER_TOAST_MS = 12_000;

export default function ReceiptPantryOfferHost(): ReactElement | null {
  const toast = useToast();
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  });
  const [receipt, setReceipt] = useState<FinykReceiptLike | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(
    () =>
      onHubBus("receiptPantryOffer", ({ receipt: next, review }) => {
        if (!readActiveModules().includes("nutrition")) return;
        if (review) {
          setReceipt(next);
          setOpen(true);
          return;
        }
        if (isReceiptAppliedAnywhere(next)) return;
        const n = countEdibleReceiptItems(next.items);
        if (n === 0) return;
        const word = pluralUa(n, {
          one: "позиція",
          few: "позиції",
          many: "позицій",
        });
        toastRef.current.info(
          `${COPY.offerToast.replace("{n}", `${n} ${word}`)}`,
          OFFER_TOAST_MS,
          {
            label: COPY.offerCta,
            dismissLabel: COPY.offerDismiss,
            onClick: () => {
              setReceipt(next);
              setOpen(true);
            },
          },
        );
      }),
    [],
  );

  if (!receipt || !open) return null;
  return (
    <Suspense fallback={null}>
      <ReceiptPantrySheet
        key={receipt.id}
        open={open}
        onClose={() => setOpen(false)}
        receipt={receipt}
      />
    </Suspense>
  );
}
