/**
 * Last validated: 2026-08-25
 * Status: Active
 *
 * "Додати документи" (спека § Фаза 2 — Масове ведення). Два шляхи з
 * однієї точки входу — банківські документи:
 *   (а) скрін банкінгу  → `analyzeImportScreenshot` → bulk-review
 *   (б) виписка файлом  → `previewImportStatement` → (мапер?) → bulk-review
 *
 * Виписка їде на сервер СИРИМ файлом (`readStatementFile` → base64), а не
 * як `file.text()`: пікер приймає CSV, XLS і XLSX, бо Privat24 віддає
 * саме таблицю, а український CSV часто у windows-1251 — і те, і те
 * текстове читання в браузері нищило ще до відправки.
 *
 * Обидва сходяться на спільному `BulkReviewTable` + `commitImport`.
 * «Кілька фото чеків» (Фаза 2а) переїхали у `ReceiptScanSheet` — фото
 * чеків це про чеки, не про документи (бета-фідбек №2, 2026-08-18); там
 * пікер `multiple`, 2+ фото → стадія `batch`.
 *
 * Стадія `processing` (бета-фідбек №5, 2026-08-18) вмикається СИНХРОННО
 * з вибором файлу — до стиснення фото, не після. До неї аркуш лишався на
 * кнопках усі 5–20 секунд vision-виклику, і тестерка читала це як
 * завислий екран. Кожна реальна фаза міняє `label` (`ScanStatus` § шар
 * 2), тож рух видно ще до відповіді сервера.
 */
import { pluralUa } from "@sergeant/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { useResetPinchZoomAfterCameraCapture } from "@shared/hooks/useResetPinchZoomOnResume";
import type {
  ImportScreenshotDraft,
  ImportCommitProfile,
  ImportSkippedRow,
  ImportSource,
} from "@sergeant/api-client";
import type { CustomCategoryInput } from "@sergeant/finyk-domain";
import { DEFAULT_CATEGORY, isCategorySlug } from "../manualExpenseCategories";
import {
  DEFAULT_INCOME_CATEGORY,
  expenseCustomCategories,
  incomeCustomCategories,
  isIncomeCategorySlug,
} from "../manualIncomeCategories";
import { formatReceiptError } from "../../lib/receiptErrors";
import { useFinykVisionPaywall } from "../receiptScan/useFinykVisionPaywall";
import {
  FinykPhotoPrivacyNotice,
  readFinykPhotoPrivacyAck,
} from "../receiptScan/FinykPhotoPrivacyNotice";
import { readReceiptImageFile } from "../../lib/receiptImage";
import {
  IMPORT_STATEMENT_FILE_ACCEPT,
  readStatementFile,
  type StatementFilePayload,
} from "../../lib/importStatementFile";
import {
  useImportScreenshotAnalyze,
  useImportStatementPreview,
} from "../../hooks/useBulkImport";
import { useChunkedImportCommit } from "../../hooks/useChunkedImportCommit";
import type { ManualExpenseWriteThroughStorage } from "../../hooks/manualExpenseWriteThrough";
import {
  screenshotRowsToBulkReviewRows,
  selectedRowCount,
  setRowDirection,
  statementRowsToBulkReviewRows,
  toggleRowSelected,
  setAllSelected,
  applyBulkCategory,
  updateRowField,
  type BulkReviewRow,
} from "./bulkImportRows";
import { ScanStatus, type ScanStatusState } from "../ScanStatus";
import {
  chunkedCommitHint,
  chunkProgressLabel,
  partialCommitMessage,
} from "./commitChunks";
import { ColumnMapper } from "./ColumnMapper";
import { BulkReviewTable } from "./BulkReviewTable";

type Stage =
  "choose" | "processing" | "csv-mapper" | "bulk-review" | "commit-summary";

const SCREENSHOT_SLOW_HINT = "Ще працюю. Багато рядків читаються довше.";
const CSV_SLOW_HINT = "Ще працюю. Велика виписка читається довше.";

const SKIP_REASON_LABEL: Record<string, string> = {
  not_uah: "не гривня",
  unparsed_date: "нерозпізнана дата",
  unparsed_amount: "нерозпізнана або неоднозначна сума",
  empty: "порожній рядок",
};

/**
 * Чому на скріні не знайшлось жодного рядка. Одне спільне «не вдалось
 * розпізнати транзакції» ховало три різні ситуації з трьома різними діями
 * користувача — і бета-фідбек 2026-08-25 («ші написав, що не може знайти
 * транзакції на скріншоті») був саме про це: текст не давав ЖОДНОЇ
 * підказки, що робити далі. Сервер тепер каже, що саме він відкинув
 * (`draft.dropped`) і чи обірвалась відповідь моделі (`draft.truncated`).
 */
const NON_UAH_FORMS = { one: "операцію", few: "операції", many: "операцій" };
const FAILED_FORMS = { one: "операція", few: "операції", many: "операцій" };

function explainEmptyScreenshot(draft: ImportScreenshotDraft): string {
  if (draft.truncated) {
    return "На скріні забагато операцій. Зроби кілька скрінів по частинах.";
  }
  const { failed, nonUah, unreadable } = draft.dropped;
  if (nonUah > 0 && failed === 0 && unreadable === 0) {
    return `Знайшов ${nonUah} ${pluralUa(nonUah, NON_UAH_FORMS)}, але не в гривні. Імпорт поки працює лише з операціями в гривні.`;
  }
  if (failed > 0 && nonUah === 0 && unreadable === 0) {
    return `Усі ${failed} ${pluralUa(failed, FAILED_FORMS)} на скріні позначені як невдалі: гроші за ними не рухались.`;
  }
  if (failed + nonUah + unreadable > 0) {
    return "Операції не вдалось прочитати повністю. Спробуй скрін крупніше й без обрізаних країв.";
  }
  if (draft.docType === "other") {
    return "Це не схоже на екран банку. Відкрий список операцій і зроби скрін звідти.";
  }
  return "Операцій на скріні не знайшов. Перевір, що на ньому видно список із сумами.";
}

function defaultCategoryFor(direction: "expense" | "income"): string {
  return direction === "income" ? DEFAULT_INCOME_CATEGORY : DEFAULT_CATEGORY;
}

/**
 * Чи намалює пікер такий чип. Перевіряє КЛІЄНТ, а не сервер: власні
 * категорії користувача живуть лише тут, а вбудовані набори витрат і
 * надходжень різні — витратний слаг у рядку доходу дав би порожній чип.
 */
function makeIsKnownCategory(
  expenseCustomIds: ReadonlySet<string>,
  incomeCustomIds: ReadonlySet<string>,
) {
  return (slug: string, direction: "expense" | "income"): boolean =>
    direction === "income"
      ? isIncomeCategorySlug(slug) || incomeCustomIds.has(slug)
      : isCategorySlug(slug) || expenseCustomIds.has(slug);
}

function summarizeSkipped(skipped: ImportSkippedRow[]): string | null {
  if (skipped.length === 0) return null;
  const counts = new Map<string, number>();
  for (const s of skipped)
    counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const parts = Array.from(counts.entries()).map(
    ([reason, n]) => `${n}: ${SKIP_REASON_LABEL[reason] ?? reason}`,
  );
  return `Пропущено з файлу: ${parts.join(", ")}.`;
}

export interface BulkImportSheetProps {
  open: boolean;
  onClose: () => void;
  storage: ManualExpenseWriteThroughStorage;
  customCategories?: readonly CustomCategoryInput[] | undefined;
}

export function BulkImportSheet({
  open,
  onClose,
  storage,
  customCategories,
}: BulkImportSheetProps) {
  const [stage, setStage] = useState<Stage>("choose");
  const [flowError, setFlowError] = useState<string | null>(null);
  const [importSource, setImportSource] = useState<ImportSource | null>(null);
  // Звідки рядки (mono / privat24 / custom / screenshot): від цього залежить
  // серверний тір-1 mono-дедуп на commit (data-30).
  const [commitProfile, setCommitProfile] =
    useState<ImportCommitProfile | null>(null);
  const [reviewRows, setReviewRows] = useState<BulkReviewRow[]>([]);
  const [skippedNote, setSkippedNote] = useState<string | null>(null);
  const [pendingStatementFile, setPendingStatementFile] =
    useState<StatementFilePayload | null>(null);
  const [mapperHeaders, setMapperHeaders] = useState<string[]>([]);
  const [mapperSampleRows, setMapperSampleRows] = useState<string[][]>([]);
  const [processing, setProcessing] = useState<ScanStatusState | null>(null);
  const [pendingScreenshot, setPendingScreenshot] = useState<File | null>(null);

  // Підказку категорії від сервера приймаємо лише коли пікер справді має
  // такий чип — інакше тихо падаємо на дефолт (`bulkImportRows.ts`).
  const rowOptions = useMemo(
    () => ({
      defaultCategoryFor,
      isKnownCategory: makeIsKnownCategory(
        new Set(
          expenseCustomCategories(customCategories ?? []).map((c) => c.id),
        ),
        new Set(
          incomeCustomCategories(customCategories ?? []).map((c) => c.id),
        ),
      ),
    }),
    [customCategories],
  );

  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const documentAttempt = useRef(0);
  const armPinchZoomReset = useResetPinchZoomAfterCameraCapture();

  const screenshotAnalyze = useImportScreenshotAnalyze();
  const visionPaywall = useFinykVisionPaywall();
  const statementPreview = useImportStatementPreview();
  const commit = useChunkedImportCommit({ storage });
  const commitResult = commit.totals;
  const resetCommit = commit.reset;

  useEffect(() => {
    if (open) {
      return () => {
        documentAttempt.current += 1;
      };
    }
    // Deferred to a microtask — see `ReceiptScanSheet.tsx`'s identical
    // comment: a synchronous `setState` directly in the effect body trips
    // `react-hooks/set-state-in-effect`.
    void Promise.resolve().then(() => {
      setStage("choose");
      setFlowError(null);
      setImportSource(null);
      setCommitProfile(null);
      setReviewRows([]);
      setSkippedNote(null);
      setPendingStatementFile(null);
      setMapperHeaders([]);
      setMapperSampleRows([]);
      resetCommit();
      setProcessing(null);
      setPendingScreenshot(null);
    });
    return undefined;
  }, [open, resetCommit]);

  /** Повертає з `processing` на вибір файлу з поясненням, що пішло не так.
   * Будь-який вихід із розпізнавання проходить через неї — інакше аркуш
   * лишався б зі спінером, який уже нічого не чекає. */
  const failBackToChoose = (message: string) => {
    setFlowError(message);
    setProcessing(null);
    setStage("choose");
  };

  const analyzeScreenshot = async (file: File) => {
    setFlowError(null);
    if (!visionPaywall.requireAccess()) return;
    const attempt = ++documentAttempt.current;
    // Спінер до `await`: стиснення великого фото саме по собі помітна
    // пауза, і саме вона першою читалась як зависання.
    setProcessing({ label: "Готую фото…", hint: SCREENSHOT_SLOW_HINT });
    setStage("processing");
    const imageResult = await readReceiptImageFile(file);
    if (attempt !== documentAttempt.current) return;
    if (!imageResult.ok) {
      failBackToChoose(imageResult.error);
      return;
    }
    setProcessing({
      label: "Розпізнаю операції…",
      hint: SCREENSHOT_SLOW_HINT,
    });
    try {
      const { draft } = await screenshotAnalyze.mutateAsync(
        imageResult.payload,
      );
      if (attempt !== documentAttempt.current) return;
      if (draft.docType === "receipt") {
        failBackToChoose(
          "Це схоже на чек. Відкрий «Сканувати чек», там можна кілька фото одразу.",
        );
        return;
      }
      if (draft.docType === "other" || draft.rows.length === 0) {
        failBackToChoose(explainEmptyScreenshot(draft));
        return;
      }
      setImportSource("bank_screenshot");
      setCommitProfile("screenshot");
      setReviewRows(screenshotRowsToBulkReviewRows(draft.rows, rowOptions));
      setSkippedNote(null);
      setProcessing(null);
      setStage("bulk-review");
    } catch (err) {
      if (attempt !== documentAttempt.current) return;
      visionPaywall.onError(err);
      failBackToChoose(formatReceiptError(err, "Не вдалось розпізнати скрін."));
    }
  };

  const handleScreenshotSelected = (file: File) => {
    if (!readFinykPhotoPrivacyAck("bank")) {
      setFlowError(null);
      setPendingScreenshot(file);
      return;
    }
    void analyzeScreenshot(file);
  };

  // Тап «Зрозуміло, аналізувати»: аналіз іде для вже вибраного скріна.
  const handlePrivacyAck = () => {
    const pending = pendingScreenshot;
    setPendingScreenshot(null);
    if (pending) void analyzeScreenshot(pending);
  };

  const applyStatementPreview = (
    response: Awaited<ReturnType<typeof statementPreview.mutateAsync>>,
    file: StatementFilePayload,
  ) => {
    setProcessing(null);
    if (response.needsMapping) {
      setPendingStatementFile(file);
      setMapperHeaders(response.headers ?? []);
      setMapperSampleRows(response.sampleRows ?? []);
      setStage("csv-mapper");
      return;
    }
    setImportSource("bank_statement");
    setCommitProfile(response.profile);
    setReviewRows(statementRowsToBulkReviewRows(response.rows, rowOptions));
    setSkippedNote(summarizeSkipped(response.skipped));
    setStage("bulk-review");
  };

  const handleStatementSelected = async (file: File) => {
    const attempt = ++documentAttempt.current;
    setFlowError(null);
    setProcessing({ label: "Читаю виписку…", hint: CSV_SLOW_HINT });
    setStage("processing");
    const fileResult = await readStatementFile(file);
    if (attempt !== documentAttempt.current) return;
    if (!fileResult.ok) {
      failBackToChoose(fileResult.error);
      return;
    }
    try {
      const response = await statementPreview.mutateAsync(fileResult.payload);
      if (attempt !== documentAttempt.current) return;
      applyStatementPreview(response, fileResult.payload);
    } catch (err) {
      if (attempt !== documentAttempt.current) return;
      failBackToChoose(
        formatReceiptError(err, "Не вдалось прочитати виписку."),
      );
    }
  };

  const handleMapperSubmit = async (
    mapping: Parameters<typeof statementPreview.mutateAsync>[0]["mapping"],
  ) => {
    if (!pendingStatementFile) return;
    const attempt = ++documentAttempt.current;
    setFlowError(null);
    // Тут стадію НЕ міняємо: мапер лишається змонтованим навмисно (його
    // власні колонки живуть у `useState`, і підміна на спінер губила б
    // вибір людини при невдалому re-preview — CodeRabbit round 5, #818).
    // Очікування показує кнопка самого `ColumnMapper` (`isSubmitting`).
    try {
      const response = await statementPreview.mutateAsync({
        ...pendingStatementFile,
        mapping,
      });
      if (attempt !== documentAttempt.current) return;
      applyStatementPreview(response, pendingStatementFile);
    } catch (err) {
      if (attempt !== documentAttempt.current) return;
      setFlowError(formatReceiptError(err, "Не вдалось прочитати виписку."));
    }
  };

  const handleCommit = async () => {
    if (!importSource) return;
    setFlowError(null);
    const outcome = await commit.run({
      source: importSource,
      profile: commitProfile,
      rows: reviewRows,
    });
    if (!outcome) return;
    const done = outcome.committedRowIds;
    if (done.size > 0)
      setReviewRows((r) => r.filter((row) => !done.has(row.id)));
    if (outcome.failure) {
      const reason = formatReceiptError(
        outcome.failure.error,
        "Не вдалось імпортувати.",
      );
      setFlowError(
        done.size > 0
          ? partialCommitMessage(
              outcome.failure.committedRows,
              outcome.failure.totalRows,
              reason,
            )
          : reason,
      );
      return;
    }
    setStage("commit-summary");
  };

  const handleUndo = async () => {
    try {
      if (await commit.undoAll()) onClose();
    } catch (err) {
      setFlowError(formatReceiptError(err, "Не вдалось скасувати імпорт."));
    }
  };

  const selectedCount = selectedRowCount(reviewRows);
  const commitHint =
    commit.progress && commit.progress.total > 1
      ? chunkProgressLabel(commit.progress.current, commit.progress.total)
      : chunkedCommitHint(selectedCount);

  const stageTitle: Record<Stage, string> = {
    choose: "Додати документи",
    // Заголовок навмисно той самий, що на виборі файлу: миготіння шапки
    // на секунду-дві саме по собі читається як збій. Про роботу говорить
    // `ScanStatus` у тілі аркуша.
    processing: "Додати документи",
    "csv-mapper": "Налаштуй колонки",
    "bulk-review": "Перевір рядки",
    "commit-summary": "Готово",
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={stageTitle[stage]}
      panelClassName="finyk-sheet"
      bodyClassName="space-y-4"
      footer={
        stage === "bulk-review" ? (
          <div className="space-y-2">
            {/* Live-регіон змонтований завжди: прогрес частин має
                озвучуватись, а кнопка в цей час зайнята. */}
            <p
              id="bulk-import-cap-hint"
              aria-live="polite"
              className={
                commitHint ? "text-style-caption text-muted" : "sr-only"
              }
            >
              {commitHint ?? ""}
            </p>
            <Button
              variant="solid"
              tone="ink"
              className="w-full"
              loading={commit.isPending}
              disabled={selectedCount === 0}
              aria-describedby={commitHint ? "bulk-import-cap-hint" : undefined}
              onClick={() => void handleCommit()}
            >
              Імпортувати
            </Button>
          </div>
        ) : stage === "commit-summary" &&
          commitResult &&
          commitResult.created > 0 ? (
          <Button
            variant="soft"
            tone="danger"
            className="w-full"
            loading={commit.isUndoing}
            onClick={() => void handleUndo()}
          >
            Скасувати імпорт
          </Button>
        ) : undefined
      }
    >
      <input
        ref={screenshotInputRef}
        type="file"
        accept="image/*"
        onClick={armPinchZoomReset}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) handleScreenshotSelected(file);
        }}
        className="sr-only"
        aria-label="Завантажити скрін банкінгу"
      />
      <input
        ref={csvInputRef}
        disabled={!!pendingScreenshot}
        type="file"
        accept={IMPORT_STATEMENT_FILE_ACCEPT}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleStatementSelected(file);
        }}
        className="sr-only"
        aria-label="Завантажити виписку файлом"
      />

      {flowError && (
        <p className="text-style-caption text-danger-strong dark:text-danger">
          {flowError}
        </p>
      )}

      {stage === "choose" && pendingScreenshot && (
        <FinykPhotoPrivacyNotice
          kind="bank"
          files={[pendingScreenshot]}
          onReplace={() => screenshotInputRef.current?.click()}
          onCancel={() => setPendingScreenshot(null)}
          onAck={handlePrivacyAck}
        />
      )}
      {stage === "choose" && !pendingScreenshot && (
        <div className="space-y-3">
          <Button
            variant="solid"
            className="w-full"

            onClick={() => screenshotInputRef.current?.click()}
            tone="ink"
          >
            Скрін банкінгу
          </Button>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => csvInputRef.current?.click()}
          >
            Виписка файлом
          </Button>
          {/* Не «CSV, XLS або XLSX»: сервер читає CSV, XLSX і HTML-таблицю,
              яку Приват24 віддає під іменем .xls, але СТАРИЙ бінарний .xls
              (Excel 97) свідомо відхиляє з підказкою перезберегти. Обіцяти
              тут «XLS» — обіцяти те, чого немає. */}
          <p className="text-style-body text-subtle">
            Виписка – CSV або XLSX, один файл за раз; файл .xls з банку теж
            спробую. Фото чеків – через «Сканувати чек», там можна кілька
            одразу.
          </p>
        </div>
      )}

      {stage === "processing" && processing && (
        <ScanStatus label={processing.label} slowHint={processing.hint} />
      )}

      {stage === "csv-mapper" && (
        // Stays mounted through a re-preview submit (CodeRabbit round 5,
        // PR #818): swapping it for a Spinner while `statementPreview` is
        // pending unmounted this component's own `useState` column picks,
        // so a FAILED re-preview remounted the mapper with default columns
        // instead of what the user actually chose — and `isSubmitting` was
        // dead code (never true at the only moment this branch rendered).
        // `ColumnMapper`'s own submit button now shows the pending state.
        <ColumnMapper
          headers={mapperHeaders}
          sampleRows={mapperSampleRows}
          onSubmit={(mapping) => void handleMapperSubmit(mapping)}
          isSubmitting={statementPreview.isPending}
        />
      )}

      {stage === "bulk-review" && (
        <div className="space-y-3">
          {skippedNote && (
            <p className="text-style-caption text-muted">{skippedNote}</p>
          )}
          <BulkReviewTable
            rows={reviewRows}
            onToggleRow={(id) => setReviewRows((r) => toggleRowSelected(r, id))}
            onToggleAll={(selected) =>
              setReviewRows((r) => setAllSelected(r, selected))
            }
            onBulkCategory={(category) =>
              setReviewRows((r) => applyBulkCategory(r, category))
            }
            onEditRow={(id, patch) =>
              setReviewRows((r) => updateRowField(r, id, patch))
            }
            onSetDirection={(id, direction) =>
              setReviewRows((r) =>
                setRowDirection(r, id, direction, defaultCategoryFor),
              )
            }
            customCategories={customCategories}
            disabled={commit.isPending}
          />
        </div>
      )}

      {stage === "commit-summary" && commitResult && (
        // Success-тон карткою (бета-фідбек №4: «Створено на зеленому
        // фоні, як Витрата») — той самий фінік-акцент, що й активний чип
        // «Витрата» у ManualExpenseSheet, а не сірий panelHi.
        <div className="space-y-1.5 rounded-panel border border-line bg-panel p-3 text-style-body text-text">
          <p className="font-semibold text-text">
            Створено: {commitResult.created}
          </p>
          {commitResult.skipped.monoMatched > 0 && (
            <p className="text-style-caption text-muted">
              {commitResult.skipped.monoMatched} пропущено, вже є в mono.
            </p>
          )}
          {commitResult.skipped.duplicate > 0 && (
            <p className="text-style-caption text-muted">
              {commitResult.skipped.duplicate} пропущено, вже імпортовано
              раніше.
            </p>
          )}
        </div>
      )}
      {visionPaywall.modal}
    </Sheet>
  );
}
