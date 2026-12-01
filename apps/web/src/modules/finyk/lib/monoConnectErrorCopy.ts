/**
 * Копія помилки `POST /api/mono/connect` (витягнуто з `useMonobankWebhook`
 * разом із поясненнями, щоб хук не перетнув ліміт 600 рядків).
 *
 * PR-32 (UX-roast 2026-Q2 / C7): токен, який відхилив Mono (HTTP 401), це
 * помилка копіювання чи строку дії, яку людина виправить сама; усе інше
 * (офлайн, таймаут, 5xx, DNS) це звʼязок, який правка токена не лікує.
 *
 * Два РІЗНИХ 401 приходять на цей шлях: наш власний session-gate (анонім не
 * має сесії) і `MONO_TOKEN_INVALID` від Mono. Без розрізнення анонім із
 * бездоганним токеном читав «Mono відхилив токен» і йшов перегенеровувати
 * справний токен.
 *
 * 403 означає, що сервер відповів, тож це НЕ мережа. Найчастіше це
 * `EMAIL_VERIFICATION_REQUIRED` від `requireVerifiedEmail()` (аудит
 * 2026-10-01, ux-06): така людина читала «Перевір зʼєднання» і марно
 * перегенеровувала токен. Це не помилка токена, тож іде в `error`, а не в
 * `authError` з банером «Токен потребує оновлення». Інші 403 (напр. акаунт
 * у процесі видалення) несуть власний людський текст сервера.
 */
import { isApiError } from "@shared/api";
import { messages } from "@shared/i18n/uk";

export type MonoConnectErrorCopy =
  | { target: "authError"; message: string }
  | { target: "error"; message: string };

export function monoConnectErrorCopy(e: unknown): MonoConnectErrorCopy {
  const copy = messages.finyk.monoConnectErrors;
  if (isApiError(e) && e.kind === "http" && e.status === 401) {
    const code =
      e.body && typeof e.body === "object"
        ? (e.body as { code?: unknown }).code
        : undefined;
    return {
      target: "authError",
      message:
        code === "MONO_TOKEN_INVALID"
          ? copy.tokenRejected
          : copy.accountRequired,
    };
  }
  if (isApiError(e) && e.kind === "http" && e.status === 403) {
    const body =
      e.body && typeof e.body === "object"
        ? (e.body as { code?: unknown; error?: unknown })
        : undefined;
    if (body?.code === "EMAIL_VERIFICATION_REQUIRED") {
      return { target: "error", message: copy.emailVerificationRequired };
    }
    if (typeof body?.error === "string" && body.error.trim()) {
      return { target: "error", message: body.error };
    }
    return { target: "error", message: copy.forbidden };
  }
  return { target: "error", message: copy.networkUnavailable };
}
