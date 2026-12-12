import {
  Router,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import {
  rateLimitExpress,
  requireFreshSession,
  requireSession,
  requireVerifiedEmail,
  setModule,
} from "../http/index.js";
import {
  connectHandler,
  disconnectHandler,
  syncStateHandler,
} from "../modules/mono/connection.js";
import { deleteDataHandler } from "../modules/mono/dataDeletion.js";
import {
  accountsHandler,
  jarsHandler,
  transactionsHandler,
} from "../modules/mono/read.js";
import {
  backfillHandler,
  backfillProgressHandler,
} from "../modules/mono/backfill.js";
import {
  extractWebhookSecret,
  webhookHandler,
} from "../modules/mono/webhook.js";
import { webhookSecretHash } from "../modules/mono/crypto.js";

/**
 * Ключ rate-limit бакета вебхука: хеш секрету, а не сам секрет (Hard Rule #21:
 * секрет не потрапляє ні в Redis-ключі, ні в метрики, ні в логи). Без секрету
 * повертаємо `undefined`: лімітер тоді падає на per-IP subject.
 */
function webhookRateLimitSubject(req: Request): string | undefined {
  const { secret } = extractWebhookSecret(req);
  if (!secret) return undefined;
  return `wh:${webhookSecretHash(secret).slice(0, 32)}`;
}

/**
 * Стеля вебхука: 600/хв на секрет (на ОДНОГО користувача).
 *
 * Реальний сплеск одного користувача (кілька операцій поспіль плюс ретраї) це
 * десятки подій на хвилину, тож 600 це ~10x запасу: стеля лише проти
 * зациклення і зловживання, а не обмеження нормального потоку.
 *
 * Чому стеля така висока, а 429 тут небезпечний: за публічною документацією
 * Monobank не-200 відповідь ретраїться через 60 і 600 с, а після третьої
 * невдалої спроби вебхук ВИМИКАЄТЬСЯ, і користувач тихо перестає отримувати
 * операції, доки не підключить банк заново. Тобто 429 для вебхука це не
 * «повтор пізніше», а ризик втратити інтеграцію. (Це з пам'яті публічної
 * документації, у репо не звірялось; сусідній коментар у webhook.ts каже те
 * саме.) Тому ліміт залишається, але з великим запасом.
 *
 * Per-IP ліміт тут неможливий: Monobank шле події ВСІХ користувачів зі
 * спільних IP, тож IP-бакет вибив би легітимних користувачів скопом. Єдиний
 * придатний ключ це секрет у шляху (див. `webhookRateLimitSubject`). Бакет
 * перевіряється ДО пошуку секрету в БД, тож випадкові секрети не б'ють по базі.
 */
const monoWebhookLimiter = rateLimitExpress({
  key: "api:mono:webhook",
  limit: 600,
  windowMs: 60_000,
  subject: webhookRateLimitSubject,
});

/**
 * Сесійні роути: `requireSession()` стоїть ДО лімітера (per-user бакет, спільний
 * для всіх вкладок і пристроїв користувача).
 *
 * Розрахунок для читання історії (`transactions`): веб гортає до 50 сторінок
 * по 200 операцій окремими запитами, тренд тягне 11 місяців на кожне
 * монтування Аналітики й кожного тренду категорії, історія готівки тягнеться
 * від дати створення, а поточний місяць перечитується на фокус вікна.
 * Звичайний сценарій дає ~90 запитів за хвилину без перефокусів, а на 429 веб
 * ретраїть з першої сторінки. Тому стеля `transactions` 900/хв, `accounts`
 * 300/хв, `sync-state` 180/хв: це захист від зациклення і зловживання, а не
 * обмеження нормальної роботи. Мутації (connect/disconnect/backfill) лишаються
 * тісними: вони б'ють по банку.
 */
const monoLimit = (name: string, limit: number) =>
  rateLimitExpress({ key: `api:mono:${name}`, limit, windowMs: 60_000 });

/**
 * Роутер для webhook-based Monobank інтеграції (Track A).
 *
 * Webhook endpoint монтується БЕЗ session auth — це публічний endpoint, куди
 * Monobank надсилає delivery. Авторизація — через секрет у path-param
 * `:secret` (це єдиний транспорт, який вміє Monobank `/personal/webhook` —
 * лише `webHookUrl`, без custom-headers). Header-варіант
 * `X-Mono-Webhook-Secret` — defense-in-depth для майбутнього edge-proxy, що
 * перекладе secret з path у header до нашого лог-пайплайну. Деталі та
 * residual risk — C1 `docs/security/hardening/C1-mono-webhook-secret-in-url.md`.
 *
 * Обидва маршрути ведуть у один і той самий handler — `webhookHandler`
 * вибирає секрет з header-а (якщо є) або з path-param-у. Header виграє при
 * колізії, тож edge-rewrite зміг би перехопити транспорт без server-change.
 *
 * Решта endpoints — під `requireSession()`; `connect` / `disconnect` — під
 * `requireFreshSession()` (сесія перевіряється в БД, в обхід 5-хвилинного
 * cookie-кешу): підʼєднати чужий банк або відʼєднати свій зі вкраденої
 * сесії має перестати працювати в момент її відкликання, а не за 5 хв.
 */
/**
 * Валідаційний пінг Monobank для `webHookUrl`.
 *
 * Документація `POST /personal/webhook`: на вказану адресу Monobank спершу
 * надсилає GET, і сервер має відповісти СТРОГО HTTP 200 — інакше реєстрація
 * вебхука не активується. Без цього обробника GET давав Express-404
 * (прод `servesFrontend=false`, SPA-fallback не рятує) — аудит rel-24.
 *
 * Свідомо БЕЗ перевірки секрету й БЕЗ побічних ефектів (жодного звернення
 * до БД, метрик чи логування): у момент реєстрації (`connection.ts`) хеш
 * секрету ще не збережено — `INSERT mono_connection` іде вже після
 * успішної реєстрації, тож lookup тут завжди давав би «секрет невідомий».
 * Секрет із шляху не читається взагалі (`req.params` не торкаємось), тому
 * в лог він потрапити не може; access-лог (`requestLog.ts`) пише
 * `route.path` (`/api/mono/webhook/:secret`), а не сирий URL (Hard Rule #21).
 * Нічого не розкриваємо: однакове `200` для будь-якого значення.
 *
 * HEAD Express віддає цьому ж обробнику сам (немає окремого `r.head`).
 */
function webhookUrlValidationHandler(_req: Request, res: Response): void {
  res.set("Cache-Control", "no-store");
  res.status(200).type("text/plain").send("ok");
}

/**
 * Доменні хендлери, що їх можна підмінити в тестах поведінки лімітерів
 * (`mono-webhook.rateLimit.test.ts`): ін'єкція замість `vi.mock` кожного
 * модуля. У проді завжди `defaultHandlers`.
 */
export interface MonoRouteHandlers {
  connectHandler: RequestHandler;
  disconnectHandler: RequestHandler;
  syncStateHandler: RequestHandler;
  accountsHandler: RequestHandler;
  jarsHandler: RequestHandler;
  transactionsHandler: RequestHandler;
  backfillHandler: RequestHandler;
  backfillProgressHandler: RequestHandler;
  webhookHandler: RequestHandler;
}

const defaultHandlers: MonoRouteHandlers = {
  connectHandler,
  disconnectHandler,
  syncStateHandler,
  accountsHandler,
  jarsHandler,
  transactionsHandler,
  backfillHandler,
  backfillProgressHandler,
  webhookHandler,
};

export function createMonoWebhookRouter(
  overrides: Partial<MonoRouteHandlers> = {},
): Router {
  const h: MonoRouteHandlers = { ...defaultHandlers, ...overrides };
  const r = Router();

  r.use("/api/mono/connect", setModule("finyk"));
  r.use("/api/mono/disconnect", setModule("finyk"));
  r.use("/api/mono/data", setModule("finyk"));
  r.use("/api/mono/sync-state", setModule("finyk"));
  r.use("/api/mono/accounts", setModule("finyk"));
  r.use("/api/mono/jars", setModule("finyk"));
  r.use("/api/mono/transactions", setModule("finyk"));
  r.use("/api/mono/backfill", setModule("finyk"));
  r.use("/api/mono/backfill-progress", setModule("finyk"));

  // Webhook — публічний, без auth.
  //
  // Header-only маршрут реєструється першим, щоб `POST /api/mono/webhook` без
  // path-secret (edge-rewrite кейс) потрапляв сюди, а не у 404. Monobank
  // реально бʼє у path-варіант нижче.
  r.post("/api/mono/webhook", monoWebhookLimiter, h.webhookHandler);
  r.post("/api/mono/webhook/:secret", monoWebhookLimiter, h.webhookHandler);

  // GET (і HEAD) — валідація URL самим Monobank, див. обробник вище.
  r.get("/api/mono/webhook", webhookUrlValidationHandler);
  r.get("/api/mono/webhook/:secret", webhookUrlValidationHandler);

  // Session-protected endpoints.
  //
  // H6-контекст: `/api/mono/connect` МАЄ гейтитися на `email_verified=true`
  // через `requireVerifiedEmail()` — без цього атакувальник, що зареєстрував
  // squat-акаунт на чужий email, підʼєднав би свій Mono-token і дав жертві
  // картину "хтось бачить мої транзакції" (плюс шифрований token у БД на
  // чужому user_id). `/api/mono/disconnect`, accounts, transactions,
  // backfill навмисно НЕ гейтнуті: вони не створюють нових прав, лише
  // дають подивитись/відключити вже підʼєднане; disconnect — anti-lock-in.
  //
  // Гейт повернуто 2026-09-16. Беточний виняток тримався на тому, що
  // доставка верифікаційних листів не працювала — тоді гейт не закривав би
  // діру, а перетворював підключення банку на глухий кут для всіх нових.
  // Передумова відпала з двох боків: `betterAuthEnv.ts` тепер ВІДМОВЛЯЄТЬСЯ
  // стартувати прод без `RESEND_API_KEY` (знахідка 17 глобального QA
  // 2026-08-04), а `RESEND_FROM` і верифікований домен налаштовані —
  // підтверджено власником. Тобто «поки листи не працюють» більше не
  // описує реальність.
  //
  // Порядок ланцюга важливий: `requireFreshSession()` → `requireVerifiedEmail()`
  // → handler. Перевірка email стоїть ДО `connectHandler`, щоб відсіяти
  // запит раніше за його побічні ефекти (fetch client-info у Mono,
  // шифрування токена) — саме заради цього H6 і зроблено middleware, а не
  // inline-перевіркою.
  r.post(
    "/api/mono/connect",
    requireFreshSession(),
    requireVerifiedEmail(),
    monoLimit("connect", 10),
    h.connectHandler,
  );
  r.post(
    "/api/mono/disconnect",
    requireFreshSession(),
    monoLimit("disconnect", 10),
    h.disconnectHandler,
  );
  // Видалення збереженої банківської історії: деструктивна явна дія людини.
  // `requireFreshSession` це НЕ «свіжа автентифікація»: він лише обходить
  // 5-хвилинний cookie-кеш (`getFreshSessionUser`, auth.ts), тож відкликана
  // сесія відсікається одразу. Давність входу чи пароль він не перевіряє: з
  // живою вкраденою сесією видалення пройде. Без `requireVerifiedEmail`
  // (видалення своїх даних не створює прав, як і disconnect).
  r.delete(
    "/api/mono/data",
    requireFreshSession(),
    monoLimit("data-delete", 5),
    deleteDataHandler,
  );
  r.get(
    "/api/mono/sync-state",
    requireSession(),
    monoLimit("sync-state", 180),
    h.syncStateHandler,
  );
  r.get(
    "/api/mono/accounts",
    requireSession(),
    monoLimit("accounts", 300),
    h.accountsHandler,
  );
  r.get(
    "/api/mono/jars",
    requireSession(),
    monoLimit("jars", 60),
    h.jarsHandler,
  );
  r.get(
    "/api/mono/transactions",
    requireSession(),
    monoLimit("transactions", 900),
    h.transactionsHandler,
  );
  r.post(
    "/api/mono/backfill",
    requireSession(),
    monoLimit("backfill", 6),
    h.backfillHandler,
  );
  r.get(
    "/api/mono/backfill-progress",
    requireSession(),
    monoLimit("backfill-progress", 120),
    h.backfillProgressHandler,
  );

  return r;
}
