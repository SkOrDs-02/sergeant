import { useRef, useState, type ReactNode } from "react";
import { downloadJson } from "@sergeant/shared";
import {
  BACKUP_RESTORE_READ_FAILED_MESSAGE,
  BACKUP_RESTORE_STORAGE_UNAVAILABLE_MESSAGE,
  type BackupRestoreMode,
} from "@shared/lib/backup/restoreMode";
import { useAuthOptional } from "../auth/AuthContext";
import { readActiveSqliteVfs } from "../db/storageBackendState";
import { outboxCheckpoint } from "../syncEngine/outboxCheckpoint";
import { Button } from "@shared/components/ui/Button";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { dataArchiveMessages as archiveCopy } from "@shared/i18n/uk.dataArchive";
import { readArchiveBackup } from "./dataArchive";
import {
  applyHubBackupPayload,
  assertHubBackupPayload,
  buildHubBackupPayload,
} from "./hubBackup";
import { withNutritionFoods } from "../../modules/nutrition/domain/nutritionBackupFoods";
import { withNutritionRecipes } from "../../modules/nutrition/domain/nutritionBackupSections";
import { HubRestoreModePicker } from "./HubRestoreModePicker";
import { useHubRestoreBlock } from "./useHubRestoreReady";

/** Повідомлення, написане людиною для людини, містить кирилицю. */
const UA_TEXT_RE = /[А-Яа-яІіЇїЄєҐґ]/;

const copy = messages.dataExport.rows;

interface HubBackupPanelProps {
  /** Вступ і кнопка збереження: архів збирає `useDataArchive`. */
  children?: ReactNode;
  /** Коли копію зберігали востаннє, готовим текстом. */
  lastLabel?: string | undefined;
}

// Adversarial review (backup group) #2: назва модуля → людський опис. Ключі
// збігаються з полями HubBackupPayload (`hubBackup.ts`).
const OVERWRITE_LABELS: Record<string, string> = {
  finyk: "Фінік: витрати, борги, бюджети, підписки",
  fizruk:
    "Фізрук: тренування, заміри, щоденник, травми, шаблони, власні вправи й активності, план місяця",
  routine: "Рутина: звички",
  nutrition: "Їжа: харчування",
  // Дефект #3 (CodeRabbit post-merge review PR #756): `applyHubBackupPayload`
  // (`hubBackup.ts`) застосовує й секцію `hub` (останній відкритий модуль +
  // опційна історія чату), але цей список про неї мовчав — бекап лише з
  // `hub` (наприклад окремий експорт із `includeChat: true`) показував
  // порожнє попередження замість переліку того, що реально буде перетерто.
  hub: "Hub: останній відкритий розділ і історія чату із Сержантом",
};

// Adversarial review (backup group) #2 (HIGH): раніше цей список був
// статичним "найгіршим випадком" і показувався незалежно від того, що
// насправді містить обраний файл — файл із самим лише `finyk` показував
// попередження про всі чотири модулі. Тепер рахуємо секції, які
// `applyHubBackupPayload` (`hubBackup.ts:137-157`) РЕАЛЬНО застосує: ті самі
// truthy-перевірки, продубльовані тут навмисно (без експорту private-типу
// з hubBackup.ts), бо ціль — показати правду про КОНКРЕТНИЙ файл, а не
// гіпотетичний. Якщо hubBackup.ts зміните умови застосування секції — синхронізуйте
// і цю функцію.
function sectionsThatWillBeOverwritten(data: unknown): string[] {
  const record =
    data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const sections: string[] = [];
  const finyk = record["finyk"];
  if (
    finyk &&
    typeof finyk === "object" &&
    Object.keys(finyk as object).some((k) => k !== "version")
  ) {
    sections.push(OVERWRITE_LABELS["finyk"] as string);
  }
  if (record["routine"]) sections.push(OVERWRITE_LABELS["routine"] as string);
  if (record["fizruk"]) sections.push(OVERWRITE_LABELS["fizruk"] as string);
  if (record["nutrition"])
    sections.push(OVERWRITE_LABELS["nutrition"] as string);
  // Дефект #3: та сама перевірка, що й `applyHubBackupPayload` для `hub`
  // (`hubBackup.ts`) — `parsed.hub && typeof parsed.hub === "object"`.
  const hub = record["hub"];
  if (hub && typeof hub === "object") {
    sections.push(OVERWRITE_LABELS["hub"] as string);
  }
  return sections;
}

export function HubBackupPanel({ lastLabel, children }: HubBackupPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  // Розібраний, ще НЕ застосований JSON. `null` — діалог закритий і дані
  // на пристрої недоторкані; вибір файлу лише парсить його і чекає на
  // свідоме підтвердження, перш ніж applyHubBackupPayload щось перепише.
  // `sections` — рахується один раз при виборі файлу (§2 вище), а не при
  // кожному рендері діалогу.
  const [pendingImport, setPendingImport] = useState<{
    data: unknown;
    sections: string[];
  } | null>(null);
  // Дефолт — «додати відсутнє»: видалення («замінити») лише явним вибором, бо
  // воно їде на сервер і на всі пристрої акаунта (аудит 2026-10-01, data-06).
  const [mode, setMode] = useState<BackupRestoreMode>("merge");
  const [busy, setBusy] = useState(false);
  // Імпорт до реєстрації dual-write контекстів, прогріву кешів і першого pull
  // з акаунта або нічого не пише, або перебиває новіші дані сервера (data-07),
  // тому кнопка чекає готовності.
  const restoreBlock = useHubRestoreBlock();
  const ready = restoreBlock === null;
  const storageUnavailable = restoreBlock === "storage";
  const signedIn = Boolean(useAuthOptional()?.user);

  const showParseError = (err: unknown) => {
    // Текст помилки показуємо лише людський (українською): технічний `Error`
    // з англомовним повідомленням (`TypeError: Cannot read properties…`) іде
    // на загальний текст (аудит 2026-10-01, data-34).
    const message =
      err instanceof Error && UA_TEXT_RE.test(err.message)
        ? err.message
        : "Не вдалось імпортувати файл. Перевір, що він не пошкоджений, і спробуй ще раз.";
    // Стан тимчасового сховища вже показує панель.
    if (message === BACKUP_RESTORE_STORAGE_UNAVAILABLE_MESSAGE) return;
    // Adversarial review (backup group) #8: цей самий тост тепер обслуговує
    // і невалідний файл (r.onload), і збій applyHubBackupPayload ПІСЛЯ
    // підтвердження (наприклад переповнення сховища) — в другому випадку
    // "інший файл" не гарантовано допоможе, але кнопка все одно нешкідлива
    // (лише знову відкриває file picker), тож лишаємо той самий CTA.
    toast.error(message, undefined, {
      label: "Обрати інший",
      onClick: () => {
        if (readActiveSqliteVfs() !== "memory") fileRef.current?.click();
      },
    });
  };

  const runImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (storageUnavailable || readActiveSqliteVfs() === "memory") {
      e.target.value = "";
      return;
    }
    const f = e.target.files?.[0];
    if (!f) return;
    const accept = (raw: string) => {
      try {
        const data = JSON.parse(raw);
        // Adversarial review (backup group) #1 (HIGH): раніше форма файлу
        // перевірялась лише всередині applyHubBackupPayload, ПІСЛЯ того як
        // юзер тиснув "Перезаписати" на діалозі, що попереджає про
        // незворотну заміну чотирьох модулів. Обраний не-hub-backup JSON
        // (наприклад package.json) відкривав те саме страшне попередження,
        // і єдиний спосіб дізнатись про помилку — натиснути червону кнопку.
        // Валідуємо форму тут, до setPendingImport, щоб діалог підтвердження
        // взагалі не зʼявлявся для файлу, який гарантовано не hub-backup.
        // `assertHubBackupPayload` дає людський текст і для файлу новішої версії.
        assertHubBackupPayload(data);
        // L-5 (P1): раніше тут одразу викликався applyHubBackupPayload +
        // reload — вибір файлу перетирав дані без жодного попередження.
        // Тепер лише ставимо файл у чергу на підтвердження.
        setMode("merge");
        setPendingImport({
          data,
          sections: sectionsThatWillBeOverwritten(data),
        });
      } catch (err) {
        showParseError(err);
      }
    };
    if (/\.zip$/i.test(f.name)) {
      e.target.value = "";
      void readArchiveBackup(f)
        .then((raw) => {
          if (raw === null) throw new Error(archiveCopy.noBackupInZip);
          accept(raw);
        })
        .catch(showParseError);
      return;
    }
    const r = new FileReader();
    r.onload = () => {
      accept(r.result as string);
      e.target.value = "";
    };
    // Дефект #4 (CodeRabbit post-merge review PR #756): без onerror збій
    // readAsText (пошкоджений файл, обрив читання диска) не давав ні тосту,
    // ні скинутого значення інпута — браузер вважає `<input type="file">`
    // незмінним, якщо в ньому лежить той самий файл, тож повторний вибір
    // ТОГО САМОГО файлу після цього взагалі не спрацьовував (onChange не
    // фаериться). Та сама поведінка, що й catch-гілка в onload вище.
    // Фіксований текст, а не `r.error?.message` — `FileReaderError`/
    // `DOMException` НЕ є `instanceof Error` (ані в специфікації, ані в
    // jsdom), тож `showParseError` однаково впала б на дефолтне повідомлення;
    // явний текст стабільніший і зрозуміліший, ніж непередбачуваний
    // browser-specific рядок `DOMException.message`.
    r.onerror = () => {
      showParseError(new Error("Не вдалось прочитати файл"));
      e.target.value = "";
    };
    r.readAsText(f);
  };

  const confirmImport = async () => {
    if (
      !pendingImport ||
      busy ||
      storageUnavailable ||
      readActiveSqliteVfs() === "memory"
    ) {
      return;
    }
    const { data } = pendingImport;
    const importMode = mode;
    // Діалог закривається раніше за запис. Захист живе до завершення
    // імпорту, навіть якщо за цей час розмонтували панель налаштувань.
    let leaveAttempted = false;
    const warnOnLeave = (event: BeforeUnloadEvent) => {
      leaveAttempted = true;
      event.preventDefault();
      event.returnValue = true;
    };
    setPendingImport(null);
    setBusy(true);
    try {
      if (importMode === "replace") {
        // Заміна видаляє й на сервері, тож спершу знімок поточного стану. Якщо
        // знімок не зберігся, замінювати не можна: кидаємо до будь-якого запису.
        await downloadJson(
          `hub-backup-before-replace-${new Date().toISOString().slice(0, 10)}.json`,
          await withNutritionRecipes(
            await withNutritionFoods(
              buildHubBackupPayload({ includeChat: false }),
            ),
          ),
        );
      }
      // Чекпоінт беремо ДО запису: він покриває всі рядки outbox, поставлені
      // під час імпорту, зокрема хвіст fire-and-forget черги адаптерів.
      window.addEventListener("beforeunload", warnOnLeave);
      const outboxSettled = outboxCheckpoint();
      await applyHubBackupPayload(data, { mode: importMode });
      // reload вбиває чергу outbox, тож чекаємо, поки всі рядки лягли.
      if (!(await outboxSettled())) {
        throw new Error(
          "Дані записались на пристрої, але не всі стали в чергу синхронізації. Спробуй імпорт ще раз.",
        );
      }
    } catch (err) {
      showParseError(err);
      return;
    } finally {
      window.removeEventListener("beforeunload", warnOnLeave);
      setBusy(false);
    }
    if (readActiveSqliteVfs() === "memory") return;
    // Після скасованого виходу Firefox може проігнорувати повторний reload.
    // Перехід без фрагмента завантажує документ, зберігаючи вкладку й групу.
    if (leaveAttempted) {
      const target = new URL(window.location.href);
      target.hash = "";
      window.location.replace(target.href);
    } else {
      window.location.reload();
    }
  };

  const cancelImport = () => {
    // Скасування — дані на пристрої лишаються як були, без reload.
    setPendingImport(null);
  };

  return (
    <div className="pb-3">
      <div className="flex flex-col gap-2">
        {children}
        <Button
          variant="text"
          className="w-full"
          type="button"
          disabled={!ready || busy}
          onClick={() => fileRef.current?.click()}
        >
          {busy ? copy.copyRestoring : copy.copyRestore}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json,application/zip,.zip"
          className="hidden"
          onChange={runImport}
        />
      </div>
      {restoreBlock === "loading" && (
        <p className="text-style-body text-muted" role="status">
          Дані ще завантажуються, відновлення скоро стане доступним.
        </p>
      )}
      {(restoreBlock === "failed" || storageUnavailable) && (
        <p className="text-style-body text-danger-strong" role="alert">
          {storageUnavailable
            ? BACKUP_RESTORE_STORAGE_UNAVAILABLE_MESSAGE
            : BACKUP_RESTORE_READ_FAILED_MESSAGE}
        </p>
      )}
      {restoreBlock === "sync" && (
        <p className="text-style-body text-muted" role="status">
          Чекаю на синхронізацію з акаунтом, для неї потрібен інтернет.
        </p>
      )}
      {lastLabel && (
        <p className="mt-1 text-center text-style-caption text-muted">
          {copy.copyLast.replace("{date}", lastLabel)}
        </p>
      )}
      <ConfirmDialog
        open={pendingImport !== null && !storageUnavailable}
        title={
          mode === "replace" ? "Замінити дані з файлу?" : "Додати дані з файлу?"
        }
        description={
          <>
            {pendingImport && pendingImport.sections.length > 0 ? (
              <>
                У файлі є:
                <ul className="mt-2 space-y-1 text-left">
                  {pendingImport.sections.map((section) => (
                    <li key={section}>• {section}</li>
                  ))}
                </ul>
              </>
            ) : (
              "У файлі немає даних модулів, імпорт нічого не змінить."
            )}
            {/* Дефект #2 (CodeRabbit post-merge review PR #756): раніше
                ConfirmDialog обгортав description у <p>, а <ul> вище (блочний
                елемент) усередині <p> — невалідний HTML: реальний парсер
                авто-закрив би зовнішній <p> ще до <ul>, розриваючи
                aria-describedby, плюс React DOM-nesting warning. Виправлено
                в ConfirmDialog.tsx (обгортка тепер <div>). */}
            <HubRestoreModePicker value={mode} onChange={setMode} />
            <span className="mt-3 block">
              {mode === "replace"
                ? signedIn
                  ? "Усе, чого немає у файлі, видалиться на сервері та на всіх твоїх пристроях. Перед заміною збережу файл із поточними даними, скасувати її не можна."
                  : "Усе, чого немає у файлі, видалиться на цьому пристрої. Перед заміною збережу файл із поточними даними, скасувати її не можна."
                : "Нічого не видаляю."}
            </span>
          </>
        }
        confirmLabel={mode === "replace" ? "Замінити дані" : "Додати відсутнє"}
        cancelLabel="Скасувати"
        danger={mode === "replace"}
        onConfirm={() => void confirmImport()}
        onCancel={cancelImport}
      />
    </div>
  );
}
