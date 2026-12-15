// Травми з чату: позначити зону й зняти позначку (L15 аудиту 2026-12-03).
// Модель діє як `useInjuries` (ADR-0083): зняття НЕ видаляє рядок, а ставить
// `clearedAt`, історія лишається. Активна позначка блокує вправи в пораді
// (`suggest_workout`) і в модулі.
import {
  INJURY_SITE_IDS,
  INJURY_SITE_LABELS_UK,
  isInjurySiteId,
  type InjurySiteId,
} from "@sergeant/fizruk-domain/data";
import {
  activeInjurySites,
  injuryBlockForExercise,
  type InjuryCheckableExercise,
  type InjuryMark,
} from "@sergeant/fizruk-domain";
import type { CachedInjury } from "../../../../modules/fizruk/lib/sqliteReader";
import { persistFizrukInjuries, readFizrukInjuries } from "./shared";
import type { ChatActionResult, MarkInjuryAction } from "../types";

function fold(s: string): string {
  return s.trim().toLowerCase().replace(/ʼ|’|'/g, "'");
}

/** Зона за id або українською назвою («коліно», «поперек»); `null` — не знайдено. */
export function resolveInjurySite(raw: string): InjurySiteId | null {
  const q = fold(raw);
  if (!q) return null;
  if (isInjurySiteId(q)) return q;
  const labels = INJURY_SITE_IDS.map((id) => ({
    id,
    label: fold(INJURY_SITE_LABELS_UK[id]),
  }));
  const exact = labels.filter((l) => l.label === q);
  const [onlyExact] = exact;
  if (onlyExact && exact.length === 1) return onlyExact.id;
  const part = labels.filter((l) => l.label.includes(q) || q.includes(l.label));
  const [onlyPart] = part;
  return onlyPart && part.length === 1 ? onlyPart.id : null;
}

export function siteLabel(site: string): string {
  return isInjurySiteId(site) ? INJURY_SITE_LABELS_UK[site] : site;
}

/**
 * Застереження для результату старту тренування з чату: вправи, що
 * навантажують зону з активною позначкою травми (ADR-0083,
 * `injuryBlockForExercise`). Порожній рядок, якщо таких немає.
 *
 * AI-CONTEXT: UI (`useFizrukProgramStart`, старт шаблону) на такій вправі
 * питає підтвердження ДО старту. Чат підтвердження не має, тож тренування
 * стартує, а модель отримує назви вправ і зон, як у `suggest_workout`, і
 * мусить сказати про них людині; прибрати тренування можна скасуванням.
 * Червоні мʼязи відновлення чат не перевіряє: карти відновлення в нього немає.
 */
export function injuryStartNote(
  exercises: readonly (InjuryCheckableExercise & {
    name?: { uk?: string; en?: string };
  })[],
  marks: readonly InjuryMark[],
): string {
  const active = activeInjurySites(marks);
  if (active.size === 0) return "";
  const hits = exercises.flatMap((ex) => {
    const block = injuryBlockForExercise(ex, active);
    if (!block.blocked) return [];
    const sites = [...block.viaMuscles, ...block.viaZones].map((s) =>
      siteLabel(s).toLocaleLowerCase("uk"),
    );
    const name = ex.name?.uk || ex.name?.en || ex.id || "";
    return [`${name} (${[...new Set(sites)].join(", ")})`];
  });
  if (hits.length === 0) return "";
  return `. Вправи на зони з активною травмою: ${hits.join("; ")}. (для моделі: скажи про це людині до початку тренування; прибрати тренування можна через undo_last_action)`;
}

export function markInjury(action: MarkInjuryAction): ChatActionResult {
  const input = action.input ?? ({} as MarkInjuryAction["input"]);
  const mode = String(input.action ?? "mark")
    .trim()
    .toLowerCase();
  const rows = readFizrukInjuries();

  if (mode === "clear") {
    const id = String(input.injury_id ?? "").trim();
    const site = input.site ? resolveInjurySite(String(input.site)) : null;
    const target = id
      ? rows.find((r) => r.id === id)
      : site
        ? rows.find((r) => r.site === site && r.clearedAt === null)
        : undefined;
    if (!target) {
      return id || input.site
        ? `Не знайшов активну позначку травми (${id ? `id:${id}` : String(input.site)}). (для моделі: перелічи їх через list_fizruk_items kind=injuries)`
        : "Потрібен injury_id (з list_fizruk_items kind=injuries) або site.";
    }
    if (target.clearedAt) {
      return `Позначку «${siteLabel(target.site)}» уже знято (id:${target.id}).`;
    }

    const at = new Date().toISOString();
    persistFizrukInjuries(
      rows.map((r) => (r.id === target.id ? { ...r, clearedAt: at } : r)),
    );
    return {
      result: `Позначку травми «${siteLabel(target.site)}» знято, історія лишилась (id:${target.id}). Вправи на цю зону знову доступні в порадах`,
      undo: () =>
        persistFizrukInjuries(
          readFizrukInjuries().map((r) =>
            r.id === target.id ? { ...r, clearedAt: null } : r,
          ),
        ),
    };
  }

  if (mode !== "mark") return "action: mark (позначити) або clear (зняти).";
  const rawSite = String(input.site ?? "").trim();
  if (!rawSite)
    return "Потрібна зона травми (site): коліно, поперек, плече, біцепс тощо.";
  const site = resolveInjurySite(rawSite);
  if (!site) {
    const sample = INJURY_SITE_IDS.slice(0, 40)
      .map((id) => INJURY_SITE_LABELS_UK[id])
      .join(", ");
    return `Не впізнав зону «${rawSite}». Доступні: ${sample}.`;
  }
  const active = rows.find((r) => r.site === site && r.clearedAt === null);
  if (active) {
    return `Зона «${siteLabel(site)}» уже позначена як травмована (id:${active.id}).`;
  }
  const row: CachedInjury = {
    id: `inj_${crypto.randomUUID()}`,
    site,

    startedAt: new Date().toISOString(),
    clearedAt: null,
    note: String(input.note ?? "")
      .trim()
      .slice(0, 200),
  };
  persistFizrukInjuries([row, ...rows]);
  return {
    result: `Травму «${siteLabel(site)}» позначено (id:${row.id}): вправи на цю зону не радитиму, поки не знімеш позначку`,
    undo: () =>
      persistFizrukInjuries(
        readFizrukInjuries().filter((r) => r.id !== row.id),
      ),
  };
}
