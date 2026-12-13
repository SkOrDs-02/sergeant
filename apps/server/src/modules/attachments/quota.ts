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
 * Невдалий виклик моделі квоту не списує: Free на кроці 1 нічого не
 * списував, Pro отримує refund свого денного тікета.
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
  | { mode: "free"; userId: string };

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

export async function precheckAttachmentsQuota(
  userId: string,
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

  const used = await getWeeklyUsage(userId);
  const anyLeft = METERS.some(
    (m) => used[m] < (weeklyLimit("free", WEEKLY_METERS[m].feature) ?? 0),
  );
  if (!anyLeft) {
    return {
      ok: false,
      status: 429,
      body: {
        error: WEEKLY_METERS.attachments.error,
        code: WEEKLY_METERS.attachments.code,
      },
    };
  }
  return { ok: true, plan: { mode: "free", userId } };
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

/** Повертає денний тікет Pro, якщо виклик моделі не вдався. */
export async function refundAttachmentsPrecheck(
  plan: AttachmentsQuotaPlan,
): Promise<void> {
  if (plan.mode === "pro") await refundConsumed(plan.ticket);
}

export function quotaCodeFor(meter: AttachmentMeter): string {
  return WEEKLY_METERS[meter].code;
}
