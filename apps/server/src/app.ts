import express from "express";
import type {
  Express,
  Handler,
  NextFunction,
  Request,
  Response,
} from "express";

import { pool } from "./db.js";
import { applyBodySizePolicy } from "./http/bodySizePolicy.js";
import { applyPreParseAuthGuard } from "./http/preParseAuthGuard.js";
import { clientIpMiddleware } from "./http/clientIp.js";
import {
  apiCorsMiddleware,
  apiHelmetMiddleware,
  cachingMiddleware,
  createCompressionMiddleware,
  errorHandler,
  requestIdMiddleware,
  requestLogMiddleware,
  requestTimeout,
  requireCsrfHeader,
  serverBuildIdMiddleware,
  traceMiddleware,
  withRequestContext,
} from "./http/index.js";
import { NotFoundError } from "./obs/errors.js";
import { httpLogger } from "./obs/logger.js";
import { registerRoutes } from "./routes/index.js";
import { createFrontendMiddleware } from "./routes/frontend.js";
import { attachSentryErrorHandler } from "./sentry.js";

const API_V1_PREFIX = "/api/v1";
const API_PREFIX = "/api";

/**
 * API versioning shim. Рівно один router зареєстрований на `/api/*` (див.
 * `registerRoutes`), але ми хочемо, щоб той самий роутер віддавав дзеркало
 * під `/api/v1/*` — це дає мобільним клієнтам явну версію, при цьому веб
 * (що ходить у `/api/*`) не ламається.
 *
 * Замість двох `app.use(router)` ми переписуємо `req.url` на канонічний
 * `/api/...` шлях ДО маршрутизації. `req.originalUrl` зберігає оригінальний
 * префікс, тому middleware, які читають `originalUrl` (напр. auth-метрики),
 * бачать факт версійного виклику — без додаткової логіки.
 */
function apiVersionRewrite(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const url = req.url;
  if (url === API_V1_PREFIX) {
    req.url = API_PREFIX;
  } else if (url.startsWith(`${API_V1_PREFIX}/`)) {
    req.url = API_PREFIX + url.slice(API_V1_PREFIX.length);
  }
  next();
}

interface CreateAppOptions {
  /**
   * If true, CSP is disabled and the built SPA from `distPath` is served by
   * this process (unified API + frontend on one port). Dormant since the
   * Replit deploy mode was removed (2026-06-08): `config.servesFrontend` is
   * always false, so nothing passes `true` at runtime.
   */
  servesFrontend?: boolean;
  /**
   * Absolute path to the Vite build output (the folder containing `index.html`).
   * Required when `servesFrontend=true`.
   */
  distPath?: string | null;
  /**
   * Forwarded to `app.set('trust proxy', …)`. Pass `undefined` to skip
   * (keeps Express defaults; no `app.set` call).
   *
   * **M2** Accepts the same union as `parseTrustProxy` returns:
   *   - `number` — hop count (1 for Railway, 2 for Cloudflare+Railway).
   *   - `string[]` — explicit CIDR/keyword allowlist.
   *   - `false` — disable XFF parsing entirely.
   *   - `undefined` — keep Express defaults (no `app.set` call).
   *
   * `true` is intentionally NOT accepted — it makes every `req.ip`
   * client-controlled. `parseTrustProxy` rejects it at boot.
   */
  trustProxy?: number | boolean | string[] | undefined;
}

interface FrontendMiddlewareBundle {
  assetsStatic: Handler;
  rootStatic: Handler;
  sendIndex: Handler;
}

/**
 * Construct a fully-wired Express application.
 *
 * This factory is environment-agnostic: it reads nothing from `process.env` and
 * does not call `app.listen()`. The caller (`server/index.ts`) is responsible
 * for bootstrapping Sentry, process-level handlers, and starting the HTTP
 * listener. Keeping `createApp` pure makes it trivial to smoke-test routes in
 * Vitest without spinning up a real server.
 *
 * Routing itself is delegated to `server/routes/` — per-domain routers are
 * mounted through `registerRoutes`. The order matters and is preserved there.
 */
export function createApp({
  servesFrontend = false,
  distPath = null,
  trustProxy = 1,
}: CreateAppOptions = {}): Express {
  const app = express();
  app.disable("x-powered-by");
  if (trustProxy !== undefined && trustProxy !== false) {
    app.set("trust proxy", trustProxy);
  }

  // rel-03: стерти підроблені клієнтом службові IP-заголовки й виставити
  // перевірений `x-sergeant-resolved-client-ip` ДО будь-яких споживачів
  // (Better Auth читає IP саме з нього, див. auth.ts `advanced.ipAddress`).
  app.use(clientIpMiddleware);
  app.use(requestIdMiddleware);
  app.use(withRequestContext);
  app.use(traceMiddleware);
  // Global request timeout - prevents zombie requests from consuming resources
  app.use(requestTimeout());
  // Response compression (gzip/br) - must be early in the chain
  app.use(createCompressionMiddleware());
  // pino-http: додає req.log (child logger) до кожного запиту. autoLogging
  // вимкнено — access-log генерується requestLogMiddleware (з метриками).
  app.use(httpLogger);
  app.use(requestLogMiddleware);
  // Rewrite /api/v1/* → /api/* ДО helmet/json-body/CORS: всі подальші
  // path-base-middleware (body-parsers на конкретних шляхах, `/api` CORS,
  // роутери) мусять бачити вже канонізований `req.url`.
  app.use(apiVersionRewrite);
  app.use(apiHelmetMiddleware({ servesFrontend }));
  // PR-21 (stack-pulse 2026-05): every response carries
  // `X-Server-Build-Id`, so the web SW can detect a deploy drift
  // (`client_build_id !== server_build_id`) and force-prompt-update
  // even without an active prompt-mode toast. Mounted after CORS
  // helmet but before route handlers so /api and SPA responses share
  // it; CORS Expose-Headers (`apps/server/src/http/apiCors.ts`) makes
  // it visible to cross-origin JS on Vercel.
  app.use(serverBuildIdMiddleware());

  // Global CORS for the whole /api surface. Individual handlers may re-set
  // headers (e.g. to widen allow-headers) — `setCorsHeaders` is idempotent.
  // AI-DANGER: стоїть ДО гейту сесії й парсерів тіла. Їхні відмови (413,
  // 400, 429) інакше йдуть без CORS-заголовків, і браузер з іншого домену
  // показує «Немає зʼєднання з мережею» замість справжньої причини.
  app.use("/api", apiCorsMiddleware());

  // Body-size policy: declarative table в `http/bodySizePolicy.ts` — єдине
  // джерело правди про per-route ліміти. ESLint-rule
  // `sergeant-design/no-inline-body-size-limit` блокує inline
  // `express.json({ limit })` поза тим файлом, щоб новий route випадково
  // не обійшов policy і не зламав specificity-order.
  // B28: на large-body роутах відсікаємо анонімів і флуд ДО читання тіла.
  applyPreParseAuthGuard(app);
  applyBodySizePolicy(app);

  // HTTP caching headers for API responses.
  // API endpoints carry user-specific or frequently-changing data, so we use
  // "no-store" policy to prevent caching by browsers or proxies.
  // Static assets served by the frontend middleware can use public caching.
  app.use("/api", cachingMiddleware({ policy: "no-store" }));

  // M10 — CSRF guard для state-changing запитів на `/api/*`.
  // Браузер не дасть cross-origin сторінці поставити non-simple header
  // `X-Requested-With` без preflight-у; preflight зупиняється на нашому
  // CORS allowlist (`apiCorsMiddleware()` вище) → SOP + CSRF guard.
  // Винятки і деталі — у `requireCsrfHeader.ts`. Mount-имо ПІСЛЯ CORS,
  // щоб OPTIONS-preflight встиг відповісти 200 до того, як ми спитаємо
  // про XRW header.
  // Карта: `docs/security/hardening/M10-csrf-token-check.md`.
  app.use("/api", requireCsrfHeader());

  registerRoutes(app, { pool });

  // ux-83: невідомий `/api/*` (і `/api/v1/*` після rewrite) — це JSON-404 з
  // тим самим конвертом `{error, message, code, requestId}`, що й решта API,
  // а не HTML-сторінка Express «Cannot GET …». Стоїть ПІСЛЯ всіх роутерів і
  // ДО SPA-fallback, тож `/api/*` ніколи не віддасть `index.html`. Probe-и
  // (`/health`, `/livez`, `/readyz`, `/metrics`) живуть поза `/api` і цього
  // не бачать.
  app.use(API_PREFIX, (_req: Request, _res: Response, next: NextFunction) => {
    next(new NotFoundError("Not found"));
  });

  if (servesFrontend && distPath) {
    const fe = createFrontendMiddleware({ distPath }) as
      Handler | FrontendMiddlewareBundle;
    if (typeof fe === "function") {
      // Express 5 / path-to-regexp v8: bare "*" is no longer a valid path.
      // A RegExp route matches every path including "/" (root-inclusive),
      // preserving the previous SPA-fallback catch-all behaviour.
      app.get(/.*/, fe);
    } else {
      app.use("/assets", fe.assetsStatic);
      app.use(fe.rootStatic);
      app.get(/.*/, fe.sendIndex);
    }
  }

  // Sentry's error handler must run before ours so it can capture stack traces
  // before we translate the error into a JSON body. Both are no-ops without
  // `SENTRY_DSN`, so this is safe in local dev.
  attachSentryErrorHandler(app);
  app.use(errorHandler);

  return app;
}
