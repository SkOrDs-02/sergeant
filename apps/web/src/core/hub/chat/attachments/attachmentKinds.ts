/**
 * Status: Active
 *
 * Реєстр типів вкладень на клієнті: `kind` → підпис картки, рядки аркуша
 * перевірки й записувач (спека `docs/work/specs/hubchat-attachments.md`
 * § PR-2). Записувачі: тренування (PR-3), чек і їжа (PR-4), плани (PR-5).
 * Без записувача картка показує вміст, але «Записати» не пропонує.
 */
import type {
  AttachmentKind,
  AttachmentRecord,
  AttachmentWorkout,
} from "@sergeant/shared";
import { formatNumberUk } from "@sergeant/shared";
import { lazy, type ComponentType } from "react";
import type {
  AttachmentCardPatch,
  AttachmentCardState,
} from "./attachmentTypes";
import {
  workoutDuplicate,
  workoutWarnings,
  writeWorkout,
} from "./workoutAttachment";
import { WorkoutReviewEditor } from "./WorkoutReviewEditor";
import type { AttachmentGateFeature } from "./AttachmentGatedSave";
import { receiptWriteBlocked, writeReceipt } from "./receiptAttachment";
import { mealWarnings, mealWriteBlocked, writeMeal } from "./mealAttachment";
import {
  mealPlanGate,
  mealPlanNotice,
  mealPlanWriteBlocked,
  trainingPlanWarnings,
  trainingPlanWriteBlocked,
  writeMealPlan,
  writeTrainingPlan,
} from "./planAttachments";

// Форми Фініка й Харчування їдуть у чат лише тоді, коли аркуш відкрили.
const ReceiptReviewEditor = lazy(() => import("./ReceiptReviewEditor"));
const MealReviewEditor = lazy(() => import("./MealReviewEditor"));

type WorkoutSet = AttachmentWorkout["exercises"][number]["sets"][number];
type RecordOf<K extends AttachmentKind> = Extract<
  AttachmentRecord,
  { kind: K }
>;

export interface ReviewSection {
  title: string;
  lines: string[];
}

export interface AttachmentKindSpec {
  /** Назва типу в заголовку картки. */
  title: string;
  /** Один рядок підсумку під заголовком; `data` уже не `null`. */
  summary: (record: AttachmentRecord) => string;
  /** Вміст аркуша перевірки, він же опис для ходу чату. */
  review: (record: AttachmentRecord) => ReviewSection[];
  /**
   * Запис у модуль. Кидає помилку, якщо записати не вдалося. `merge`:
   * доповнити наявний запис-дубль замість нового. Рядок у відповіді
   * картка показує після запису.
   */
  write?: (
    card: AttachmentCardState,
    mode: "new" | "merge",
  ) => Promise<string | void>;
  /** Платна фіча, без якої «Записати» відкриває пейвол (тижневий раціон). */
  gate?: (record: AttachmentRecord) => AttachmentGateFeature | null;
  /** Нейтральна примітка перед записом («замінить поточний план»). */
  notice?: (record: AttachmentRecord) => string | null;
  /** Причина, чому цей запис не можна записати взагалі (не їжа тощо). */
  writeBlocked?: (record: AttachmentRecord) => string | null;
  /** Попередження, що блокують «Записати», доки аркуш не відкрито. */
  warnings?: (card: AttachmentCardState) => string[];
  /** Текст про схожий запис у модулі; картка тоді питає, що з ним робити. */
  duplicate?: (record: AttachmentRecord) => string | null;
  /** Редактор правок в аркуші замість рядків `review`. */
  ReviewEditor?: ComponentType<AttachmentReviewEditorProps>;
}

export interface AttachmentReviewEditorProps {
  card: AttachmentCardState;
  onChange: (patch: AttachmentCardPatch) => void;
}

function dayLabel(dayKey: string | null): string {
  if (!dayKey) return "";
  const [, m, d] = dayKey.split("-");
  return `${d}.${m}`;
}

function num(n: number | null | undefined): string {
  return n == null ? "?" : formatNumberUk(n);
}

function setLine(s: WorkoutSet): string {
  const parts: string[] = [];
  if (s.weight != null || s.reps != null) {
    parts.push(`${num(s.weight)} кг × ${num(s.reps)}`);
  }
  if (s.durationSec != null) parts.push(`${formatNumberUk(s.durationSec)} с`);
  if (s.distanceM != null) parts.push(`${formatNumberUk(s.distanceM)} м`);
  if (s.setType === "warmup") parts.push("розминка");
  if (s.rpe != null) parts.push(`RPE ${formatNumberUk(s.rpe)}`);
  return parts.join(", ") || "без даних";
}

const workout: AttachmentKindSpec = {
  title: "Тренування",
  summary: (r) => {
    const d = (r as RecordOf<"workout">).data;
    if (!d) return "";
    const sets = d.exercises.reduce((n, e) => n + e.sets.length, 0);
    const day = dayLabel(d.date);
    return `${day ? `${day}, ` : ""}вправ: ${d.exercises.length}, підходів: ${sets}`;
  },
  review: (r) => {
    const d = (r as RecordOf<"workout">).data;
    if (!d) return [];
    return d.exercises.map((e) => ({
      title: e.nameSource,
      lines: e.sets.map((s, i) => `${i + 1}. ${setLine(s)}`),
    }));
  },
  write: (card, mode) => writeWorkout(card.record, mode),
  warnings: workoutWarnings,
  duplicate: workoutDuplicate,
  ReviewEditor: WorkoutReviewEditor,
};

const receipt: AttachmentKindSpec = {
  title: "Чек",
  summary: (r) => {
    const d = (r as RecordOf<"receipt">).data;
    if (!d) return "";
    return `${d.store || "магазин"}, ${formatNumberUk(d.totalKopiykas / 100)} грн`;
  },
  review: (r) => {
    const d = (r as RecordOf<"receipt">).data;
    if (!d) return [];
    return [
      {
        title: d.store || "Чек",
        lines: d.items.map(
          (it) =>
            `${it.name}: ${formatNumberUk(it.qty)} × ${formatNumberUk(it.priceKopiykas / 100)} = ${formatNumberUk(it.sumKopiykas / 100)} грн`,
        ),
      },
    ];
  },
  write: writeReceipt,
  writeBlocked: receiptWriteBlocked,
  ReviewEditor: ReceiptReviewEditor,
};

const meal: AttachmentKindSpec = {
  title: "Їжа",
  summary: (r) => {
    const d = (r as RecordOf<"meal">).data;
    if (!d) return "";
    const kcal = d.macros.kcal;
    return kcal == null
      ? d.dishName
      : `${d.dishName}, ${formatNumberUk(Math.round(kcal))} ккал`;
  },
  review: (r) => {
    const d = (r as RecordOf<"meal">).data;
    if (!d) return [];
    return [
      {
        title: d.dishName,
        lines: d.items.map(
          (it) =>
            `${it.name}: ${num(it.gramsApprox)} г, ${num(it.macros.kcal == null ? null : Math.round(it.macros.kcal))} ккал`,
        ),
      },
    ];
  },
  write: writeMeal,
  writeBlocked: mealWriteBlocked,
  warnings: mealWarnings,
  ReviewEditor: MealReviewEditor,
};

const trainingPlan: AttachmentKindSpec = {
  title: "План тренувань",
  summary: (r) => {
    const d = (r as RecordOf<"training_plan">).data;
    if (!d) return "";
    return `${d.title ? `${d.title}, ` : ""}днів: ${d.days.length}`;
  },
  review: (r) => {
    const d = (r as RecordOf<"training_plan">).data;
    if (!d) return [];
    return d.days.map((day) => ({
      title: day.label,
      lines: day.exercises.map(
        (e) =>
          `${e.nameSource}: ${num(e.sets)} × ${e.reps ?? "?"}${e.weight != null ? `, ${formatNumberUk(e.weight)} кг` : ""}`,
      ),
    }));
  },
  write: writeTrainingPlan,
  writeBlocked: trainingPlanWriteBlocked,
  warnings: trainingPlanWarnings,
};

const mealPlan: AttachmentKindSpec = {
  title: "Раціон",
  summary: (r) => {
    const d = (r as RecordOf<"meal_plan">).data;
    if (!d) return "";
    return `${d.title ? `${d.title}, ` : ""}днів: ${d.days.length}`;
  },
  review: (r) => {
    const d = (r as RecordOf<"meal_plan">).data;
    if (!d) return [];
    return d.days.map((day) => ({
      title: day.label,
      lines: day.meals.map(
        (m) =>
          `${m.time ? `${m.time} ` : ""}${m.name}${m.kcal != null ? `, ${formatNumberUk(m.kcal)} ккал` : ""}`,
      ),
    }));
  },
  write: writeMealPlan,
  writeBlocked: mealPlanWriteBlocked,
  gate: mealPlanGate,
  notice: mealPlanNotice,
};

const other: AttachmentKindSpec = {
  title: "Файл",
  summary: () => "",
  review: (r) => {
    const d = (r as RecordOf<"other">).data;
    return d ? [{ title: "Опис", lines: [d.description] }] : [];
  },
};

export const ATTACHMENT_KIND_SPECS: Record<AttachmentKind, AttachmentKindSpec> =
  {
    workout,
    receipt,
    meal,
    training_plan: trainingPlan,
    meal_plan: mealPlan,
    other,
  };

export function specFor(kind: AttachmentKind): AttachmentKindSpec {
  return ATTACHMENT_KIND_SPECS[kind];
}
