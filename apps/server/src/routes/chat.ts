import { Router, type Request, type RequestHandler } from "express";
import {
  rateLimitExpress,
  requireAiQuota,
  requireChatUpstreamKey,
  requireSession,
  setModule,
} from "../http/index.js";
import chatHandler from "../modules/chat/chat.js";
import { claimRoundTripTicket } from "../modules/chat/chatRoundTripTicket.js";
import chatUsageHandler from "../modules/chat/usage.js";
import recognizeAttachmentsHandler, {
  attachmentsEnabled,
} from "../modules/attachments/recognize.js";
import attachmentTableHandler from "../modules/attachments/table.js";
import { requireHealthConsent } from "../lib/healthConsent.js";
import { AppError } from "../obs/errors.js";

export function createChatRouter(): Router {
  const r = Router();
  const chatRateLimit = rateLimitExpress({
    key: "api:chat",
    limit: 60,
    windowMs: 60_000,
    cost: () => 10,
    sustained: { limit: 20, windowMs: 5 * 60_000 },
  });
  r.get(
    "/api/chat/usage",
    setModule("chat"),
    requireSession(),
    chatUsageHandler,
  );
  const attachmentsRateLimit = rateLimitExpress({
    key: "chat:attachments",
    limit: 10,
    windowMs: 60_000,
    failMode: "closed",
  });
  const attachmentsKillSwitch: RequestHandler = (_req, _res, next) => {
    if (attachmentsEnabled()) {
      next();
      return;
    }
    next(
      new AppError("Вкладення тимчасово недоступні.", {
        status: 503,
        code: "ATTACHMENTS_DISABLED",
      }),
    );
  };
  // Вкладення чату (спека `docs/work/specs/hubchat-attachments.md`).
  // Порядок: сесія → per-user ліміт → вимикач → згода на дані про здоровʼя
  // (тип відомий лише після моделі, тож згода потрібна завжди і до квоти) →
  // хендлер, який сам перевіряє й списує квоту за типами записів.
  r.post(
    "/api/chat/attachments/recognize",
    setModule("chat"),
    requireSession(),
    attachmentsRateLimit,
    attachmentsKillSwitch,
    requireHealthConsent(),
    recognizeAttachmentsHandler,
  );
  // Таблиці тренувань (крок 5c): ті самі гейти й те саме відро ліміту.
  r.post(
    "/api/chat/attachments/table",
    setModule("chat"),
    requireSession(),
    attachmentsRateLimit,
    attachmentsKillSwitch,
    requireHealthConsent(),
    attachmentTableHandler,
  );
  r.post(
    "/api/chat",
    setModule("chat"),
    // Чат витрачає Anthropic-ключ власника, тому це per-user фіча, не
    // публічний proxy (той самий аргумент, що в `transcribe.ts`). Без сесії
    // квота падала на `ip:<addr>`, а IPv6-клієнт має під підпискою цілу /64 —
    // денний ліміт переставав бути лімітом. Знахідка A1,
    // `docs/work/specs/audits/ai-abuse-2026-08-05.md`.
    //
    // requireSession() йде ПЕРЕД rateLimitExpress навмисно (знахідка B31,
    // `docs/work/specs/audits/ai-testing-2026-08-25.md`): `rateLimitSubject`
    // (`http/rateLimit.ts`) читає `req.user.id` і фолбечиться на
    // `ip:<addr>` лише коли сесії немає. Якщо лімітер стоїть ДО
    // requireSession, `req.user` завжди unset у момент перевірки — кожен
    // запит бакетиться по IP, а не по юзеру, і застереження нижче про
    // «30 стрімів/хв на юзера» перестає бути правдою: насправді ліміт був
    // per-IP, тож NAT/офіс/VPN-клієнти ділили один бакет.
    requireSession(),
    // Chat — Anthropic streaming SSE: ~30s end-to-end and ~50KB of tokens
    // per response. A naive 30-rpm bucket lets a single user fire 30 of
    // those per minute, which is ~15 minutes of upstream model time and
    // ~1.5MB of egress in 60 seconds. The cost-multiplier (cost: 10) makes
    // each accepted chat-stream consume 10 tokens from a 60-token bucket,
    // landing the effective cap at 6 streams per minute — this stays as the
    // BURST allowance (unchanged) while leaving future cheap GETs on the
    // same key free to coexist (none today, but the `api:chat` key is
    // reserved for the chat surface). See `RateLimitOptions.cost` for the
    // rationale. This is now genuinely a per-user bucket (`u:<id>`), not
    // per-IP — see the ordering note above.
    //
    // AI-3 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`) —
    // the burst bucket ALONE forced a choice between "generous enough for a
    // quick back-and-forth" and "tight enough over several minutes": at
    // 6/min flat, a normal conversation (question, follow-up, action, undo)
    // hit the 7th message inside ~80s of ordinary use. `sustained` adds a
    // SECOND, same-subject, longer-window cap (raw request count, cost=1 —
    // not the burst bucket's AI-stream-weighted units) so the burst stays
    // roomy while the multi-minute horizon stays bounded: ≈20 requests per
    // 5 minutes is STRICTER than the old flat 6/min-forever rate (30/5min
    // in the steady state), so the abuse ceiling over that horizon did not
    // weaken — see `RateLimitOptions.sustained` for the composition model.
    //
    // Продовження ходу з квитком (синтез після інструмента) лімітом не
    // рахується: людина бачить один хід, а не два запити (рішення власника
    // 2026-12-08, живий QA чату). Межу тримає одноразовий квиток, який
    // гаситься тут же, синхронно з рішенням обійти ліміт: паралельні запити з
    // одним квитком обходять ліміт лише один раз (`claimRoundTripTicket`).
    // `requireAiQuota` нижче читає погашений раунд з `req`, а не гасить знову.
    (req, res, next) => {
      const userId = (req as Request & { user?: { id?: unknown } }).user?.id;
      if (typeof userId === "string" && claimRoundTripTicket(req, userId)) {
        next();
        return;
      }
      void chatRateLimit(req, res, next);
    },
    // Ключ ТОГО транспорту, яким піде запит: під шлюзом Anthropic-ключ не
    // потрібен і не використовується (`pickTransport` бере
    // `OPENROUTER_API_KEY`). Див. докстрінг `requireChatUpstreamKey`.
    requireChatUpstreamKey(),
    // Єдиний роут, що видає і приймає round-trip-квиток (AI-5, sec-03).
    requireAiQuota("ai", {
      allowRoundTripTicket: true,
      allowPresetBudget: true,
    }),
    chatHandler,
  );
  return r;
}
