import {
  safeReadLSDurable,
  safeWriteLSDurable,
} from "@shared/lib/storage/storage";
import {
  formatDateTimeShort,
  KYIV_TIME_ZONE,
} from "@shared/lib/time/formatDate";
import { useState } from "react";
import { buildExportCsv, type ExportCsvSection } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { meApi, type MeExportResponse } from "@shared/api";
import { downloadString } from "@shared/lib/ui/export";
import { messages } from "@shared/i18n/uk";
import { useAuthOptional } from "../auth/AuthContext";
import { HubBackupPanel } from "../hub/HubBackupPanel";
import { NavRow } from "@shared/components/ui/NavRow";
import { dataArchiveMessages as t } from "@shared/i18n/uk.dataArchive";
import { ArchiveContentsSheet, ArchivePartSheet } from "./DataArchiveSheets";
import { SettingsRows } from "./SettingsRows";
import { useDataArchive } from "./useDataArchive";

const m = messages.dataExport;

function exportFilename(ext: "json" | "csv"): string {
  const day = new Date().toISOString().slice(0, 10);
  return `sergeant-account-export-${day}.${ext}`;
}

/**
 * Розкладає серверний експорт у секції CSV.
 *
 * AI-CONTEXT: акаунтні секції привʼязані до форми `MeExportResponse` і саме
 * тому будуються явно, а не обходом обʼєкта рекурсією. Рекурсія дала б
 * «магічні» назви секцій із ключів схеми (`webSubscriptions`), а файл, який
 * founder попросив «щоб подивитись», має бути читабельним українською.
 * Ціна — новий масив в експорті треба додати сюди руками; тест на це є.
 *
 * Модульні секції — виняток із цього правила: їх майже піввсотні, і назва
 * там уже сама себе пояснює (`finyk_assets`, `routine_habits`). Власний
 * український рядок на кожну таблицю означав би пів сотні i18n-ключів, які
 * розходяться з базою при першій же міграції. Тому тут імʼя таблиці як є.
 */
function toCsvSections(payload: MeExportResponse): ExportCsvSection[] {
  const d = payload.data;
  const moduleSections: ExportCsvSection[] = [
    d.finyk,
    d.fizruk,
    d.nutrition,
    d.routine,
  ].flatMap((section) =>
    Object.entries(section).map(([table, rows]) => ({ name: table, rows })),
  );
  return [
    { name: m.sections.moduleData, rows: d.moduleData },
    ...moduleSections,
    { name: m.sections.monoAccounts, rows: d.mono.accounts },
    { name: m.sections.monoTransactions, rows: d.mono.transactions },
    {
      name: m.sections.monoConnection,
      rows: d.mono.connection ? [d.mono.connection] : [],
    },
    { name: m.sections.subscriptions, rows: d.billing.subscriptions },
    { name: m.sections.pushDevices, rows: d.push.devices },
    { name: m.sections.excluded, rows: d.excluded },
  ];
}

/**
 * «Мої дані» у розділі «Дані та приватність»: один архів, що в ньому буде,
 * і «Зберегти частину» (там же експорт акаунта). Окремий розділ «Резервна копія» знято рішенням власника
 * 2026-12-24: своє «що ви про мене знаєте» і «дай мені файл» людина шукає
 * в одному місці.
 */
export function DataCopyRows() {
  const auth = useAuthOptional();
  /**
   * Три стани, а не два: `null` означає «ще не знаємо».
   *
   * `useAuthOptional` повертає `null` там, де провайдера немає взагалі
   * (демо-рендер, частина тестів) — там ми теж НЕ знаємо і нічого не
   * стверджуємо. Те саме поки `isLoading`. Гейт нижче реагує лише на
   * явне `false`, тобто на підтверджене «це гість».
   */
  const signedIn: boolean | null =
    auth == null || auth.isLoading ? null : auth.user != null;
  const key = "hub_last_json_export_v1";
  const [last, setLast] = useState(() => {
    const saved = safeReadLSDurable<number>(key);
    return typeof saved === "number" && saved > 0 && saved <= Date.now()
      ? saved
      : null;
  });
  const lastLabel =
    last !== null
      ? formatDateTimeShort(new Date(last), {
          timeZone: KYIV_TIME_ZONE,
          withYear: true,
        })
      : undefined;
  const [restoring, setRestoring] = useState(false);
  const archive = useDataArchive(() => {
    const now = Date.now();
    safeWriteLSDurable(key, now);
    setLast(now);
  }, restoring);
  const archiveActions = { ...archive, busy: archive.busy || restoring };
  const [sheet, setSheet] = useState<"contents" | "part" | null>(null);
  const [serverExportBusy, setServerExportBusy] = useState(false);
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const handleServerExport = async (format: "json" | "csv") => {
    setServerExportBusy(true);
    setServerError(null);
    setServerMessage(null);
    try {
      const payload = await meApi.exportData();
      if (format === "json") {
        downloadString(
          JSON.stringify(payload, null, 2),
          exportFilename("json"),
          "application/json",
        );
      } else {
        downloadString(
          buildExportCsv(toCsvSections(payload)),
          exportFilename("csv"),
          "text/csv",
        );
      }
      setServerMessage(format === "json" ? m.doneJson : m.doneCsv);
    } catch {
      setServerError(m.failed);
    } finally {
      setServerExportBusy(false);
    }
  };

  return (
    <SettingsRows title={t.title}>
      <HubBackupPanel
        lastLabel={lastLabel}
        exportBusy={archive.busy}
        onRestoreBusyChange={setRestoring}
      >
        <p className="mb-1 text-style-body text-muted">{t.intro}</p>
        <Button
          type="button"
          variant="solid"
          className="w-full"
          disabled={archiveActions.busy}
          onClick={() => void archive.saveArchive("all")}
        >
          {archive.busy ? t.saving : t.saveAll}
        </Button>
      </HubBackupPanel>
      <NavRow
        title={t.contentsTitle}
        caption={t.contentsCaption}
        className="border-b border-line"
        onClick={() => setSheet("contents")}
      />
      <NavRow
        title={t.partTitle}
        caption={t.partCaption}
        onClick={() => setSheet("part")}
      />
      <ArchiveContentsSheet
        open={sheet === "contents"}
        onClose={() => setSheet(null)}
        archive={archiveActions}
        signedOut={signedIn === false}
      />
      <ArchivePartSheet
        open={sheet === "part"}
        onClose={() => setSheet(null)}
        archive={archiveActions}
      >
        <h3 className="text-style-body font-semibold text-text">
          {m.rows.accountTitle}
        </h3>
        <p className="mb-3 text-style-caption text-muted">
          {m.rows.accountNote}
        </p>
        {/* PR-S14: дві кнопки б'ють у `meApi.exportAccount`, який для гостя
              завжди 401. Доти гість натискав їх і отримував помилку — тобто
              інтерфейс пропонував дію, якої не існує для його стану, і
              пояснював це вже постфактум. Тепер стан видно ДО натискання.

              AI-DANGER: гейт стоїть на `signedIn === false`, а не на
              `!signedIn`. Різниця не косметична: доки сесія гідрується,
              `signedIn` це `null`, і кнопки лишаються як були. Заміна на
              `!signedIn` зробила б так, що кожен залогінений користувач на
              частку секунди бачить «увійди» — рівно той дефект, який
              PR-S2 лікував у сусідній секції. */}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleServerExport("json")}
            disabled={serverExportBusy || signedIn === false}
          >
            {serverExportBusy ? m.busy : m.downloadJson}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleServerExport("csv")}
            disabled={serverExportBusy || signedIn === false}
          >
            {serverExportBusy ? m.busy : m.downloadCsv}
          </Button>
        </div>
        {signedIn === false ? (
          <p className="text-style-caption text-subtle leading-relaxed">
            {m.guestHint}
          </p>
        ) : null}
        <p className="text-style-caption text-subtle leading-relaxed">
          {m.formatsHint}
        </p>
        {serverMessage ? (
          <p className="text-style-caption text-success-strong" role="status">
            {serverMessage}
          </p>
        ) : null}
        {serverError ? (
          <p className="text-style-caption text-danger-strong" role="alert">
            {serverError}
          </p>
        ) : null}
      </ArchivePartSheet>
    </SettingsRows>
  );
}
