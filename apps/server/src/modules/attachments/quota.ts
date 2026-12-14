/**
 * Status: Active
 *
 * Квота розпізнавання вкладень (спека § Доступ, квоти, згода). Тип запису
 * відомий лише після виклику моделі, тому облік у два кроки:
 *
 * 1. `precheckAttachmentsQuota` до виклику: Free проходить, якщо хоч у
 *    одному з трьох тижневих відер (`week:finyk-vision`, `week:photo`,
 *    `week:attachments`) щось лишилось, інакше 429. Pro списує 1 з денного
 *    відра-захисту (60/добу) одразу.
 * 2. `chargeAttachmentsQuota` після: Free списує по 1 з відра кожного
 *    знайденого типу; відро, яке вичерпалось, повертається як «відмовлене»,
 *    і записи цього типу йдуть без даних.
 *
 * Free на кроці 1 ще списує 1 з тижневого лічильника викликів моделі
 * (`week:attachments-calls`, стеля = сума трьох відер): без нього виклик,
 * усі записи якого впали на вичерпане відро, не коштував би нічого, і
 * Free з одним вільним відром міг би ганяти модель без меж.
 *
 * Невдалий виклик моделі квоту не списує: Free і Pro отримують refund
 * тікета з кроку 1.
 *
 * Збій сховища: fail-open, як `assertAiQuota`, але з тим самим
 * circuit-breaker-ом (при відкритому 503 `AI_QUOTA_DB_DOWN`).
 */
import {
  toKyivISODate,
  weekStartKyiv,
  weeklyLimit,
  type AttachmentKind,
} from "@sergeant/shared";
import { env } from "../../env.js";
import { logger } from "../../obs/logger.js";
import {
  consumeQuota,
  isAiQuotaDisabled,
  isFounderUser,
  refundConsumed,
  subjectForUser,
  userWeeklyLimit,
  type ConsumedTicket,
} from "../chat/aiQuota.js";
import { aiQuotaCircuitBreaker } from "../chat/aiQuotaCircuitBreaker.js";
import { getWeeklyUsage, WEEKLY_METERS } from "../chat/aiQuotaWeekly.js";

export type AttachmentMeter = "finyk-vision" | "photo" | "attachments";

const METERS: readonly AttachmentMeter[] = [
  "finyk-vision",
  "photo",
  "attachments",
];

/** Чек іде у відро сканів Фініка, їжа у відро фото, решта в нове. */
export function meterForKind(kind: AttachmentKind): AttachmentMeter {
  if (kind === "receipt") return "finyk-vision";
  if (kind === "meal") return "photo";
  return "attachments";
}

export const PRO_DAILY_LIMIT = 60;
const PRO_DAILY_BUCKET = "day:attachments";

export type AttachmentsQuotaPlan =
  | { mode: "unlimited" }
  | { mode: "pro"; ticket: ConsumedTicket }
  | { mode: "free"; userId: string; ticket?: ConsumedTicket };

const FREE_CALLS_BUCKET = "week:attachments-calls";

export type PrecheckResult =
  | { ok: true; plan: AttachmentsQuotaPlan }
  | { ok: false; status: number; body: { error: string; code: string } };

const DB_DOWN: PrecheckResult = {
  ok: false,
  status: 503,
  body: {
    error: "Сховище квоти ШІ тимчасово недоступне. Спробуй пізніше.",
    code: "AI_QUOTA_DB_DOWN",
  },
};

function storeFailed(e: unknown): void {
  aiQuotaCircuitBreaker.recordFailure(e);
  logger.error({
    msg: "attachments_quota_store_failed",
    err: { message: (e as Error)?.message || String(e) },
  });
}

/**
 * `only`: виклик може дати лише цей тип (таблиця тренувань), тож Free
 * проходить, лише якщо лишилось саме в ньому.
 */
export async function precheckAttachmentsQuota(
  userId: string,
  only?: AttachmentMeter,
): Promise<PrecheckResult> {
  if (isAiQuotaDisabled() || isFounderUser(userId)) {
    return { ok: true, plan: { mode: "unlimited" } };
  }
  if (!env.DATABASE_URL) {
    logger.error({ msg: "attachments_quota_store_unavailable" });
    return { ok: true, plan: { mode: "unlimited" } };
  }
  if (!aiQuotaCircuitBreaker.isAllowing()) return DB_DOWN;

  const proOrFree = await userWeeklyLimit(userId, "ai.attachments");
  if (proOrFree === null) {
    const ticket: ConsumedTicket = {
      subject: subjectForUser(userId),
      day: toKyivISODate(),
      bucket: PRO_DAILY_BUCKET,
      cost: 1,
    };
    try {
      const r = await consumeQuota({ ...ticket, limit: PRO_DAILY_LIMIT });
      aiQuotaCircuitBreaker.recordSuccess();
      if (!r.ok) {
        return {
          ok: false,
          status: 429,
          body: {
            error:
              "Денний ліміт розпізнавання вкладень вичерпано. Спробуй завтра.",
            code: "AI_ATTACHMENTS_DAILY_QUOTA",
          },
        };
      }
      return { ok: true, plan: { mode: "pro", ticket } };
    } catch (e) {
      storeFailed(e);
      return aiQuotaCircuitBreaker.isAllowing()
        ? { ok: true, plan: { mode: "unlimited" } }
        : DB_DOWN;
    }
  }

  const exhausted: PrecheckResult = {
    ok: false,
    status: 429,
    body: {
      error: WEEKLY_METERS.attachments.error,
      code: WEEKLY_METERS.attachments.code,
    },
  };
  const freeLimit = (m: AttachmentMeter): number =>
    weeklyLimit("free", WEEKLY_METERS[m].feature) ?? 0;
  const used = await getWeeklyUsage(userId);
  const candidates = only ? [only] : METERS;
  if (!candidates.some((m) => used[m] < freeLimit(m))) return exhausted;

  const ticket: ConsumedTicket = {
    subject: subjectForUser(userId),
    day: weekStartKyiv(),
    bucket: FREE_CALLS_BUCKET,
    cost: 1,
  };
  try {
    const r = await consumeQuota({
      ...ticket,
      limit: METERS.reduce((sum, m) => sum + freeLimit(m), 0),
    });
    aiQuotaCircuitBreaker.recordSuccess();
    if (!r.ok) return exhausted;
    return { ok: true, plan: { mode: "free", userId, ticket } };
  } catch (e) {
    storeFailed(e);
    return aiQuotaCircuitBreaker.isAllowing()
      ? { ok: true, plan: { mode: "free", userId } }
      : DB_DOWN;
  }
}

/**
 * Списує по 1 з відра кожного знайденого типу. Повертає відра, з яких
 * списати не вдалось (вичерпані): записи цих типів ідуть без даних.
 */
export async function chargeAttachmentsQuota(
  plan: AttachmentsQuotaPlan,
  meters: ReadonlySet<AttachmentMeter>,
): Promise<Set<AttachmentMeter>> {
  const denied = new Set<AttachmentMeter>();
  if (plan.mode !== "free") return denied;
  for (const m of meters) {
    const limit = weeklyLimit("free", WEEKLY_METERS[m].feature) ?? 0;
    try {
      const r = await consumeQuota({
        subject: subjectForUser(plan.userId),
        day: weekStartKyiv(),
        bucket: WEEKLY_METERS[m].bucket,
        cost: 1,
        limit,
      });
      aiQuotaCircuitBreaker.recordSuccess();
      if (!r.ok) denied.add(m);
    } catch (e) {
      // Модель уже відпрацювала: збій лічильника не забирає результат.
      storeFailed(e);
    }
  }
  return denied;
}

/** Повертає тікет кроку 1 (денний Pro, тижневий виклик Free), якщо модель не відповіла. */
export async function refundAttachmentsPrecheck(
  plan: AttachmentsQuotaPlan,
): Promise<void> {
  if (plan.mode === "pro") await refundConsumed(plan.ticket);
  else if (plan.mode === "free" && plan.ticket) {
    await refundConsumed(plan.ticket);
  }
}

export function quotaCodeFor(meter: AttachmentMeter): string {
  return WEEKLY_METERS[meter].code;
}
