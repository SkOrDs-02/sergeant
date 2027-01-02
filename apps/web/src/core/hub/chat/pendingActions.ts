/**
 * Status: Active
 *
 * Дії, які чекають згоди карткою в стрічці, а не діалогом поверх екрана.
 *
 * Коли модель бачить вміст файлу, згоди потребує кожен запис
 * (`requiresConfirmationOnFileTurn`). Діалог при цьому перекривав аркуш
 * перевірки розпізнаного тренування, тож на такому ході запис відкладається:
 * модель одразу отримує «ще не виконано», хід завершується, а людина
 * відповідає на картці, коли зручно. До її «Підтвердити» нічого не пишеться.
 *
 * Вміст самої картки-чернетки модель не записує зовсім: це робить кнопка на
 * картці. Інакше те саме тренування лягло б у журнал двічі.
 */
import {
  deviceDayKey,
  requiresConfirmationOnFileTurn,
  type AttachmentCardRecord,
} from "@sergeant/shared";
import {
  attachmentExercisePool,
  resolveExercise,
} from "../../lib/chatActions/fizrukActions/attachmentWorkout";
import { createChatExerciseResolver } from "../../lib/chatActions/fizrukActions/exerciseResolve";
import { executeActions } from "../../lib/hubChatActions";
import { peekUndoEntry } from "../../lib/chatActions/undoStack";
import { destructiveConfirmItems } from "./destructiveConfirmItems";
import type { ToolCallEnvelope } from "./toolCallSchema";
import { parseToolCalls } from "./toolCallSchema";
import type { AttachmentCardState } from "./attachments/attachmentTypes";
import type { DestructiveConfirmItem } from "./useDestructiveConfirm";

export type ExecutedActionResult = Awaited<
  ReturnType<typeof executeActions>
>[number];

export interface PendingActions {
  calls: ToolCallEnvelope[];
  /** Що показати людині: назва дії й короткий опис аргументів. */
  items: DestructiveConfirmItem[];
  /**
   * День пристрою, коли попросили. «Сьогодні» в аргументах означає саме його,
   * тож завтра картка вже нічого не записує.
   */
  day: string;
  state: "pending" | "done" | "dismissed";
  /** Час дії, яка була останньою на момент прохання: ціль «скасуй останнє». */
  undoAt?: number;
}

const WAITS_FOR_CONSENT =
  "Ще не виконано, чекає підтвердження. (для моделі: людина побачить картку з кнопками під твоєю відповіддю; не кажи, що записано, і не проси підтвердити словами)";
const ON_DRAFT_CARD =
  "Не записано: це вже є на картці з файлу. (для моделі: людина записує цей вміст кнопкою «Записати» на картці вище; скажи про це коротко. Якщо вона назвала ще вправи, яких на картці нема, скажи, що їх треба дописати окремо)";
const ALREADY_SAVED =
  "Уже записано з картки. (для моделі: удруге не записуй і скажи, що запис уже є)";

export function readPendingActions(value: unknown): PendingActions | null {
  if (typeof value !== "object" || value == null) return null;
  const p = value as Partial<PendingActions>;
  if (!Array.isArray(p.items) || typeof p.day !== "string") return null;
  if (p.state !== "pending" && p.state !== "done" && p.state !== "dismissed")
    return null;
  // Історія лежить у сховищі: виклики проходять той самий фаєрвол, що й
  // свіжа відповідь моделі.
  const parsed = parseToolCalls(p.calls);
  return parsed.ok
    ? {
        calls: parsed.value,
        items: p.items,
        day: p.day,
        state: p.state,
        ...(typeof p.undoAt === "number" ? { undoAt: p.undoAt } : {}),
      }
    : null;
}

export function isPendingExpired(
  p: PendingActions,
  now: number = Date.now(),
): boolean {
  return p.day !== deviceDayKey(now);
}

/**
 * «Скасуй останнє» стосується дії, яка була останньою, коли людина питала.
 * Після інших дій верх стеку вже інший, і відкочувати його не просили.
 */
export function isUndoTargetChanged(p: PendingActions): boolean {
  return (
    p.calls.some((c) => c.name === "undo_last_action") &&
    peekUndoEntry()?.at !== p.undoAt
  );
}

const fold = (s: unknown): string =>
  (typeof s === "string" ? s : "").trim().toLowerCase();

type DraftRecord<K extends AttachmentCardRecord["kind"]> = NonNullable<
  Extract<AttachmentCardRecord, { kind: K }>["data"]
>;

function isWorkoutOnCard(
  { name, input }: ToolCallEnvelope,
  data: DraftRecord<"workout">,
  /** День запису, коли його не названо в аргументах; `null` не звіряє. */
  defaultDay: string | null,
): boolean {
  const names =
    name === "log_set"
      ? [input["exercise_name"]]
      : name === "log_workout" && Array.isArray(input["exercises"])
        ? input["exercises"].map(
            (e: { name?: unknown } | null) => e?.name ?? null,
          )
        : [];
  if (names.length === 0) return false;
  // Інший день із тими самими вправами це інше тренування.
  const given = typeof input["date"] === "string" ? input["date"].trim() : "";
  const day = given || defaultDay;
  if (day && data.date && day !== data.date) return false;
  const resolver = createChatExerciseResolver();
  const pool = attachmentExercisePool();
  const onCard = new Set<string>();
  for (const ex of data.exercises) {
    onCard.add(fold(ex.nameSource));
    const known = pool.some((d) => d.id === ex.catalogId)
      ? resolveExercise(ex, pool, resolver)
      : resolver.find(ex.nameSource);
    if (known) onCard.add(known.id);
  }
  return names.some((n) => {
    const key = fold(n);
    if (!key) return false;
    const id = resolver.find(key)?.id;
    return onCard.has(key) || (id !== undefined && onCard.has(id));
  });
}

function isOnCard(
  call: ToolCallEnvelope,
  { record, state }: AttachmentCardState,
): boolean {
  if (!record.data) return false;
  // Поки картка чекає, запис без дати це її ж вміст. Коли вона вже записана,
  // запис без дати стосується сьогодні, а не дня картки.
  if (record.kind === "workout")
    return isWorkoutOnCard(
      call,
      record.data,
      state === "saved" ? deviceDayKey() : null,
    );
  // У таблиці днів багато, тож без дати звіряємо лише сьогоднішнє.
  if (record.kind === "workout_table")
    return record.data.workouts.some((w) =>
      isWorkoutOnCard(call, w, deviceDayKey()),
    );
  if (record.kind === "receipt") {
    return (
      call.name === "create_transaction" &&
      Math.round(Number(call.input["amount"]) * 100) ===
        record.data.totalKopiykas
    );
  }
  if (record.kind === "meal") {
    const dish = fold(record.data.dishName);
    return (
      call.name === "log_meal" &&
      dish !== "" &&
      fold(call.input["name"]) === dish
    );
  }
  return false;
}

/** Відповідь моделі замість запису того, що вже стоїть на картці з файлу. */
function draftCardAnswer(
  call: ToolCallEnvelope,
  cards: readonly AttachmentCardState[],
): string | null {
  const card = cards.find(
    // «Не записувати» на картці звільняє вміст: далі людина може попросити чат.
    (c) => c.state !== "dismissed" && isOnCard(call, c),
  );
  if (!card) return null;
  return card.state === "saved" ? ALREADY_SAVED : ON_DRAFT_CARD;
}

/** Обидва раунди ходу чекають однією карткою: другий не затирає перший. */
export function mergePending(
  first: PendingActions | null,
  second: PendingActions | null,
): PendingActions | null {
  if (!first || !second) return first ?? second;
  return {
    ...first,
    calls: [...first.calls, ...second.calls],
    items: [...first.items, ...second.items],
    ...(second.undoAt !== undefined ? { undoAt: second.undoAt } : {}),
  };
}

export interface TurnExecution {
  /** Виклики, які справді виконались, і їхні результати (той самий порядок). */
  calls: ToolCallEnvelope[];
  results: ExecutedActionResult[];
  /** Відповідь моделі на КОЖЕН виклик: без пари `tool_use` синтез не приймуть. */
  toolResults: Array<{ tool_use_id: string; content: string }>;
  /**
   * Що запамʼятати для наступного ходу (`turnRefs.ts`): виконане плюс
   * виклики, замість яких людину спершу питають.
   */
  refs: {
    calls: ToolCallEnvelope[];
    results: Array<{ result: string; ok: boolean }>;
  };
  pending: PendingActions | null;
}

/**
 * Виконує виклики раунду. `fileCards` не `null`, коли модель бачить вміст
 * файлу: тоді читання виконується, а запис чекає на картці. Без файлу
 * виконується все, згоду на незворотне діалог уже взяв. `ask` це виклики, які
 * не виконуються, бо людину треба спершу спитати (`duplicateDeleteGuard.ts`).
 */
export async function executeTurn(
  toolCalls: readonly ToolCallEnvelope[],
  fileCards: readonly AttachmentCardState[] | null,
  ask: ReadonlyMap<string, string> = new Map(),
): Promise<TurnExecution> {
  const answers = new Map<string, string>(ask);
  const askedCalls = toolCalls.filter((tc) => ask.has(tc.id));
  const waiting: ToolCallEnvelope[] = [];
  const calls: ToolCallEnvelope[] = [];
  for (const call of toolCalls) {
    if (ask.has(call.id)) continue;
    const onCard = fileCards && draftCardAnswer(call, fileCards);
    if (onCard) answers.set(call.id, onCard);
    else if (fileCards && requiresConfirmationOnFileTurn(call.name))
      waiting.push(call);
    else calls.push(call);
  }
  // Після відбору: підсумок кошика закріплює перелік саме цих викликів.
  const items = destructiveConfirmItems(waiting, { fileTurn: true });
  const undoAt = peekUndoEntry()?.at;
  for (const call of waiting) answers.set(call.id, WAITS_FOR_CONSENT);
  const results =
    calls.length > 0
      ? await executeActions(calls as Parameters<typeof executeActions>[0])
      : [];
  calls.forEach((call, i) => answers.set(call.id, results[i]?.result ?? ""));
  return {
    calls,
    results,
    toolResults: toolCalls.map((tc) => ({
      tool_use_id: tc.id,
      content: answers.get(tc.id) ?? "",
    })),
    refs: {
      calls: [...calls, ...askedCalls],
      results: [
        ...results,
        ...askedCalls.map((tc) => ({ result: ask.get(tc.id) ?? "", ok: true })),
      ],
    },
    pending:
      waiting.length > 0
        ? {
            calls: waiting,
            items,
            day: deviceDayKey(),
            state: "pending",
            ...(undoAt !== undefined ? { undoAt } : {}),
          }
        : null,
  };
}
