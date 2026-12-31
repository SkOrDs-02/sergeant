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

type InjurySide = "left" | "right" | "both";

const SIDE_TOKENS: ReadonlyMap<string, InjurySide> = new Map([
  ["l", "left"],
  ["left", "left"],
  ["r", "right"],
  ["right", "right"],
  ["both", "both"],
]);
// Відмінкові форми: «ліве», «лівого», «праву», «обидва», «обох».
const SIDE_UK: ReadonlyArray<readonly [RegExp, InjurySide]> = [
  [/^лів(ий|а|е|ого|ої|у|ому|ій|им|ою|і|их)$/, "left"],
  [/^прав(ий|а|е|ого|ої|у|ому|ій|им|ою|і|их)$/, "right"],
  [/^об(идва|идві|ох|оє)$/, "both"],
];
const SIDE_NOTE_UK: Record<InjurySide, string> = {
  left: "Лівий бік",
  right: "Правий бік",
  both: "Обидва боки",
};

function sideOf(token: string): InjurySide | null {
  return (
    SIDE_TOKENS.get(token) ??
    SIDE_UK.find(([re]) => re.test(token))?.[1] ??
    null
  );
}

/**
 * Сторона тіла окремо від зони. Модель пише її прямо в `site` («knee_l»,
 * «ліве коліно»), а зона травми сторони не має (ADR-0083), тож без цього
 * правильно названа зона не впізнавалась (скрін власника 2026-12-30).
 */
function splitSide(raw: string): { words: string[]; side: InjurySide | null } {
  let side: InjurySide | null = null;
  const words = fold(raw)
    .split(/[\s_()-]+/)
    .filter((w) => {
      const s = sideOf(w);
      if (s) side = side && side !== s ? "both" : s;
      return w !== "" && !s;
    });
  return { words, side };
}

/** Побутові назви, яких немає серед підписів зон. Звіряється початок слова. */
const SITE_STEMS: ReadonlyArray<readonly [string, InjurySiteId]> = [
  ["колін", "knee"],
  ["плеч", "shoulder"],
  ["лікт", "elbow"],
  ["запʼяст", "wrist"],
  ["щиколот", "ankle"],
  ["гомілковостоп", "ankle"],
  ["ахіл", "achilles"],
  ["попере", "spine-lumbar"],
  ["кульш", "hip"],
  ["тазостегн", "hip"],
];

/** Зона за id або українською назвою («коліно», «knee_l»); `null` — не знайдено. */
export function resolveInjurySite(raw: string): InjurySiteId | null {
  const { words } = splitSide(raw);
  // A negated side in a full sentence must never authorize a bilateral change.
  if (/(?:^|[^\p{L}])(?:не|ні|not)(?!\p{L})/iu.test(raw)) return null;
  const q = words.join(" ");
  if (!q) return null;
  const id = words.join("-");
  if (isInjurySiteId(id)) return id;
  const labels = INJURY_SITE_IDS.map((site) => ({
    id: site,
    label: fold(INJURY_SITE_LABELS_UK[site]),
  }));
  const exact = labels.filter((l) => l.label === q);
  const [onlyExact] = exact;
  if (onlyExact && exact.length === 1) return onlyExact.id;
  // Часткові збіги й побутові назви разом: «плече і коліно» це дві зони, і
  // записати мовчки лише одну не можна.
  const found = new Set([
    ...labels
      .filter((l) => l.label.includes(q) || q.includes(l.label))
      .map((l) => l.id),
    ...words.flatMap((w) =>
      SITE_STEMS.filter(([stem]) => w.startsWith(fold(stem))).map(
        ([, site]) => site,
      ),
    ),
  ]);
  const [only] = found;
  return only && found.size === 1 ? only : null;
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

function recordedSide(note: string, site: string): InjurySide | null {
  for (const side of ["left", "right", "both"] as const) {
    const label = SIDE_NOTE_UK[side];
    if (note === label || note.startsWith(label + ". ")) return side;
  }
  // У вільній нотатці сторона може стосуватися іншої зони.
  return resolveInjurySite(note) === site ? splitSide(note).side : null;
}

export function markInjury(action: MarkInjuryAction): ChatActionResult {
  const input = action.input ?? ({} as MarkInjuryAction["input"]);
  const mode = String(input.action ?? "mark")
    .trim()
    .toLowerCase();
  const rows = readFizrukInjuries();

  if (mode === "clear") {
    const id = String(input.injury_id ?? "").trim();
    const requestedSite = String(input.site ?? "").trim();
    const site = requestedSite ? resolveInjurySite(requestedSite) : null;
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
    if (requestedSite && target.site !== site) {
      return "Не знайшов позначки, що відповідає вказаній зоні. Уточни, яку позначку зняти.";
    }
    if (target.clearedAt) {
      return `Позначку «${siteLabel(target.site)}» уже знято (id:${target.id}).`;
    }

    const requestedSide = splitSide(requestedSite).side;
    if (requestedSide) {
      const savedSide = recordedSide(target.note, target.site);
      if (savedSide && savedSide !== requestedSide) {
        return "Не знайшов позначки саме для вказаного боку. Уточни, яку позначку зняти.";
      }
    }

    const at = new Date().toISOString();
    persistFizrukInjuries(
      rows.map((r) => (r.id === target.id ? { ...r, clearedAt: at } : r)),
    );
    return {
      result: `Позначку травми «${siteLabel(target.site)}» знято, історія лишилась (id:${target.id}). Вправи на цю зону знову доступні в порадах`,
      undo: () => {
        const current = readFizrukInjuries();
        const saved = current.find((r) => r.id === target.id);
        if (
          !saved ||
          saved.site !== target.site ||
          saved.startedAt !== target.startedAt ||
          saved.clearedAt !== at ||
          current.some((r) => r.site === target.site && r.clearedAt === null)
        ) {
          throw new Error("Позначка травми вже змінилася.");
        }
        persistFizrukInjuries(
          current.map((r) =>
            r.id === target.id ? { ...r, clearedAt: null } : r,
          ),
        );
      },
    };
  }

  if (mode !== "mark") return "action: mark (позначити) або clear (зняти).";
  const rawSite = String(input.site ?? "").trim();
  if (!rawSite)
    return "Потрібна зона травми (site): коліно, поперек, плече, біцепс тощо.";
  const site = resolveInjurySite(rawSite);
  if (!site) {
    const sites = INJURY_SITE_IDS.map((id) => INJURY_SITE_LABELS_UK[id]).join(
      ", ",
    );
    // Латиницею пише лише модель (вигаданий id), людині його не показуємо.
    const named = /^[\w\s-]+$/.test(rawSite) ? "" : ` «${rawSite}»`;
    return `Не впізнав зону${named}, травму не записано. (для моделі: доступні зони: ${sites})`;
  }
  const active = rows.find((r) => r.site === site && r.clearedAt === null);
  if (active) {
    return `Зона «${siteLabel(site)}» уже позначена як травмована (id:${active.id}).`;
  }
  const note = String(input.note ?? "").trim();
  const { side } = splitSide(rawSite);
  const row: CachedInjury = {
    id: `inj_${crypto.randomUUID()}`,
    site,

    startedAt: new Date().toISOString(),
    clearedAt: null,
    // Зона сторони не має, тож названа сторона лишається в нотатці.
    note: (side && recordedSide(note, site) !== side
      ? [SIDE_NOTE_UK[side], note].filter(Boolean).join(". ")
      : note
    ).slice(0, 200),
  };
  persistFizrukInjuries([row, ...rows]);
  return {
    result: `Травму «${siteLabel(site)}» позначено (id:${row.id}): вправи на цю зону не радитиму, поки не знімеш позначку`,
    undo: () => {
      const current = readFizrukInjuries();
      const saved = current.find((r) => r.id === row.id);
      if (
        !saved ||
        saved.site !== row.site ||
        saved.startedAt !== row.startedAt ||
        saved.clearedAt !== null ||
        saved.note !== row.note
      ) {
        throw new Error("Позначка травми вже змінилася.");
      }
      persistFizrukInjuries(current.filter((r) => r.id !== row.id));
    },
  };
}
