/**
 * Operational error hierarchy. Все, що кидається з handler-ів при очікуваних
 * сценаріях (bad input, not found, rate-limit) має бути підкласом `AppError`,
 * тоді `errorHandler` віддасть клієнту стабільний 4xx + `code` і залогує
 * подію на рівні `warn` (не `error`, бо це не баг — це очікувана поведінка).
 *
 * Все інше (undefined is not a function, DB ECONNREFUSED тощо) — це
 * programmer error: 500 + `error` + Sentry.
 */
import { safeProviderErrorText } from "../lib/providerErrorText.js";

export interface AppErrorOptions {
  status?: number | undefined;
  code?: string | undefined;
  cause?: unknown;
}

/**
 * Бренд через глобальний реєстр символів: `instanceof` хибить, коли модуль
 * `errors.ts` завантажено двічі (vi.resetModules, дубль пакета в бандлі), і
 * тоді operational `AppError` у `errorHandler` виглядав би programmer-помилкою:
 * 5xx замість свого `code` отримав би `INTERNAL` (sec-39).
 */
const APP_ERROR_BRAND: unique symbol = Symbol.for("sergeant.AppError");

export class AppError extends Error {
  status: number;
  code: string;
  override cause?: unknown;
  readonly [APP_ERROR_BRAND] = true;

  constructor(message: string, opts: AppErrorOptions = {}) {
    super(message);
    this.name = "AppError";
    this.status = opts.status ?? 500;
    this.code = opts.code ?? "INTERNAL";
    if (opts.cause !== undefined) this.cause = opts.cause;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, opts: AppErrorOptions = {}) {
    super(message, { status: 400, code: "VALIDATION", ...opts });
    this.name = "ValidationError";
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string = "Unauthorized", opts: AppErrorOptions = {}) {
    super(message, { status: 401, code: "UNAUTHORIZED", ...opts });
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = "Forbidden", opts: AppErrorOptions = {}) {
    super(message, { status: 403, code: "FORBIDDEN", ...opts });
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends AppError {
  constructor(message: string = "Not found", opts: AppErrorOptions = {}) {
    super(message, { status: 404, code: "NOT_FOUND", ...opts });
    this.name = "NotFoundError";
  }
}

export class RateLimitError extends AppError {
  constructor(
    message: string = "Rate limit exceeded",
    opts: AppErrorOptions = {},
  ) {
    super(message, { status: 429, code: "RATE_LIMIT", ...opts });
    this.name = "RateLimitError";
  }
}

export class ExternalServiceError extends AppError {
  constructor(message: string, opts: AppErrorOptions = {}) {
    super(message, { status: 502, code: "EXTERNAL_SERVICE", ...opts });
    this.name = "ExternalServiceError";
  }
}

export function isOperationalError(err: unknown): err is AppError {
  if (err instanceof AppError) return true;
  return (
    !!err &&
    typeof err === "object" &&
    (err as { [APP_ERROR_BRAND]?: unknown })[APP_ERROR_BRAND] === true
  );
}

/**
 * Безпечна обгортка над ExternalServiceError для помилок AI-провайдера.
 * Клієнт отримує нейтральне UA-повідомлення — без сирого тексту помилки,
 * requestId чи деталей провайдера. Справжня причина записується в `cause`
 * і потрапляє у лог через `errorHandler → serializeError`.
 *
 * Використовуй замість прямого `new ExternalServiceError(data.error.message, …)`
 * у всіх місцях, де обробляється відповідь Anthropic / OpenRouter.
 */
export function makeAiProviderError(opts: {
  rawProviderMessage: string | undefined | null;
  status: number | undefined;
}): ExternalServiceError {
  // Ніколи не пробрасываем upstream-статус як власний: Anthropic-401
  // (невалідний ключ на НАШОМУ боці) доходив до клієнта як HTTP 401, і UI
  // показував залогіненому користувачу «Доступ заборонено» (аудит
  // 2026-08-04, знахідка 6). Семантика для клієнта: 429 → 503 (перевантажений
  // провайдер, спробуй пізніше), усе інше — 502 Bad Gateway.
  const status = opts.status === 429 ? 503 : 502;
  // Текст провайдера може цитувати запит людини, а `cause` їде в лог:
  // клас А і стеля довжини (аудит 2026-12-15, M14).
  const providerMessage = opts.rawProviderMessage
    ? safeProviderErrorText(opts.rawProviderMessage)
    : "(no message)";
  const err = new ExternalServiceError(
    "Сержант тимчасово недоступний. Спробуй пізніше.",
    {
      status,
      code: "ANTHROPIC_ERROR",
      // `message` у cause — навмисно: pino приклеює `String(cause)` до
      // повідомлення помилки, і без message виходило «…: [object Object]».
      cause: {
        message: `anthropic upstream ${opts.status ?? "?"}: ${providerMessage}`,
        rawProviderMessage: providerMessage,
        upstreamStatus: opts.status,
      },
    },
  );
  return err;
}
