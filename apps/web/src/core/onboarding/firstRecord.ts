/** Status: Active */
import { generatePrefixedId } from "@sergeant/shared";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import {
  deviceTimeOfDay,
  mealTypeByNow,
  todayISODate,
} from "@sergeant/nutrition-domain";
import {
  addLogEntry,
  loadNutritionLog,
  persistNutritionLog,
  peekNutritionDualWriteState,
} from "@nutrition/lib/nutritionStorage";
import {
  nutritionDualWriteIdle,
  isNutritionDualWriteRegistered,
} from "@nutrition/lib/sqliteWriter";
import { mirrorFinykChatDualWrite } from "@finyk/lib/sqliteWriter/chatBridge";
import {
  blobsFromArray,
  stateWithSlice,
} from "@finyk/lib/sqliteWriter/extract";
import { emitFinykExpenseRoutineAutoMark } from "@finyk/lib/routineAutoMark";
import { getCachedFinykSqliteState } from "@finyk/lib/sqliteReader";
import { applyPreset, type ModuleId } from "./presetApply";

export type FirstKind = Exclude<ModuleId, "fizruk">;
export interface FirstPurchase {
  id: string;
  description: string;
  date: string;
  amount: number;
  category: string;
  kind: "expense";
}

export type FirstSavedRecord =
  | FirstPurchase
  | {
      kind: "nutrition" | "routine";
      description: string;
      date: string;
      kcal: number | null;
    };

export function parseFirstAmount(raw: string): number | null {
  const value = raw.trim().replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return null;
  return Number(value) > 0 ? Number(value) : null;
}

// Дельта містить лише нашу операцію. Паралельний імпорт не потрапить у видалення.
function slice(rows: FirstPurchase[]) {
  return stateWithSlice("manualExpenses", blobsFromArray(rows));
}

export async function undoPurchase(entry: FirstPurchase) {
  const current = getCachedFinykSqliteState().manualExpenses.find(
    (row) => row.id === entry.id,
  );
  if (
    !current ||
    current.description !== entry.description ||
    current.amount !== entry.amount ||
    current.date !== entry.date ||
    current.category !== entry.category ||
    (current.kind ?? "expense") !== entry.kind ||
    current.account != null ||
    current.fx != null
  )
    return false;
  const ok = await mirrorFinykChatDualWrite(slice([entry]), slice([]));
  if (ok) emitHubBus("storageUpdated", undefined);
  return ok;
}

export async function saveFirstRecord(
  kind: FirstKind,
  name: string,
  value: number | null,
  habitId?: string,
): Promise<FirstSavedRecord | false> {
  if (!name.trim()) return false;
  if (kind === "routine") {
    if (!(await applyPreset("routine", { name, habitId }))) return false;
    return {
      kind,
      description: name,
      date: new Date().toISOString(),
      kcal: null,
    };
  }
  const now = new Date();
  if (kind === "finyk") {
    if (value === null) return false;
    const entry: FirstPurchase = {
      id: generatePrefixedId("mx"),
      description: name,
      date: now.toISOString(),
      amount: value,
      category: "other",
      kind: "expense",
    };
    if (!(await mirrorFinykChatDualWrite(slice([]), slice([entry]))))
      return false;
    emitFinykExpenseRoutineAutoMark(entry.date);
    return entry;
  }
  if (!isNutritionDualWriteRegistered() || !peekNutritionDualWriteState())
    return false;
  const id = generatePrefixedId("m");
  const day = todayISODate();
  const log = addLogEntry(loadNutritionLog(), day, {
    id,
    name,
    mealType: mealTypeByNow(now),
    time: deviceTimeOfDay(now),
    macroSource: "manual",
    macros: { kcal: value, protein_g: null, fat_g: null, carbs_g: null },
  });
  if (!persistNutritionLog(log)) return false;
  await nutritionDualWriteIdle();
  if (!loadNutritionLog()[day]?.meals.some((meal) => meal.id === id))
    return false;
  return { kind, description: name, date: now.toISOString(), kcal: value };
}
