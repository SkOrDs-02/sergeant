/**
 * Last validated: 2026-12-04
 * Status: Active
 *
 * Виконавці одноразових нагадувань з чату: `set_one_time_reminder` і
 * `one_time_reminders` (list / cancel). Пуш приходить у заданий момент через
 * серверний планувальник (`POST/GET/DELETE /api/reminders`).
 *
 * AI-CONTEXT (рішення власника 2026-12-04): це НЕ `create_reminder` (щоденний
 * час нагадування ЗВИЧКИ в Рутині, локальні дані). Тут запис живе на сервері,
 * тож виконавець асинхронний і чесний про мережу: успіх лише після 200.
 *
 * AI-CONTEXT: час. Модель шле `due_at` як місцевий час пристрою без пояса
 * (`YYYY-MM-DDTHH:mm`) або з поясом. Без пояса рядок читається за поясом
 * ПРИСТРОЮ (ADR-0078: межа особистої доби це годинник пристрою, не Київ), і
 * серверу йде абсолютний момент ISO з офсетом (`+02:00`), бо сервер без пояса
 * відповідає 400 і сам його не вгадує.
 *
 * Undo створення = скасування на сервері; undo скасування = створення того
 * самого нагадування знову (лише поки момент у майбутньому). Обидва шляхи
 * fire-and-forget: контракт `undo` синхронний, збій іде в лог.
 */
import { isApiError } from "@sergeant/api-client";
import {
  CHAT_REMINDER_BODY_MAX_LENGTH,
  CHAT_REMINDER_MAX_HORIZON_DAYS,
  CHAT_REMINDER_MAX_PENDING,
  type ChatReminderDto,
} from "@sergeant/shared";
import { logger } from "@shared/lib";
import { formatUaWeekdayDate } from "@shared/lib/time/uaWeekdayDate";
import { apiClient } from "../../../shared/api";
import type {
  OneTimeRemindersAction,
  SetOneTimeReminderAction,
} from "./types.chatReminder";
import type { ChatActionResult } from "./types.result";

const DAY_MS = 86_400_000;
const LIST_CAP = 20;

/** Місцевий час без пояса: `2026-12-11T18:00`, `2026-12-11 18:00:30`. */
const LOCAL_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
/** ISO із поясом: `…Z` або `…+02:00`. */
const OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

const FORMAT_HINT =
  "Потрібен місцевий час людини у форматі YYYY-MM-DDTHH:mm (напр. 2026-12-11T18:00).";

type ParsedDue = { ok: true; date: Date } | { ok: false; message: string };

/**
 * Рядок моделі → абсолютний момент. Без пояса читаємо за поясом пристрою
 * (ADR-0078); неіснуючий місцевий час (30 лютого, пропущена година переходу на
 * літній час) відхиляємо, а не мовчки зсуваємо.
 */
export function parseReminderDueAt(raw: unknown): ParsedDue {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { ok: false, message: `Потрібен due_at. ${FORMAT_HINT}` };
  if (OFFSET_RE.test(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? { ok: false, message: `Некоректний час «${value}». ${FORMAT_HINT}` }
      : { ok: true, date };
  }
  const m = LOCAL_RE.exec(value);
  if (!m) {
    return { ok: false, message: `Некоректний час «${value}». ${FORMAT_HINT}` };
  }
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "0"].map(
    Number,
  ) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi, s);
  const roundTrips =
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою
    date.getFullYear() === y &&
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою
    date.getMonth() === mo - 1 &&
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою
    date.getDate() === d &&
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою
    date.getHours() === h &&
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою
    date.getMinutes() === mi;
  if (!roundTrips) {
    return {
      ok: false,
      message: `Некоректний час «${value}»: такої дати чи години в поясі пристрою не існує.`,
    };
  }
  return { ok: true, date };
}

const pad = (n: number): string => String(Math.abs(n)).padStart(2, "0");

/** Момент → ISO із офсетом пристрою (`2026-12-11T18:00:00+02:00`). */
export function toDeviceOffsetIso(date: Date): string {
  /* eslint-disable sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою */
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const local =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  /* eslint-enable sergeant-design/prefer-kyiv-time */
  return `${local}${sign}${pad(Math.trunc(offsetMin / 60))}:${pad(offsetMin % 60)}`;
}

/** «п'ятниця, 11 грудня, 18:00» (рік лише коли не поточний). */
export function formatReminderWhen(date: Date, now: Date = new Date()): string {
  /* eslint-disable sergeant-design/prefer-kyiv-time -- ADR-0078: пояс пристрою */
  const withYear = date.getFullYear() !== now.getFullYear();
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  /* eslint-enable sergeant-design/prefer-kyiv-time */
  return `${formatUaWeekdayDate(date, { withYear })}, ${time}`;
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function errorCode(err: unknown): string | undefined {
  if (!isApiError(err)) return undefined;
  const body = err.body;
  const code =
    body && typeof body === "object"
      ? (body as { code?: unknown }).code
      : undefined;
  return typeof code === "string" ? code : undefined;
}

/**
 * Відмова виконавця людською мовою. Усі рядки починаються з префіксів, які
 * картка дії читає як провал (`isFailureResult`), тож «успіху» не буде.
 */
function failureMessage(err: unknown, what: "create" | "list" | "cancel") {
  const verb = {
    create: "поставити нагадування",
    list: "отримати нагадування",
    cancel: "скасувати нагадування",
  }[what];
  if (isApiError(err) && err.kind === "http") {
    if (err.status === 401) {
      return "Увійди в акаунт, щоб працювати з нагадуваннями: без входу пуш нікуди не прийде. Нічого не змінено.";
    }
    const code = errorCode(err);
    if (code === "REMINDER_LIMIT") {
      return `Не можу додати: уже ${CHAT_REMINDER_MAX_PENDING} активних нагадувань. Скасуй зайві, і тоді поставлю нове.`;
    }
    if (code === "REMINDER_ALREADY_SENT") {
      return "Не можу скасувати: пуш за цим нагадуванням уже надіслано.";
    }
    if (err.status === 404) {
      return "Не вдалося скасувати: нагадування з таким id немає. Перелічи їх через one_time_reminders з action=list і візьми id звідти.";
    }
    if (err.status === 429) {
      return `Не вдалося ${verb}: забагато запитів, спробуй за хвилину. Нічого не змінено.`;
    }
    if (err.status >= 400 && err.status < 500) {
      const detail = err.serverMessage?.trim().slice(0, 160);
      return `Не вдалося ${verb}: сервер відхилив запит${detail ? ` (${detail})` : ""}. Нічого не змінено.`;
    }
  }
  // Мережа, 5xx, збій розбору: сервер міг і встигнути записати, тому не
  // стверджуємо ні «збережено», ні «не збережено».
  return `Не вдалося ${verb}: сервер не відповів, тож результат невідомий. Не стверджуй, що дію виконано; запропонуй перевірити список нагадувань за хвилину.`;
}

function createFireAndForget(body: string, dueAtIso: string): () => void {
  return () => {
    void apiClient.reminders
      .create({ body, due_at: dueAtIso })
      .catch((err: unknown) =>
        logger.warn("[chat.reminder] undo-recreate failed", errorCode(err)),
      );
  };
}

export async function setOneTimeReminder(
  action: SetOneTimeReminderAction,
): Promise<ChatActionResult> {
  const text =
    typeof action.input?.text === "string" ? action.input.text.trim() : "";
  if (!text) return "Потрібен текст нагадування: що саме нагадати.";
  if (text.length > CHAT_REMINDER_BODY_MAX_LENGTH) {
    return `Не можу поставити: текст нагадування задовгий (${text.length} із ${CHAT_REMINDER_BODY_MAX_LENGTH} символів). Скороти його.`;
  }
  const parsed = parseReminderDueAt(action.input?.due_at);
  if (!parsed.ok) return parsed.message;
  const now = Date.now();
  const dueMs = parsed.date.getTime();
  if (dueMs <= now) {
    return `Не можу поставити нагадування в минулому (${formatReminderWhen(parsed.date)}). Уточни в людини, на коли саме.`;
  }
  if (dueMs - now > CHAT_REMINDER_MAX_HORIZON_DAYS * DAY_MS) {
    return `Не можу поставити нагадування далі ніж на ${CHAT_REMINDER_MAX_HORIZON_DAYS} днів уперед.`;
  }
  if (isOffline()) {
    return "Не вдалося поставити нагадування: немає інтернету. Нічого не збережено.";
  }
  try {
    const { reminder, push_ready } = await apiClient.reminders.create({
      body: text,
      due_at: toDeviceOffsetIso(parsed.date),
    });
    const when = formatReminderWhen(new Date(reminder.due_at));
    const id = reminder.id;
    const undo = () => {
      void apiClient.reminders
        .cancel(id)
        .catch((err: unknown) =>
          logger.warn("[chat.reminder] undo-cancel failed", errorCode(err)),
        );
    };
    const result = push_ready
      ? `Нагадування поставлено на ${when}: «${reminder.body}».`
      : `Нагадування збережено на ${when}: «${reminder.body}», але пуші на цьому акаунті вимкнено, увімкни їх у налаштуваннях.`;
    return { result, undo };
  } catch (err) {
    return failureMessage(err, "create");
  }
}

function describeReminder(r: ChatReminderDto): string {
  return `${formatReminderWhen(new Date(r.due_at))} «${r.body}» (id:${r.id})`;
}

async function listReminders(): Promise<ChatActionResult> {
  try {
    const { reminders } = await apiClient.reminders.list({ status: "pending" });
    if (reminders.length === 0) {
      return "Заплановані разові нагадування відсутні: активних нема.";
    }
    const shown = reminders.slice(0, LIST_CAP);
    const lines = shown.map((r, i) => `${i + 1}. ${describeReminder(r)}`);
    const head =
      reminders.length > shown.length
        ? `Заплановано (${reminders.length}, показано ${shown.length}):`
        : `Заплановано (${reminders.length}):`;
    return [head, ...lines].join("\n");
  } catch (err) {
    return failureMessage(err, "list");
  }
}

/** Скасувати на сервері; успіх це DTO, відмова це готовий текст. */
async function cancelReminder(
  id: string | undefined,
): Promise<ChatReminderDto | string> {
  const reminderId = typeof id === "string" ? id.trim() : "";
  if (!reminderId) {
    return "Потрібен reminder_id: спершу one_time_reminders з action=list, id бери звідти.";
  }
  try {
    return (await apiClient.reminders.cancel(reminderId)).reminder;
  } catch (err) {
    return failureMessage(err, "cancel");
  }
}

/** `one_time_reminders`: `action=list` читає, `action=cancel` скасовує. */
export async function oneTimeReminders(
  action: OneTimeRemindersAction,
): Promise<ChatActionResult> {
  const mode = action.input?.action;
  if (mode !== "list" && mode !== "cancel") {
    return "Потрібен action: list або cancel.";
  }
  if (isOffline()) {
    return "Не вдалося виконати: немає інтернету. Нічого не змінено.";
  }
  if (mode === "list") return listReminders();
  const cancelled = await cancelReminder(action.input.reminder_id);
  if (typeof cancelled === "string") return cancelled;
  const result = `Нагадування скасовано: «${cancelled.body}» (було на ${formatReminderWhen(new Date(cancelled.due_at))}).`;
  // Відкат = створити те саме знову, але лише поки момент попереду: сервер
  // минуле не прийме, а брехливий «відкат» гірший за його відсутність.
  const restorable = new Date(cancelled.due_at).getTime() > Date.now() + 60_000;
  return restorable
    ? { result, undo: createFireAndForget(cancelled.body, cancelled.due_at) }
    : result;
}
