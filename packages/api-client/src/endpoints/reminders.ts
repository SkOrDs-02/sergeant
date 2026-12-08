import {
  ChatReminderCancelResponseSchema,
  ChatReminderCreateResponseSchema,
  ChatReminderCreateSchema,
  ChatReminderListResponseSchema,
  z,
} from "@sergeant/shared";
import type { HttpClient } from "../httpClient";
import type { RequestOptions } from "../types";

/**
 * `POST/GET/DELETE /api/reminders` — одноразові нагадування з чату (пуш у
 * заданий момент). Таблиця `chat_reminders`, міграція 182.
 *
 * Форми запитів і відповідей це `z.infer<>` канонічних схем з
 * `@sergeant/shared` (`packages/shared/src/schemas/reminders.ts`): сервер
 * `.parse()`-ить кожну відповідь тими самими схемами перед `res.json()`
 * (AGENTS.md Hard Rule #3), тож руками тут нічого не редекларується.
 *
 * Consumer contract:
 * `packages/api-client/src/__tests__/contracts/reminders.contract.test.ts`.
 */
export const ChatReminderCreateRequestSchema = ChatReminderCreateSchema;
export const ChatReminderCreateResponseBodySchema =
  ChatReminderCreateResponseSchema;
export const ChatReminderListResponseBodySchema =
  ChatReminderListResponseSchema;
export const ChatReminderCancelResponseBodySchema =
  ChatReminderCancelResponseSchema;

export type ChatReminderCreateRequest = z.infer<
  typeof ChatReminderCreateRequestSchema
>;
export type {
  ChatReminderCancelResponse,
  ChatReminderCreateResponse,
  ChatReminderDto,
  ChatReminderListResponse,
  ChatReminderStatus,
} from "@sergeant/shared";

import type {
  ChatReminderCancelResponse,
  ChatReminderCreateResponse,
  ChatReminderListResponse,
  ChatReminderStatus,
} from "@sergeant/shared";

export interface RemindersEndpoints {
  /**
   * `POST /api/reminders` — створити одноразове нагадування.
   * `due_at` — ISO-8601 СТРОГО з поясом (`Z` або `+02:00`): без пояса
   * сервер не вгадує межу доби людини (ADR-0078) і відповідає `400`.
   *
   * `push_ready: false` означає «збережено, але в людини немає жодної
   * push-підписки»: чат мусить сказати це чесно.
   *
   * Помилки: `400 VALIDATION` (порожній чи задовгий `body`, поганий формат,
   * минуле з допуском 60 с, далі 365 днів), `409 REMINDER_LIMIT` (50
   * активних), `401`, `429`.
   */
  create: (
    body: ChatReminderCreateRequest,
    opts?: Pick<RequestOptions, "signal">,
  ) => Promise<ChatReminderCreateResponse>;
  /**
   * `GET /api/reminders?status=` — нагадування людини за зростанням
   * `due_at`, до 200. Без `status` сервер віддає усі статуси.
   */
  list: (
    query?: { status?: ChatReminderStatus },
    opts?: Pick<RequestOptions, "signal">,
  ) => Promise<ChatReminderListResponse>;
  /**
   * `DELETE /api/reminders/:id` — скасувати нагадування. Ідемпотентно:
   * повтор повертає те саме скасоване нагадування. `404` — чуже чи
   * неіснуюче; `409 REMINDER_ALREADY_SENT` — пуш уже пішов.
   */
  cancel: (
    id: string,
    opts?: Pick<RequestOptions, "signal">,
  ) => Promise<ChatReminderCancelResponse>;
}

export function createRemindersEndpoints(http: HttpClient): RemindersEndpoints {
  return {
    create: async (body, { signal } = {}) => {
      const raw = await http.post<unknown>("/api/reminders", body, { signal });
      return ChatReminderCreateResponseBodySchema.parse(raw);
    },
    list: async (query = {}, { signal } = {}) => {
      const raw = await http.get<unknown>("/api/reminders", {
        query: { status: query.status },
        signal,
      });
      return ChatReminderListResponseBodySchema.parse(raw);
    },
    cancel: async (id, { signal } = {}) => {
      const raw = await http.del<unknown>(
        `/api/reminders/${encodeURIComponent(id)}`,
        undefined,
        { signal },
      );
      return ChatReminderCancelResponseBodySchema.parse(raw);
    },
  };
}
