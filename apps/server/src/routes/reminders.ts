import { Router } from "express";
import type { Request, Response } from "express";
import {
  ChatReminderCancelResponseSchema,
  ChatReminderCreateResponseSchema,
  ChatReminderCreateSchema,
  ChatReminderListQuerySchema,
  ChatReminderListResponseSchema,
} from "@sergeant/shared";
import pool from "../db.js";
import {
  parseBody,
  parseQuery,
  rateLimitExpress,
  requireSession,
  setModule,
} from "../http/index.js";
import {
  cancelChatReminder,
  createChatReminder,
  listChatReminders,
} from "../modules/reminders/chatReminders.js";
import { logger } from "../obs/logger.js";

type WithUser = Request & { user: { id: string } };

/**
 * `/api/reminders` - одноразові нагадування з чату (пуш у заданий момент).
 *
 * Гейт у стилі `routes/push.ts`: pre-auth IP-бакет -> `requireSession()` ->
 * per-user бакет. Створення має ще вужчий ліміт (антиспам); ліміт активних
 * нагадувань (50) стереже сам `createChatReminder`.
 *
 * Hard Rule #21: `body` нагадування в лог не йде, лише id.
 */
export function createRemindersRouter(): Router {
  const r = Router();
  r.use("/api/reminders", setModule("reminders"));

  const preAuthIp = rateLimitExpress({
    key: "api:reminders:ip",
    limit: 150,
    windowMs: 60_000,
  });
  const perUser = rateLimitExpress({
    key: "api:reminders",
    limit: 60,
    windowMs: 60_000,
  });
  const createLimit = rateLimitExpress({
    key: "api:reminders:create",
    limit: 20,
    windowMs: 60_000,
  });

  r.post(
    "/api/reminders",
    preAuthIp,
    requireSession(),
    perUser,
    createLimit,
    async (req: Request, res: Response) => {
      const userId = (req as WithUser).user.id;
      const input = parseBody(ChatReminderCreateSchema, req);
      const { reminder, pushReady } = await createChatReminder(pool, {
        userId,
        body: input.body,
        dueAt: new Date(input.due_at),
      });
      logger.info({
        msg: "chat_reminder_created",
        reminderId: reminder.id,
        pushReady,
      });
      res.json(
        ChatReminderCreateResponseSchema.parse({
          reminder,
          push_ready: pushReady,
        }),
      );
    },
  );

  r.get(
    "/api/reminders",
    preAuthIp,
    requireSession(),
    perUser,
    async (req: Request, res: Response) => {
      const userId = (req as WithUser).user.id;
      const { status } = parseQuery(ChatReminderListQuerySchema, req);
      const reminders = await listChatReminders(pool, userId, status);
      res.json(ChatReminderListResponseSchema.parse({ reminders }));
    },
  );

  r.delete(
    "/api/reminders/:id",
    preAuthIp,
    requireSession(),
    perUser,
    async (req: Request, res: Response) => {
      const userId = (req as WithUser).user.id;
      const reminder = await cancelChatReminder(
        pool,
        userId,
        String(req.params["id"] ?? ""),
      );
      logger.info({
        msg: "chat_reminder_cancelled",
        reminderId: reminder.id,
      });
      res.json(ChatReminderCancelResponseSchema.parse({ reminder }));
    },
  );

  return r;
}
