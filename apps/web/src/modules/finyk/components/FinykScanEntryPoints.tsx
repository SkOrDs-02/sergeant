/** @status Active
 * Спільні діалоги чека й імпорту. Залишаються змонтованими на всіх
 * вкладках для шортката й повернення після входу. Самі аркуші ліниві.
 */
import {
  safeReadStringSS,
  safeWriteSS,
  safeRemoveSS,
} from "@shared/lib/storage/storage";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { FinykActionsProvider } from "./FinykQuickActions";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { SectionErrorBoundary } from "@shared/components/ui/SectionErrorBoundary";
import { Spinner } from "@shared/components/ui/Spinner";
import { useToast } from "@shared/hooks/useToast";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { messages } from "@shared/i18n/uk";
import type { CustomCategoryInput } from "@sergeant/finyk-domain";
import type { ManualExpenseWriteThroughStorage } from "../hooks/manualExpenseWriteThrough";
import { BulkImportSheet, ReceiptScanSheet } from "./lazyReceiptSheets";
import { useAuthOptional } from "../../../core/auth/AuthContext";

/** Shared between both lazy sheets below — matches `Sheet`'s own backdrop
 * treatment (`bg-black/40`, `Sheet.tsx`) so the fallback
 * reads as "the sheet is opening", not a separate flash of UI. */
function SheetOpeningFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Відкриваю…"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
    >
      <Spinner size="lg" />
    </div>
  );
}

export interface FinykScanEntryPointsProps {
  scanRequested?: boolean;
  onScanHandled?: (() => void) | undefined;
  onAddExpense: () => void;
  storage: ManualExpenseWriteThroughStorage;
  onReceiptLinked: (txRef: string, receiptId: number) => void;
  customCategories?: readonly CustomCategoryInput[] | undefined;
  children: ReactNode;
  disabled?: boolean;
  /**
   * Opens account sign-in for the receipt-scan / bulk-import gate below.
   * Required (A1, аудит 2026-09-11 хвиля 2): опційність тут ховала
   * мовчазний no-op — `onOpenAuth?.()` нічого не робив, коли shell
   * забував передати обробник, і анонім тапав дію, яка виглядала
   * робочою, але нічого не відкривала.
   */
  onOpenAuth: () => void;
}

const pendingSource = "finyk:pendingSource";
type Source = "receipt" | "import";
export function FinykScanEntryPoints({
  scanRequested,
  onScanHandled,
  onAddExpense,
  storage,
  onReceiptLinked,
  customCategories,
  children,
  disabled = false,
  onOpenAuth,
}: FinykScanEntryPointsProps) {
  const toast = useToast();
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const auth = useAuthOptional();
  const [showReceiptScan, setShowReceiptScan] = useState(false);
  const [requested, setRequested] = useState<Source | null>(null);
  // `null` is possible only in isolated component tests; the production
  // tree always mounts AuthProvider, where a missing user means anonymous.
  const isAnonymous = auth !== null && !auth.user;
  useEffect(() => {
    if (disabled || auth?.isLoading || (!scanRequested && !auth?.user)) return;
    // Споживаємо намір після монтування. Якщо змінився акаунт або
    // StrictMode повторив ефект, попередній виклик не зачіпає сховище.
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const saved = auth?.user ? safeReadStringSS(pendingSource) : null;
      if (saved) safeRemoveSS(pendingSource);
      if (scanRequested) {
        if (isAnonymous) setRequested("receipt");
        else setShowReceiptScan(true);
        onScanHandled?.();
        return;
      }
      if (!saved) return;
      const [source, createdAt] = saved.split(":");
      const age = Date.now() - Number(createdAt);
      if (!(age >= 0 && age < 600000)) return;
      if (source === "receipt") setShowReceiptScan(true);
      if (source === "import") setBulkImportOpen(true);
    });
    return () => {
      active = false;
    };
  }, [
    scanRequested,
    auth?.isLoading,
    auth?.user,
    isAnonymous,
    onScanHandled,
    disabled,
  ]);
  const requireAccount = (source: Source, open: () => void) => {
    if (!isAnonymous) {
      open();
      return;
    }
    // Не викидаємо на /sign-in мовчки: спершу пояснення й вибір.
    setRequested(source);
  };
  const gate = messages.finyk.scanAccountGate;
  return (
    <>
      <FinykActionsProvider
        value={
          disabled
            ? null
            : {
                onRecord: onAddExpense,
                onReceipt: () =>
                  requireAccount("receipt", () => setShowReceiptScan(true)),
                onImport: () =>
                  requireAccount("import", () => setBulkImportOpen(true)),
              }
        }
      >
        {children}
      </FinykActionsProvider>
      <ConfirmDialog
        open={requested !== null}
        returnFocusFallback={() =>
          document.querySelector<HTMLElement>(
            requested === "import"
              ? "[data-finyk-import]"
              : "[data-finyk-receipt]",
          ) ??
          document.querySelector<HTMLElement>(
            `nav[aria-label="${messages.nav.finykSections}"] [aria-current="page"]`,
          )
        }
        title={requested === "import" ? gate.importTitle : gate.title}
        description={gate.description}
        confirmLabel={gate.confirm}
        cancelLabel={gate.cancel}
        // Вхід в акаунт не руйнівна дія: без цього «Увійти» було червоним.
        danger={false}
        onConfirm={() => {
          if (requested)
            safeWriteSS(pendingSource, requested + ":" + Date.now());
          setRequested(null);
          onOpenAuth();
        }}
        onCancel={() => setRequested(null)}
      />

      {showReceiptScan && (
        <SectionErrorBoundary title="Не вдалось відкрити сканер чеків">
          <Suspense fallback={<SheetOpeningFallback />}>
            <ReceiptScanSheet
              open={showReceiptScan}
              onClose={() => setShowReceiptScan(false)}
              storage={storage}
              onReceiptLinked={onReceiptLinked}
              onSaved={(alreadyExists, receipt) => {
                if (alreadyExists) {
                  toast.info("Цей чек уже збережено.");
                } else {
                  toast.success("Чек збережено.");
                }
                // Їжа сама вирішує, чи пропонувати «додати в комору».
                if (receipt) emitHubBus("receiptPantryOffer", { receipt });
              }}
              customCategories={customCategories}
            />
          </Suspense>
        </SectionErrorBoundary>
      )}

      {bulkImportOpen && (
        <SectionErrorBoundary title="Не вдалось відкрити масовий імпорт">
          <Suspense fallback={<SheetOpeningFallback />}>
            <BulkImportSheet
              open={bulkImportOpen}
              onClose={() => setBulkImportOpen(false)}
              storage={storage}
              customCategories={customCategories}
            />
          </Suspense>
        </SectionErrorBoundary>
      )}
    </>
  );
}
