/**
 * Status: Active
 *
 * Серверний гейт «дані про здоровʼя → LLM» (GDPR Art. 9(2)(a)).
 *
 * AI-CONTEXT: рішення власника 2026-09-29 — ВУЗЬКИЙ гейт. Фізрук і Харчування
 * лишаються відкритими (дані локальні), але тренування, вага, самопочуття,
 * калорії, записи про їжу й фото страв потрапляють у модель та `ai_memories`
 * лише за збереженої `healthDataConsent`. Джерело правди — рядок
 * `user_preferences` на сервері; клієнтський стан тільки для UX. Це
 * скасовує рішення 2026-09-14 («ефемерна відповідь у чаті лишається
 * доступною всім») — воно лишало згоду без юридичної сили
 * (`2026-08-05-external-critique-surface.md` § 1.4).
 *
 * Fail-closed: відсутній рядок, `false`, `null` і збій БД однаково означають
 * «згоди немає» (`hasHealthDataConsent` + `catch` нижче).
 */

import type { NextFunction, Request, Response } from "express";
import {
  HEALTH_CONSENT_REQUIRED_CODE,
  HEALTH_CONSENT_REQUIRED_MESSAGE,
} from "@sergeant/shared";
import { pool } from "../db.js";
import { hasHealthDataConsent } from "../modules/ai-memory/consent.js";
import { ForbiddenError } from "../obs/errors.js";
import { logger } from "../obs/logger.js";

type WithSessionUser = Request & { user?: { id: string } };

/**
 * Чи дав користувач згоду на дані про здоровʼя. Без `userId` (сесії немає) і
 * при збої БД — `false`.
 */
export async function resolveHealthConsent(
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) return false;
  try {
    return await hasHealthDataConsent(pool, userId);
  } catch (err) {
    logger.warn({
      msg: "health_consent_check_failed",
      err: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Middleware для ендпоінтів, чиє ЯДРО — дані про здоровʼя (фото їжі, КБЖВ-цілі).
 * Стоїть ПІСЛЯ `requireSession()` і ПЕРЕД `requireAiQuota()`: людина, якій
 * треба дати згоду, не повинна платити за це квотою.
 *
 * Відповідь — 403 із `code: HEALTH_CONSENT_REQUIRED` і текстом-дією, який
 * web показує як запит згоди, а не як «доступ заборонено».
 *
 * `appliesTo` — коли ендпоінт лише ІНОДІ несе health (напр. рецепти з
 * `preferences.goal`): повернути `false`, і запит проходить без перевірки.
 */
export function requireHealthConsent(
  appliesTo: (req: Request) => boolean = () => true,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, _res, next) => {
    if (!appliesTo(req)) {
      next();
      return;
    }
    void resolveHealthConsent((req as WithSessionUser).user?.id).then(
      (granted) => {
        if (granted) {
          next();
          return;
        }
        next(
          new ForbiddenError(HEALTH_CONSENT_REQUIRED_MESSAGE, {
            code: HEALTH_CONSENT_REQUIRED_CODE,
          }),
        );
      },
    );
  };
}

/**
 * Для ендпоінтів, де health лежить у необовʼязкових полях, а ядро фічі
 * кулінарне: `preferences.goal` («схуднути / набрати») у рецептах і тижневому
 * плані та `targets` (денні цілі калорій і БЖВ) у тижневому плані. Блокувати
 * їх заради цього означало б зламати кулінарну фічу; тож без згоди поля мовчки
 * прибираються з тіла, а хендлер бере свій дефолт (`balanced`, без цілей):
 * рецепти й план працюють, лише без підлаштування під ціль.
 *
 * AI-DANGER: `targets` це ті самі калорії, за які `day-plan` відповідає 403
 * (`requireHealthConsent` у `routes/nutrition.ts`). Тижневий план отримав їх
 * пізніше за гейт (D4), і до 2026-12-15 вони йшли в модель без згоди. Додаєш
 * у тіло цих ендпоінтів нове поле про здоровʼя: допиши його сюди.
 *
 * `preferences.exclude` (що виключити, зокрема алергени) тут НЕ прибирається:
 * мовчки викинути алерген із запиту небезпечніше, ніж передати його моделі.
 */
export function scrubHealthFieldsWithoutConsent(): (
  req: Request,
  res: Response,
  next: NextFunction,
) => void {
  return (req, _res, next) => {
    const body = req.body as
      | { preferences?: Record<string, unknown> | null; targets?: unknown }
      | undefined;
    const prefs =
      body?.preferences && typeof body.preferences === "object"
        ? body.preferences
        : null;
    const hasGoal = prefs !== null && "goal" in prefs;
    const hasTargets = body?.targets != null;
    if (!body || (!hasGoal && !hasTargets)) {
      next();
      return;
    }
    void resolveHealthConsent((req as WithSessionUser).user?.id).then(
      (granted) => {
        if (!granted) {
          if (hasGoal && prefs) delete prefs["goal"];
          if (hasTargets) delete body.targets;
        }
        next();
      },
    );
  };
}
