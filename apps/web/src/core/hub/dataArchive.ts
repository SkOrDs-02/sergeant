/**
 * Status: Active
 *
 * Архів «Зберегти все» (макет погоджено власником 2026-12-25): таблиці для
 * Excel плюс файл відновлення, той самий hub-backup, що й раніше.
 *
 * Таблиці читають із payload-а копії, а не зі сховищ модулів: таблиці й файл
 * відновлення завжди з одного знімка. Повні дані несе JSON, таблиці беруть
 * те, що людина читає очима. Операції приходять окремо, бо банківських у
 * payload-і немає.
 */
import { deviceDayKey } from "@sergeant/shared";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
  type Debt,
  type Receivable,
} from "@sergeant/finyk-domain/domain/debtEngine";
import type { Budget, Transaction } from "@sergeant/finyk-domain/domain/types";
import { limitBudgetCategoryIds } from "@sergeant/finyk-domain/domain/budget";
import { resolveExpenseCategoryMeta } from "@sergeant/finyk-domain/domain/categories";
import { parseWorkoutsFromStorage } from "@sergeant/fizruk-domain/lib/backupSerialization";
import type { Workout } from "@sergeant/fizruk-domain/domain/types";
import { MEAL_META, isMealTypeId } from "@sergeant/nutrition-domain/meal-types";
import type { NutritionLog } from "@sergeant/nutrition-domain/nutrition-types";
import type { RoutineState } from "@sergeant/routine-domain/types";
import { WORKOUTS_STORAGE_KEY } from "@sergeant/fizruk-domain/constants";
import { createZip, readZipText, type ZipFile } from "@shared/lib/files/zip";
import { arrayToCSV, type ExportColumn } from "@shared/lib/ui/export";
import { dataArchiveMessages as t } from "@shared/i18n/uk.dataArchive";
import { formatDateFull } from "@shared/lib/time/formatDate";

/** Excel без BOM читає UTF-8 як Windows-1251. */
const BOM = "\uFEFF";
export const RESTORE_FILE_NAME = "Відновлення.json";

type Row = Record<string, unknown>;

/** Секції копії, які читають таблиці; усе інше їде лише в JSON. */
export interface ArchivePayload {
  kind: string;
  schemaVersion: number;
  exportedAt: string;
  finyk?: unknown;
  nutrition?: unknown;
  fizruk?: unknown;
  routine?: unknown;
}

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const rec = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};

const col = (key: string, header: string): ExportColumn<Row> => ({
  key,
  header,
});
/** Число пише наш код: без префікса `'`, щоб таблиця бачила число. */
const num = (key: string, header: string): ExportColumn<Row> => ({
  key,
  header,
  numeric: true,
});
const numOrEmpty = (v: unknown): number | "" =>
  typeof v === "number" && Number.isFinite(v) ? v : "";

const PERIOD: Record<string, string> = {
  week: "щотижня",
  month: "щомісяця",
  one_time: "одноразово",
  monthly: "щомісяця",
  quarterly: "щокварталу",
  yearly: "щороку",
};

function finykTables(section: unknown, txs: readonly Transaction[]): ZipFile[] {
  const f = rec(section);
  const custom = list<{ id: string; label: string }>(f["customCategories"]);
  const catLabel = (id: string) =>
    resolveExpenseCategoryMeta(id, custom)?.label ?? id;

  const plans = list<Budget>(f["budgets"]).map((b): Row =>
    b.type === "goal"
      ? {
          kind: "Ціль",
          name: b.name,
          amount: numOrEmpty(b.targetAmount),
          saved: list<{ amountUah: number }>(b.contributions).reduce(
            (sum, c) => sum + (Number(c.amountUah) || 0),
            0,
          ),
          period: b.targetDate ?? "",
        }
      : {
          kind: "Ліміт",
          name: limitBudgetCategoryIds(b).map(catLabel).join(", "),
          amount: numOrEmpty(b.limit),
          saved: "",
          period: PERIOD[b.period ?? "month"] ?? "",
        },
  );
  const subs = list<Row>(f["subscriptions"]).map((s): Row => {
    const expected = s["expectedAmount"];
    return {
      name: s["name"],
      day: numOrEmpty(Number(s["billingDay"])),
      period: PERIOD[String(s["period"] ?? "monthly")] ?? "",
      currency: s["currency"] ?? "UAH",
      amount: typeof expected === "number" ? expected / 100 : "",
    };
  });
  const assets: Row[] = [
    ...list<Row>(f["manualAssets"]).map((a) => ({
      kind: "Актив",
      name: a["name"],
      amount: numOrEmpty(Number(a["amount"])),
      left: "",
      currency: a["currency"] ?? "UAH",
      due: "",
    })),
    ...list<Debt>(f["manualDebts"]).map((d) => ({
      kind: "Борг",
      name: d.name,
      amount: numOrEmpty(Number(d.totalAmount ?? d.amount)),
      left: numOrEmpty(calcDebtRemaining(d, [...txs])),
      currency: "UAH",
      due: d.dueDate ?? "",
    })),
    ...list<Receivable>(f["receivables"]).map((r) => ({
      kind: "Мені винні",
      name: r.name,
      amount: numOrEmpty(Number(r.amount)),
      left: numOrEmpty(calcReceivableRemaining(r, [...txs])),
      currency: "UAH",
      due: r.dueDate ?? "",
    })),
  ];
  const own: Row[] = [
    ...custom.map((c) => ({ kind: "Категорія", name: c.label, value: "" })),
    ...list<Row>(f["merchantRules"]).map((r) => ({
      kind: "Правило",
      name: r["label"] || r["merchantKey"],
      value: catLabel(String(r["categoryId"])),
    })),
    ...tagNames(f).map((tag) => ({ kind: "Тег", name: tag, value: "" })),
  ];

  return [
    table("Фінік/Ліміти й цілі.csv", plans, [
      col("kind", "Тип"),
      col("name", "Назва"),
      num("amount", "Сума, ₴"),
      num("saved", "Поповнено вручну, ₴"),
      col("period", "Період або строк"),
    ]),
    table("Фінік/Регулярні платежі.csv", subs, [
      col("name", "Назва"),
      num("day", "День списання"),
      col("period", "Період"),
      num("amount", "Очікувана сума"),
      col("currency", "Валюта"),
    ]),
    table("Фінік/Активи й борги.csv", assets, [
      col("kind", "Тип"),
      col("name", "Назва"),
      num("amount", "Сума"),
      num("left", "Лишилось"),
      col("currency", "Валюта"),
      col("due", "Строк"),
    ]),
    table("Фінік/Категорії, правила й теги.csv", own, [
      col("kind", "Тип"),
      col("name", "Назва"),
      col("value", "Категорія"),
    ]),
  ].filter((x) => x !== null);
}

function tagNames(finyk: Row): string[] {
  return [...new Set(Object.values(rec(finyk["txTags"])).flatMap(list<string>))]
    .filter((x) => typeof x === "string" && x !== "")
    .sort((a, b) => a.localeCompare(b, "uk"));
}

function nutritionTable(section: unknown): ZipFile | null {
  const log = rec(rec(rec(section)["data"])["log"]) as NutritionLog;
  const rows = Object.keys(log)
    .sort()
    .reverse()
    .flatMap((day) =>
      list<NutritionLog[string]["meals"][number]>(log[day]?.meals).map(
        (m): Row => ({
          day,
          time: m.time,
          type: isMealTypeId(m.mealType) ? MEAL_META[m.mealType].label : "",
          name: m.name,
          grams: numOrEmpty(m.amount_g),
          kcal: numOrEmpty(m.macros?.kcal),
          protein: numOrEmpty(m.macros?.protein_g),
          fat: numOrEmpty(m.macros?.fat_g),
          carbs: numOrEmpty(m.macros?.carbs_g),
        }),
      ),
    );
  return table("Їжа/Прийоми їжі.csv", rows, [
    col("day", "Дата"),
    col("time", "Час"),
    col("type", "Прийом"),
    col("name", "Страва"),
    num("grams", "Вага, г"),
    num("kcal", "Ккал"),
    num("protein", "Білки, г"),
    num("fat", "Жири, г"),
    num("carbs", "Вуглеводи, г"),
  ]);
}

function fizrukTable(section: unknown): ZipFile | null {
  const raw = rec(rec(section)["data"])[WORKOUTS_STORAGE_KEY];
  const workouts = parseWorkoutsFromStorage(
    typeof raw === "string" ? raw : null,
  ) as Workout[];
  const rows = [...workouts]
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .flatMap((w) => {
      const at = new Date(w.startedAt);
      const day = Number.isNaN(at.getTime()) ? "" : deviceDayKey(at);
      return list<Workout["items"][number]>(w.items).flatMap((item) => {
        const sets = list<NonNullable<typeof item.sets>[number]>(item.sets);
        // Кардіо без підходів тримає час і дистанцію на самій вправі.
        const parts: Row[] = sets.length > 0 ? sets : [{ ...item, set: "" }];
        return parts.map((s, i): Row => ({
          day,
          exercise: item.nameUk,
          set: sets.length > 0 ? i + 1 : "",
          weight: numOrEmpty(s["weightKg"]),
          reps: numOrEmpty(s["reps"]),
          seconds: numOrEmpty(s["durationSec"]),
          meters: numOrEmpty(s["distanceM"]),
          note: w.note,
        }));
      });
    });
  return table("Фізрук/Тренування.csv", rows, [
    col("day", "Дата"),
    col("exercise", "Вправа"),
    num("set", "Підхід"),
    num("weight", "Вага, кг"),
    num("reps", "Повтори"),
    num("seconds", "Час, с"),
    num("meters", "Дистанція, м"),
    col("note", "Нотатка до тренування"),
  ]);
}

function routineTable(section: unknown): ZipFile | null {
  const state = rec(rec(section)["data"]) as Partial<RoutineState>;
  const rows = list<RoutineState["habits"][number]>(state.habits)
    .flatMap((h) =>
      list<string>(state.completions?.[h.id]).map((day) => ({
        day,
        name: h.name,
      })),
    )
    .sort((a, b) => b.day.localeCompare(a.day));
  return table("Рутина/Відмітки.csv", rows, [
    col("day", "Дата"),
    col("name", "Звичка"),
  ]);
}

/** Порожня таблиця файлу не дає: лист із самими заголовками лише плутає. */
function table(
  name: string,
  rows: Row[],
  columns: ExportColumn<Row>[],
): ZipFile | null {
  return rows.length === 0
    ? null
    : { name, text: BOM + arrayToCSV(rows, columns) };
}

export function buildDataArchive({
  payload,
  operationsCsv,
  transactions,
  now = new Date(),
}: {
  payload: ArchivePayload;
  /** Готова таблиця операцій; `null`, коли операцій немає. */
  operationsCsv: string | null;
  /** Ті самі операції: з них рахується, скільки лишилось за боргом. */
  transactions: readonly Transaction[];
  now?: Date;
}): Uint8Array<ArrayBuffer> {
  const files = [
    {
      name: t.readmeName,
      text: BOM + t.readme.replace("{date}", formatDateFull(now)),
    },
    operationsCsv
      ? { name: "Фінік/Операції.csv", text: BOM + operationsCsv }
      : null,
    ...finykTables(payload.finyk, transactions),
    nutritionTable(payload.nutrition),
    fizrukTable(payload.fizruk),
    routineTable(payload.routine),
    { name: RESTORE_FILE_NAME, text: JSON.stringify(payload, null, 2) },
  ].filter((x) => x !== null);
  return createZip(files, now);
}

/** Скільки записів Фініка буде в архіві: рядки аркуша «Що буде в архіві». */
export function countFinykSections(finyk: unknown) {
  const f = rec(finyk);
  const n = (key: string) => list(f[key]).length;
  return {
    plans: n("budgets") + n("subscriptions"),
    assets: n("manualAssets") + n("manualDebts") + n("receivables"),
    own: n("customCategories") + n("merchantRules") + tagNames(f).length,
  };
}

/** Текст файлу відновлення з архіву; `null`, коли його там немає. */
export async function readArchiveBackup(archive: Blob): Promise<string | null> {
  // За розширенням, а не точною назвою: macOS міняє нормалізацію кирилиці,
  // коли архів збирають знову. `__MACOSX` тримає службові двійники.
  return readZipText(
    new Uint8Array(await archive.arrayBuffer()),
    (name) => name.endsWith(".json") && !name.includes("__MACOSX"),
  );
}
