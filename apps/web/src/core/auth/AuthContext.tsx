import { isNetworkFailureMessage, rateLimitCopy } from "./rateLimitCopy";
import {
  createContext,
  useContext,
  useCallback,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useUser, apiQueryKeys } from "@sergeant/api-client/react";
import type { User } from "@sergeant/shared";
import {
  signIn,
  signUp,
  signOut,
  requestPasswordReset as requestPasswordResetApi,
} from "./authClient";
import { identifyPostHogUser, resetPostHog } from "../observability/posthog";
import { swClearCaches, swSetActiveUser } from "../app/swControl";
import { useSwControllerResync } from "./useSwControllerResync";
import { logger } from "@shared/lib";
import {
  navigateToSignIn,
  runLogoutHooks,
  type LogoutOptions,
} from "./logoutBeforeNavigate";
import { buildIdentifyTraits } from "../observability/identifyTraits";
import { trackEvent, ANALYTICS_EVENTS } from "../observability/analytics";
import { billingKeys } from "@shared/lib/api/queryKeys";
import {
  deviceOwnerIsUser,
  reconcileChatOwnerOnAuthChange,
} from "../hub/hubChatOwner";
import { clearPersistedQueryCache } from "@shared/lib/api/queryClientPersister";
import { checkLogoutLoss } from "./logoutLossCheck";
import { useUnsyncedLossPrompt } from "./useUnsyncedLossPrompt";
import {
  discardAnonymousLeftoversOnLogout,
  inspectAnonymousLeftoversOnLogout,
  type AnonymousLeftovers,
} from "../durability/anonymousLeftoversOnLogout";
import { teardownLocalStateAfterSessionLoss } from "./sessionLossTeardown";
import { broadcastSessionEnded } from "./sessionBroadcast";
import { clearHubQuickStatsSnapshots } from "./hubQuickStatsSnapshots";
import { useCrossTabSessionEnd } from "./useCrossTabSessionEnd";
import { releasePushSubscriptionOnLogout } from "./releasePushOnLogout";
import * as pendingSignOut from "./pendingSignOut";
import {
  clearSessionExpired,
  markSessionExpired,
} from "./sessionExpiredMarker";
import { usePendingSignOutRetry } from "./usePendingSignOutRetry";
import { useResetSyncSessionOnSignIn } from "./useResetSyncSessionOnSignIn";
import {
  classifyMeFailure,
  clearOfflineAuthMarkers,
  holdsOfflineMode,
  isMeOutage,
  makeOfflineUser,
  noteMeOk,
  notePendingDeletion,
  meOutagePollMs,
  readPendingDeletionMarker,
  resolveOfflineOwnerId,
  retryMe,
} from "./offlineIdentity";
// AI-DANGER: саме `uk.core`. Цей файл — eager-поверхня, і повний каталог
// тягне з собою десять модульних файлів плюс en-копію: до цієї правки
// саме ВІН лишався останнім eager-ребром до `uk.ts`, уже після того, як
// решту вісім поверхонь перевели (шлях тут ВІДНОСНИЙ, тож перший скан по
// `@shared/i18n` його не побачив — грепай і те, і те).
//
// Окремо: `apps/web/AGENTS.md` документує, що правка імпортів саме в цьому
// файлі перекроює eager-чанки й здатна дати БІЛИЙ ЕКРАН на буті, якого не
// бачать ні typecheck, ні юніти. Змінюєш тут імпорт — перевіряй буту на
// prod-білді, а не лише сьютом.
import { coreMessages as messages } from "@shared/i18n/uk.core";
import {
  safeReadStringSS,
  safeWriteSS,
  safeRemoveSS,
  webKVStore,
} from "@shared/lib/storage/storage";

// Діалог «є незбережені записи» — лише за потреби, поза eager-чанком
// (`apps/web/AGENTS.md § Bundle budget`). Власний файл без `@sergeant/shared`.
const UnsyncedLossDialog = lazy(() => import("./UnsyncedLossDialog"));

/**
 * AI-DANGER: цей файл сидить у eager-графі найближче до analytics, і
 * НОВИЙ import `@sergeant/shared` саме звідси перекроює чанки так, що
 * analytics-модуль стартує з ще не ініціалізованими константами:
 * `Cannot read properties of undefined (reading 'SIGNUP_COMPLETED')`,
 * білий екран на бутi (browser-QA 2026-08-06). Типи (`import type`)
 * безпечні — вони стираються; ламає саме runtime-значення, і однаково
 * як статичним імпортом, так і `await import(...)` усередині `logout`.
 *
 * Тому ключ тут — літерал, а не `STORAGE_KEYS.SYNC_ORIGIN_DEVICE_ID`.
 * Синхрон із реєстром тримає `AuthContext.originDeviceKey.test.ts`.
 * Потрібне ще одне значення зі `@sergeant/shared`? Або продублюй так
 * само з pin-тестом, або спершу перевір буту у браузері на prod-білді —
 * typecheck і юніти цю поломку не бачать.
 */
const SYNC_ORIGIN_DEVICE_ID_KEY = "sync_origin_device_id_v1";

// WF-60 OAuth signup attribution — `signIn.social` full-page-redirects to the
// provider, so `loginWithGoogle`/`loginWithApple` never resolve on success and
// can't fire `SIGNUP_COMPLETED` themselves (see their JSDoc). We stash which
// provider button was pressed in sessionStorage right before the redirect —
// together with the timestamp of that redirect — then resolve signup-vs-login
// after the callback lands back on `/`: Better Auth stamps `createdAt` once, at
// row insert, so an account created no earlier than the redirect we just made
// is by definition an account this redirect created, while a repeat login's
// `createdAt` predates it by however long the account has existed. The flag is
// read-once (removed unconditionally) so a login that merely follows an
// earlier abandoned signup attempt can't misfire on a later real login.
const PENDING_OAUTH_PROVIDER_KEY = "sergeant.auth.pendingOAuthProvider";

// The account counts as created *by this redirect* if its `createdAt` is not
// older than the moment we left for the provider. Anchoring to the redirect
// start rather than to `Date.now()` keeps slow flows honest — 2FA, account
// chooser or a distracted user can stretch an OAuth round-trip well past any
// fixed "recent enough" window, and a missed signup here is exactly the
// undercount this whole fix exists to remove.
//
// The tolerance absorbs client/server clock skew only: `createdAt` is stamped
// by the server, the redirect timestamp by the browser. It is deliberately not
// a "recency" budget — widening it does not make a stale login look fresh,
// because a repeat login's account is older by days, not minutes.
const OAUTH_CLOCK_SKEW_TOLERANCE_MS = 10 * 60 * 1000;

function markPendingOAuthProvider(provider: "google" | "apple"): void {
  safeWriteSS(PENDING_OAUTH_PROVIDER_KEY, `${provider}:${Date.now()}`);
}

function consumePendingOAuthSignup(createdAt: string | null): void {
  const raw = safeReadStringSS(PENDING_OAUTH_PROVIDER_KEY);
  safeRemoveSS(PENDING_OAUTH_PROVIDER_KEY);
  if (!raw) return;

  const sep = raw.lastIndexOf(":");
  const provider = sep === -1 ? raw : raw.slice(0, sep);
  if (provider !== "google" && provider !== "apple") return;

  // Pre-timestamp flags (written by an older build still in a live tab) fall
  // back to "now" so an in-flight upgrade degrades to the previous behaviour
  // instead of dropping the event outright.
  const startedAtMs = sep === -1 ? Date.now() : Number(raw.slice(sep + 1));
  if (!Number.isFinite(startedAtMs)) return;

  if (!createdAt) return;
  const createdAtMs = new Date(createdAt).getTime();
  if (Number.isNaN(createdAtMs)) return;

  if (createdAtMs < startedAtMs - OAUTH_CLOCK_SKEW_TOLERANCE_MS) return;
  trackEvent(ANALYTICS_EVENTS.SIGNUP_COMPLETED, { method: provider });
}

/**
 * AuthContext — єдине джерело правди «хто я» для веб-додатку.
 *
 * Дані про поточного користувача тягнемо через `useUser()` з
 * `@sergeant/api-client/react` (`GET /api/v1/me` + runtime-валідація
 * `MeResponseSchema`). Better Auth лишається тільки як actions-layer
 * (`signIn.email`, `signUp.email`, `signOut`, `requestPasswordReset`) — після
 * кожної дії інвалідуємо `apiQueryKeys.me.current()`, щоб наступний
 * рендер побачив свіжий профіль.
 */

/**
 * Стани ідентичності.
 *
 *  - `loading` — особистість ще невідома: `me` у польоті АБО `me` тимчасово
 *    недоступний на пристрої, що має власника-користувача (див.
 *    `serverUnavailable`). Нічого не стираємо і не перемикаємо на анонімну
 *    партицію.
 *  - `authenticated` — `me` віддав користувача.
 *  - `unauthenticated` — сервер сказав, що сесії немає (401), або анонімний
 *    пристрій, якому нічого утримувати.
 *  - `pending_deletion` — сесія жива, але акаунт у 30-денному вікні видалення
 *    (403 `account_pending_deletion`). Користувача ми не знаємо, тож це НЕ
 *    `authenticated`, але й НЕ вихід: див. `pendingDeletion`.
 */
export type AuthStatus =
  "loading" | "authenticated" | "unauthenticated" | "pending_deletion";

/** Дані з тіла 403 `account_pending_deletion`. */
export interface PendingDeletionInfo {
  /** ISO-дата остаточного видалення; `null`, якщо тіло її не віддало. */
  scheduledPurgeAt: string | null;
}

/**
 * Translate auth errors to Ukrainian. Приймає або рядок (для catch-гілок,
 * де ми вже маємо тільки `err.message`), або частковий error-обʼєкт
 * (`{ code, message, error?, status? }`) — тоді мапимо насамперед за
 * Better Auth `code`, бо це стабільний контракт, на відміну від
 * англійських `message`, які регулярно ламали мапер (наприклад,
 * `/invalid email/i` фальш-метчив `"Invalid email or password"`, і юзер
 * з неправильним паролем бачив «Неправильний формат email.»). Поле `error`
 * читаємо як fallback — наш серверний error-handler і rate-limiter
 * пишуть саме його, а не `message`, тож без цієї гілки 429/5xx
 * приходили б у фронт як `undefined` і ловилися зовнішнім fallback-ом.
 */
export type AuthErrorLike = {
  code?: string | null | undefined;
  message?: string | null | undefined;
  error?: string | null | undefined;
  status?: number | null | undefined;
  statusText?: string | null | undefined;
};

// AI-CONTEXT: error-code switch — every branch must round-trip the Better Auth
// `code`/`status` pair to a user-facing Ukrainian message. A typo in any case
// arm silently surfaces the English fallback or the raw vendor string.
export function translateAuthError(
  raw: AuthErrorLike | string | null | undefined,
  fallback: string,
): string {
  if (!raw) return fallback;
  if (typeof raw === "string") return translateByMessage(raw, fallback);

  const code = typeof raw.code === "string" ? raw.code : "";
  const status = typeof raw.status === "number" ? raw.status : 0;
  const message =
    (typeof raw.message === "string" && raw.message) ||
    (typeof raw.error === "string" && raw.error) ||
    "";

  // Status / serverний код мають пріоритет над англійським `message` —
  // 429 від нашого rate-limiter-а й 5xx від errorHandler-а не несуть
  // Better Auth-ового коду, тільки `code: "RATE_LIMIT" | "INTERNAL"`.
  if (status === 429 || code.startsWith("RATE_LIMIT"))
    return rateLimitCopy(message);
  if (status >= 500 || code === "INTERNAL") return messages.auth.serverDown;

  // Better Auth canonical error-codes — стабільніше за parsing message.
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "USER_NOT_FOUND":
    case "CREDENTIAL_ACCOUNT_NOT_FOUND":
      return messages.auth.invalidEmailOrPassword;
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return messages.auth.userAlreadyExists;
    case "INVALID_EMAIL":
      return messages.auth.invalidEmail;
    case "INVALID_PASSWORD":
      return messages.auth.invalidPassword;
    case "PASSWORD_TOO_SHORT":
      return messages.auth.passwordTooShort;
    case "PASSWORD_TOO_LONG":
      return messages.auth.passwordTooLong;
    case "EMAIL_NOT_VERIFIED":
      return messages.auth.emailNotVerified;
    case "PROVIDER_NOT_FOUND":
      return messages.auth.providerNotFound;
    case "FAILED_TO_CREATE_SESSION":
    case "FAILED_TO_CREATE_USER":
      return messages.auth.sessionFailure;
    case "INVALID_TOKEN":
    case "TOKEN_EXPIRED":
      return messages.auth.invalidToken;
  }

  return translateByMessage(message, fallback);
}

function translateByMessage(message: string, fallback: string): string {
  if (!message) return fallback;
  if (isNetworkFailureMessage(message)) return messages.errors.generic.network;
  // Better Auth повертає невалідний / прострочений reset-link як
  // `code: "INVALID_TOKEN"` + `message: "Invalid token"` (англ.).
  // На випадок, коли code не доїхав, ловимо message-level patern,
  // щоб не лишити англомовну "Invalid token" у UI.
  if (/^invalid token$/i.test(message)) return messages.auth.invalidToken;
  // Перевіряти specific-перед-generic: `"Invalid email or password"`
  // містить підрядок `"Invalid email"`, тож загальна гілка
  // `/invalid email/i` фальш-метчила wrong-password як «Неправильний формат
  // email.». Тримаємо composite-патерн вище і використовуємо межу слова
  // у вузькій гілці.
  if (/user already exists/i.test(message))
    return messages.auth.userAlreadyExists;
  if (/invalid email or password/i.test(message))
    return messages.auth.invalidEmailOrPassword;
  if (/password too short/i.test(message))
    return messages.auth.passwordTooShort;
  if (/password too long/i.test(message)) return messages.auth.passwordTooLong;
  if (/^invalid email\b/i.test(message)) return messages.auth.invalidEmail;
  if (/invalid password/i.test(message)) return messages.auth.invalidPassword;
  return message || fallback;
}

/**
 * Витягує `{message, status, ...}` з невідомого `err` із catch-блоку, не
 * втрачаючи додаткових полів (`status`/`code`/`error`), які могли потрапити
 * до Error-обʼєкта (наприклад, з `BetterFetchError`). Повертає `null`
 * замість `{}`, щоб `translateAuthError` повернув свій fallback.
 */
function asAuthErrorLike(err: unknown): AuthErrorLike | null {
  if (err == null) return null;
  if (typeof err === "string") return { message: err };
  if (typeof err !== "object") return null;
  const e = err as Record<string, unknown>;
  return {
    message: typeof e["message"] === "string" ? e["message"] : null,
    error: typeof e["error"] === "string" ? e["error"] : null,
    code: typeof e["code"] === "string" ? e["code"] : null,
    status: typeof e["status"] === "number" ? e["status"] : null,
    statusText: typeof e["statusText"] === "string" ? e["statusText"] : null,
  };
}

interface AuthContextValue {
  user: User | null;
  /**
   * `true`, поки особистість невідома: `me` у польоті або (див.
   * `serverUnavailable`) сервер не відповів на пристрої з власником-
   * користувачем. НЕ дорівнює «сервер недоступний» — для цього є прапорець.
   */
  isLoading: boolean;
  status: AuthStatus;
  /**
   * `me` не відповів (5xx, 429, битий JSON, таймаут; мережа лише тоді, коли
   * офлайн-режим недоступний, див. `offlineIdentity`), а пристрій належить
   * залогіненому користувачу: `status` лишається `loading`, нічого не
   * стирається, `me` перезапитується з відступом. Анонімному пристрою тримати
   * нічого, тож там прапорець `false`, а `status` — `unauthenticated`.
   *
   * Споживач ОБОВʼЯЗКОВО гейтить застосунок: `user` тут `null`, тож
   * `useLocalUserId` дає `null` (записи модулів губляться), а App Lock не
   * знаходить PIN власника. `RootLayout` показує `AuthUnavailableScreen`.
   */
  serverUnavailable: boolean;
  /**
   * Офлайн холодний старт: `me` упав мережевою помилкою, а особистість узято
   * зі штампа власника (`offlineIdentity.ts`). `status` тоді `authenticated`,
   * але `user` мінімальний: відомий лише `id`, `email`/`name`/`image`/
   * `createdAt` дорівнюють `null`, `emailVerified` дорівнює `false`. Екрани
   * профілю мусять дивитись на цей прапорець, а не показувати ці поля як
   * правду. Знімається першою живою відповіддю `me`.
   */
  offlineIdentity: boolean;
  /**
   * Акаунт у вікні видалення (403 `account_pending_deletion` на `me`);
   * `null` в усіх інших станах. Живить `usePendingDeletion` і екран
   * відновлення.
   */
  pendingDeletion: PendingDeletionInfo | null;
  authError: string | null;
  setAuthError: (msg: string | null) => void;
  login: (email: string, password: string) => Promise<boolean>;
  loginWithGoogle: () => Promise<boolean>;
  loginWithApple: () => Promise<boolean>;
  /**
   * `true` — акаунт створено і сесія вже є; `"check-email"` — сервер сесії
   * не видав (sec-46: межа `EMAIL_VERIFICATION_REQUIRED_FROM`), і та сама
   * відповідь приходить і для нової, і для зайнятої адреси, тож далі лише
   * «перевір пошту»; `false` — помилка (текст в `authError`).
   */
  register: (
    email: string,
    password: string,
    name: string,
  ) => Promise<boolean | "check-email">;
  /**
   * Вихід із акаунта з повним локальним teardown (включно зі стиранням
   * локальної SQLite).
   *
   * Перед стиранням завжди намагається доставити чергу синхронізації, а якщо
   * щось лишилось (pending + dead_letter + не-benign rejected поточного
   * користувача) — САМ питає людину діалогом провайдера. Це робить `logout()`,
   * а не викликач, для БУДЬ-ЯКОГО викликача (Профіль, палітра команд, екран
   * видалення акаунта): запобіжник, який кожен екран мусить підключати
   * окремо, помирає (так і було з `purgeSyncOpOutboxForUser`, а потім із
   * `confirmUnsyncedLoss`, якого палітра й `PendingDeletionScreen` не
   * передавали — аудит 2026-10-01, `data-19`).
   *
   * Повертає `true`, якщо вихід виконано, і `false`, якщо людина обрала
   * «Залишитись» (нічого не стерто, сесія жива) — викликач у цьому випадку
   * не показує тост виходу і не редіректить.
   *
   * `skipUnsyncedLossPrompt` — лише для двох шляхів, де питання вже
   * неактуальне: `SessionsSection` питає ДО відкликання сесії (після нього
   * пуш усе одно впаде 401), а видалення акаунта нищить дані свідомо й теж
   * іде з уже вбитою сесією.
   *
   * `beforeNavigate` — асинхронний хук, який `logout()` виконує ПІСЛЯ точки
   * неповернення (сесія вбита, UI у signed-out) і ДО фінальної навігації на
   * `SIGN_IN_PATH`. Навігація вивантажує документ: IndexedDB-транзакція, яку
   * викликач запустив ПІСЛЯ повернення з `logout()`, переривається разом із
   * ним. Тож усе, що мусить вціліти після виходу (стирання PIN-креденшела
   * замка, `sec-12`), робиться тут. Збій чи завис хука вихід не блокує
   * (best-effort під таймаутом).
   */
  logout: (options?: LogoutOptions) => Promise<boolean>;
  requestPasswordReset: (email: string) => Promise<boolean>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const queryClient = useQueryClient();

  // Остання помилка `me` + скільки їх було підряд. Окремий стан, бо RQ
  // скидає `error` у `null`, щойно стартує повторний fetch запиту без даних
  // (`status` знову `pending`), і без цього «недоступно» та «акаунт у вікні
  // видалення» блимали б «loading» на кожному циклі перезапиту. Оновлюється
  // прямо в рендері (шаблон «adjusting state on render» з доків React).
  const [meFailure, setMeFailure] = useState<{
    error: unknown;
    count: number;
    /** Збій тримає офлайн-режим, див. `holdsOfflineMode`. */
    offline: boolean;
  } | null>(null);
  const failure = useMemo(
    () => (meFailure ? classifyMeFailure(meFailure.error) : null),
    [meFailure],
  );

  const meQuery = useUser({
    // 401 від `/api/v1/me` для анонімного візитера — нормальний стан, а не
    // «справжня» помилка: ми лишаємо `user = null` і рендеримо sign-in
    // surface. Тому 401/403 не ретраїмо і не завалюємо UI спінером. Інші
    // збої (5xx, 429, мережа, битий JSON) ретраїмо й далі перезапитуємо,
    // поки сервер не відповість: див. `classifyMeFailure`.
    retry: retryMe,
    refetchInterval:
      isMeOutage(failure?.kind) && meFailure
        ? meOutagePollMs(meFailure.count)
        : false,
  });

  // `signedOut` — явний маркер «сесію завершено цим табом», який має
  // пріоритет над кешем `me`.
  //
  // AI-DANGER: не заміняй його на «просто почистити кеш». `queryClient.clear()`
  // прибирає запис `me` зі сховища, але НЕ повідомляє вже змонтований
  // `useUser`-observer — той і далі віддає останню успішну відповідь. Через це
  // після виходу застосунок лишався «залогіненим»: хедер вітав попереднього
  // юзера, вкладка «Профіль» показувала його email, а редирект на `/sign-in`
  // відскакував назад на хаб, бо `renderStandaloneRoute` бачив непорожній
  // `user` (browser QA 2026-08-05, F-008). Прапорець робить перехід у
  // signed-out незалежним від внутрішньої механіки React Query.
  //
  // `sec-07`: стартує `true`, якщо минулий вихід не дійшов до сервера (маркер
  // у `pendingSignOut.ts`). Тоді серверна сесія ще жива, `/api/v1/me` віддасть
  // 200 (можливо зі SW-кешу), але цей пристрій уже «вийшов»: доки повтор
  // sign-out не вдався, status = unauthenticated незалежно від відповіді `me`.
  // Знімає прапор лише вхід (`login`/`register` → `setSignedOut(false)`).
  const [signedOut, setSignedOut] = useState(pendingSignOut.hasPendingSignOut);
  usePendingSignOutRetry();

  // Під `signedOut` помилку `me` не запамʼятовуємо, а запамʼятовану скидаємо:
  // вона належить попередній сесії, і наступний вхід (іншим акаунтом) не має
  // на мить бачити її блокер «акаунт видаляється».
  if (signedOut) {
    if (meFailure) setMeFailure(null);
  } else if (meQuery.error && meQuery.error !== meFailure?.error) {
    setMeFailure({
      error: meQuery.error,
      count: (meFailure?.count ?? 0) + 1,
      offline: holdsOfflineMode(meQuery.error, meFailure?.offline),
    });
  } else if (meQuery.data && !meQuery.error && meFailure) {
    // `!error`: після успіху refetch, що впав, має і `data`, і `error`;
    // скидання тут і запис вище ганяли б рендер по колу.
    setMeFailure(null);
  }

  // Офлайн холодний старт (`docs/work/specs/offline-cold-start.md`): `me`
  // упав без відповіді, а пристрій належить користувачу, який вийшов не сам і
  // мав живу `me` не пізніше 7 діб тому. Особистість береться зі штампа, і
  // застосунок відкривається з локальних даних власника.
  //
  // Офлайн-режим тримається до вирішальної відповіді (200, 401, 403). Якщо
  // перезапит посеред нього дає 5xx чи битий JSON (деплой бекенду, captive
  // portal), блокер «Сервер недоступний» забрав би застосунок з-під людини, а
  // `useLocalUserId` став би `null` посеред запису.
  const offlineFailure =
    !signedOut && !meQuery.data && (meFailure?.offline ?? false);
  const offlineOwnerId = offlineFailure ? resolveOfflineOwnerId() : null;
  const offlineIdentity = offlineOwnerId !== null;
  const offlineUser = useMemo(
    () => (offlineOwnerId ? makeOfflineUser(offlineOwnerId) : null),
    [offlineOwnerId],
  );
  const user = signedOut ? null : (meQuery.data?.user ?? offlineUser);

  // 403 `account_pending_deletion`: сесія є, акаунт у черзі на видалення.
  // Офлайн про це каже маркер останньої 403 (з датою): записи у вікні сервер
  // однаково не прийме, тож замість застосунку екран відновлення.
  // Примітив-залежності, щоб обʼєкт не міняв посилання на кожному рендері.
  const offlinePurgeAt = offlineFailure ? readPendingDeletionMarker() : null;
  const isPendingDeletion =
    !signedOut &&
    !meQuery.data &&
    (failure?.kind === "pending-deletion" || Boolean(offlinePurgeAt));
  const pendingPurgeAt =
    failure?.kind === "pending-deletion"
      ? failure.scheduledPurgeAt
      : offlinePurgeAt || null;
  const pendingDeletion = useMemo<PendingDeletionInfo | null>(
    () => (isPendingDeletion ? { scheduledPurgeAt: pendingPurgeAt } : null),
    [isPendingDeletion, pendingPurgeAt],
  );

  // Мітки для офлайн холодного старту (`offlineIdentity.ts`): остання
  // успішна `me` і вікно видалення. 401 знімає обидві.
  const failureKind = failure?.kind ?? null;
  const meOkAt = meQuery.data?.user ? meQuery.dataUpdatedAt : 0;
  useEffect(() => {
    if (signedOut) return;
    if (failureKind === "signed-out") clearOfflineAuthMarkers();
    else if (failureKind === "pending-deletion")
      notePendingDeletion(pendingPurgeAt);
    else if (failureKind === null && meOkAt > 0) noteMeOk(meOkAt);
  }, [signedOut, failureKind, pendingPurgeAt, meOkAt]);

  // Збій `me` (не 401/403): особистість невідома, а не «вийшов». На пристрої з
  // власником-користувачем тримаємо її відкритою (див. `serverUnavailable`).
  const outage =
    !signedOut && !user && !isPendingDeletion && isMeOutage(failure?.kind);
  const serverUnavailable = outage && deviceOwnerIsUser();

  // AI-DANGER: саме `isPending`, а не `isLoading`. У React Query v5
  // `isLoading === isPending && isFetching`, тож існує вікно, де запит уже
  // не «loading» (fetch ще не стартував), але `data` ще немає. У ньому
  // `user` порожній, `status` стає `unauthenticated`, і застосунок робить
  // висновок «людина вийшла», хоча сесія жива.
  //
  // Видимий симптом: deep-link на `/?tab=profile` зривало на `/` у 4
  // прогонах із 6 — bounce-ефект у `core/app/useAppEffects.ts` спрацьовував
  // у цьому вікні й переписував URL (browser-QA 2026-09-02). Це той самий
  // клас, що й фікс #2935, тільки гейт `authLoading` там закривав лише
  // частину вікна.
  //
  // `isPending` = «даних ще немає» — рівно та умова, за якої не можна
  // стверджувати «не залогінений». Збій `me` (не 401/403) НЕ осідає в
  // `unauthenticated` на пристрої з власником-користувачем:
  // `serverUnavailable` тримає `loading`, поки сервер не відповість. На
  // анонімному пристрої «недоступно» лишається `unauthenticated` БЕЗ
  // миготіння на кожному перезапиті (`outage` липкий, на відміну від
  // `isPending`).
  const isLoading =
    !signedOut &&
    !user &&
    !pendingDeletion &&
    (serverUnavailable || (meQuery.isPending && !outage));
  const status: AuthStatus = isLoading
    ? "loading"
    : user
      ? "authenticated"
      : pendingDeletion
        ? "pending_deletion"
        : "unauthenticated";
  // `sec-18`: «сесії немає» з анонімного періоду не має пережити вхід.
  // Офлайн-ідентичність не вхід: спостереження «сесії немає» не скидаємо.
  useResetSyncSessionOnSignIn(offlineIdentity ? "loading" : status);

  // F12 privacy: історія HubChat лежить у плоских LS-ключах — при зміні
  // identity на цьому пристрої (logout, інший акаунт, протухла сесія)
  // її треба стерти, інакше наступний юзер читає чужі розмови. Ефект на
  // resolved identity ловить і UI-logout, і cookie-switch після reload.
  // Той самий сигнал чистить і quick-stats хаб-карток — вони теж плоскі
  // й показували числа попереднього акаунта поряд із новим імʼям
  // (браузерна верифікація 2026-08-06/07); модуль перезапише їх при
  // першому власному рендері.
  //
  // Identity-wipe (follow-up тієї ж верифікації): коли попередня
  // identity на пристрої була ІНШИМ залогіненим користувачем, мʼякої
  // чистки замало — module-фіди попередника живуть у React-Query кеші
  // (памʼять) та в persisted-снапшоті на диску (keyed by build-id, не
  // user-id), а module-scope singleton-и (booted-прапорці reader-ів,
  // dualwrite prev-снапшоти) тримають стан старої SQLite-партиції.
  // Тому: clear() → purge снапшота → повний reload у свіжу партицію.
  // `anon → user` навмисно НЕ тригерить teardown — інакше
  // anonymous-data migration не встигла б перенести локальні чернетки
  // в акаунт. UI-logout сюди теж не потрапляє: `logout()` стампить
  // owner ще до `setSignedOut`, і ефект бачить identity незмінною.
  //
  // `pending_deletion` теж не рішення про identity: сесія жива, але хто це,
  // `me` не каже (403 без профілю). Звести власника до `null` тут означало б
  // стерти кеш і перезавантажити людину, яка зараз натисне «Відновити акаунт».
  useEffect(() => {
    if (status === "loading" || status === "pending_deletion") return;
    const { changed, prevOwnerWasUser } = reconcileChatOwnerOnAuthChange(
      user?.id ?? null,
    );
    if (!changed) return;
    clearHubQuickStatsSnapshots();
    if (!prevOwnerWasUser) return;
    queryClient.clear();
    // priv-02: user→anon (401: сесія протухла/відкликана) і user→user —
    // той самий локальний teardown, що й у `logout()`, ДО reload. Сюди не
    // дійти з `loading` (5xx/мережа) і `pending_deletion`: ефект вище
    // виходить рано. SQLite-партицію не стираємо — див. AI-DANGER у
    // `teardownLocalStateAfterSessionLoss`.
    void teardownLocalStateAfterSessionLoss()
      .then(() => clearPersistedQueryCache())
      .catch((err) => {
        logger.warn(
          "[auth.identityWipe] persisted RQ snapshot purge failed",
          err,
        );
      })
      .finally(() => {
        // sec-18: user → anon — це втрата сесії, а не вибір людини. Маркер
        // ПІСЛЯ teardown (він би його не зачепив, але порядок чесніший) і ДО
        // reload: після нього оболонка веде на повторний вхід, а не на
        // анонімний хаб. user → user (інший акаунт) маркера не потребує.
        if (!user?.id) markSessionExpired();
        // priv-02: решта вкладок цього браузера теж не мусять далі показувати
        // дані попередньої сесії.
        broadcastSessionEnded();
        window.location.reload();
      });
  }, [status, user?.id, queryClient]);

  // sec-18: живий вхід знімає маркер «сесія завершилась»: повторний вхід
  // відбувся (email, соцвхід після редиректу, відновлена сесія).
  useEffect(() => {
    if (status === "authenticated" && !offlineIdentity) clearSessionExpired();
  }, [status, offlineIdentity]);

  // priv-02: сесію завершила ІНША вкладка — див. `useCrossTabSessionEnd`.
  useCrossTabSessionEnd(Boolean(user), queryClient, setSignedOut);

  const [authError, setAuthError] = useState<string | null>(null);

  const invalidateMe = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: apiQueryKeys.me.current() }),
        // Tier is user-scoped: without this a `billing/status` snapshot
        // cached just before the session change (or its 401 collapsed to
        // "free" — usePlan has retry:false + staleTime 60s) survives the
        // login and shows a paying/trialing user the Free plan.
        queryClient.invalidateQueries({ queryKey: billingKeys.status }),
      ]),
    [queryClient],
  );

  const refresh = useCallback(async () => {
    await invalidateMe();
  }, [invalidateMe]);

  const login = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      try {
        const result = await signIn.email({ email, password });
        if (result?.error) {
          setAuthError(
            translateAuthError(result.error, messages.auth.genericFailure),
          );
          return false;
        }
        pendingSignOut.clearPendingSignOut();
        setSignedOut(false);
        await invalidateMe();
        return true;
      } catch (err) {
        setAuthError(
          translateAuthError(
            asAuthErrorLike(err),
            messages.auth.genericFailure,
          ),
        );
        return false;
      }
    },
    [invalidateMe],
  );

  // Better Auth `signIn.social` ініціює OAuth-редирект на провайдера —
  // у разі успіху сторінка переходить на Google і керування назад
  // повертається через `callbackURL`, тож resolve тут зазвичай не
  // настає. Помилки (provider не сконфігуровано на сервері, мережа,
  // CSRF) повертаються синхронно через `result.error` — піднімаємо їх
  // у `authError`, щоб користувач отримав фідбек замість мовчазного
  // нічого.
  const loginWithGoogle = useCallback(async () => {
    setAuthError(null);
    markPendingOAuthProvider("google");
    try {
      const result = await signIn.social({
        provider: "google",
        callbackURL: "/",
      });
      if (result?.error) {
        setAuthError(
          translateAuthError(result.error, "Не вдалося увійти через Google"),
        );
        return false;
      }
      // `sec-07`: редирект на провайдера вже пішов, нова сесія замінить
      // стару куку; маркер лишити означало б розлогінити її повтором.
      pendingSignOut.clearPendingSignOut();
      return true;
    } catch (err) {
      setAuthError(
        translateAuthError(
          asAuthErrorLike(err),
          "Не вдалося увійти через Google",
        ),
      );
      return false;
    }
  }, []);

  // Apple Sign-In — initiative 0010 Phase 4.3. Mirrors `loginWithGoogle`:
  // `signIn.social` redirects to `appleid.apple.com`, browser посилає
  // form-post назад на `/api/auth/callback/apple`, далі сесія
  // встановлюється через cookie. `PROVIDER_NOT_FOUND` означає, що
  // server-side Apple env-и (`APPLE_CLIENT_ID` / `APPLE_TEAM_ID` /
  // `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY`) ще не задані — фронт показує
  // зрозуміле повідомлення з `messages.auth.providerNotFound`.
  const loginWithApple = useCallback(async () => {
    setAuthError(null);
    markPendingOAuthProvider("apple");
    try {
      const result = await signIn.social({
        provider: "apple",
        callbackURL: "/",
      });
      if (result?.error) {
        setAuthError(
          translateAuthError(result.error, "Не вдалося увійти через Apple"),
        );
        return false;
      }
      pendingSignOut.clearPendingSignOut();
      return true;
    } catch (err) {
      setAuthError(
        translateAuthError(
          asAuthErrorLike(err),
          "Не вдалося увійти через Apple",
        ),
      );
      return false;
    }
  }, []);

  const register = useCallback(
    async (email: string, password: string, name: string) => {
      setAuthError(null);
      try {
        const result = await signUp.email({ email, password, name });
        if (result?.error) {
          setAuthError(
            translateAuthError(result.error, messages.auth.registerFailure),
          );
          return false;
        }
        // WF-60 growth funnel рахує цю подію як перехід
        // visit → signup. Fire-and-forget — `trackEvent` ловить власні
        // помилки і ніколи не кидає. Викликаємо до `invalidateMe`, щоб
        // ивент полетів навіть якщо рефетч `me` зависне.
        trackEvent(ANALYTICS_EVENTS.SIGNUP_COMPLETED, { method: "email" });
        // sec-46: без токена сесії немає. Повторна реєстрація зайнятої
        // адреси відповідає так само, тож нічого не розрізняємо і не
        // кличемо `me`: людина входить кліком у листі. Анонімні дані
        // лишаються на пристрої і переносяться при першому вході. Подія
        // вище тут рахує і повтор зайнятої адреси: клієнт за задумом не
        // відрізняє його від нової реєстрації.
        if (!result?.data?.token) return "check-email";
        pendingSignOut.clearPendingSignOut();
        setSignedOut(false);
        await invalidateMe();
        return true;
      } catch (err) {
        setAuthError(
          translateAuthError(
            asAuthErrorLike(err),
            messages.auth.registerFailure,
          ),
        );
        return false;
      }
    },
    [invalidateMe],
  );

  // Діалог «є незбережені записи» живе в провайдері, щоб `logout()` питав сам,
  // не покладаючись на викликача (`data-19`).
  const { unsyncedPrompt, askUnsyncedLoss } = useUnsyncedLossPrompt();

  const logout = useCallback(
    async (options?: LogoutOptions) => {
      // Це МУСИТЬ бути найпершим — до `setSignedOut`, до `signOut()`, до
      // будь-якого teardown. Далі по функції йде `wipeSqliteDb()`, який
      // видаляє файл локальної БД РАЗОМ із чергою синхронізації; поки
      // запис не доїхав до Postgres, локальна копія — єдина, що існує.
      // Скасувати вихід можна лише тут, поки нічого ще не зруйновано.
      //
      // `data-46`: сюди ж рахуються анонімні рядки незавершеного переносу
      // цього акаунта; стираються вони (разом із claim) нижче, після wipe,
      // лише якщо людина погодилась або втрачати нічого. Зі
      // `skipUnsyncedLossPrompt` викликач уже спитав сам (або свідомо нищить
      // дані видаленням акаунта), і шукаємо лише, що стерти: без flush, бо
      // сесію вже вбито і пуш однаково впав би 401.
      let leftovers: AnonymousLeftovers | null;
      if (options?.skipUnsyncedLossPrompt) {
        leftovers = await inspectAnonymousLeftoversOnLogout();
      } else {
        const loss = await checkLogoutLoss();
        if (loss.lost > 0 && !(await askUnsyncedLoss(loss))) return false;
        leftovers = loss.leftovers;
      }

      // Identity-wipe координація: стампимо owner ДО `setSignedOut`,
      // щоб reconcile-ефект вище побачив identity вже узгодженою і не
      // запустив другий teardown+reload поверх logout-івського — увесь
      // потрібний wipe (SW-кеші, SQLite-партиція, LS-слайси, RQ clear)
      // logout виконує сам нижче.
      reconcileChatOwnerOnAuthChange(null);
      // sec-18: свідомий вихід — не «сесія завершилась»; після нього
      // анонімний режим, як і раніше.
      clearSessionExpired();
      clearOfflineAuthMarkers();
      // Той пре-стамп вище споживає зміну identity, тож reconcile-ефект
      // побачить `changed: false` і НЕ прибере hub-снапшоти сам — logout
      // мусить зробити це власноруч. Інакше вони переживають вихід, а
      // наступний вхід іде шляхом `anon → user`, який навмисно мʼякий
      // (щоб не зламати anonymous-data migration) і теж їх не чистить:
      // новий акаунт бачить на хабі числа попереднього, поки картки не
      // перерахуються. Модульні екрани при цьому коректні — партиція
      // SQLite своя (виміряно 2026-08-06: хаб 5 150 ₴ від попереднього
      // акаунта, `/finyk` того ж моменту — власні 4 420 ₴).
      clearHubQuickStatsSnapshots();

      // Перше і найголовніше: перемкнути UI у signed-out ще до мережі. Все
      // нижче — teardown, який не має права гейтити цей перехід (і історично
      // саме тому клали `clear()` першим — див. коментар нижче).
      setSignedOut(true);
      // `sec-07`: маркер ДО запиту — обрив/закриття вкладки посеред `signOut()`
      // теж лишає його. Знімається лише після підтвердження сервера нижче.
      pendingSignOut.markPendingSignOut();
      // `priv-02`: інші вкладки цього браузера діляться cookie сесії й тримають
      // дані в памʼяті. Сигналимо ПІСЛЯ маркера: вкладка, що перезавантажиться
      // раніше за підтвердження сервера, побачить маркер і лишиться розлогіненою.
      broadcastSessionEnded();
      // `priv-04`: зняти web-push підписку ДО `signOut()` — серверний
      // `unregister` потребує живої сесії. Best-effort під таймаутом, не
      // кидає; інакше банківські пуші A далі приходили б наступній людині
      // на цьому пристрої.
      await releasePushSubscriptionOnLogout();
      // `sec-07`: повертає маркер у силі, якщо сервер вихід не підтвердив
      // (мережа, 5xx, виняток); teardown нижче йде в будь-якому разі: UI має
      // показати sign-in surface, а не застрягти в «напів-залогіненому»
      // стані. Сервер добʼє повтор на старті (`usePendingSignOutRetry`).
      await pendingSignOut.settleSignOut(signOut);
      // Drop the whole in-memory query cache FIRST, before any of the
      // best-effort teardown below. Two reasons:
      //
      //   1. `invalidateMe()` alone only marks `me` stale and refetches — but the
      //      refetch 401s and React Query *retains* the last-good `me` payload on
      //      error, so `user` stayed populated and the UI stayed logged-in until a
      //      manual reload (browser-QA finding (a)). `clear()` викидає кеш
      //      користувача (і всі authed-query модулів) одразу, тож жоден екран не
      //      віддає дані попереднього юзера. Але сам по собі `clear()` НЕ
      //      перемикає `status` — змонтований `useUser`-observer не отримує
      //      нотифікації про видалення і далі тримає останню успішну відповідь.
      //      За перехід у `unauthenticated` відповідає `setSignedOut(true)` вище.
      //   2. Ordering is the safety net: this used to run LAST, so a single
      //      wedged step in between (SW `ready` never settling — see
      //      `swControl.ts :: SW_READY_TIMEOUT_MS`) left the server session
      //      destroyed while the UI kept rendering the signed-out user's profile
      //      and data, with no redirect (аудит 2026-08-04, знахідка 4). Clearing
      //      up-front makes the UI transition unconditional; everything below is
      //      cleanup that must never gate it.
      queryClient.clear();
      // PIN-креденшел акаунта (sec-41) і хук викликача — ДО повільних кроків
      // teardown і тим більше до навігації: `location.assign` вивантажує документ і
      // переривало б IndexedDB-транзакцію, запущену після `await logout()`.
      await runLogoutHooks(user?.id ?? null, options?.beforeNavigate);
      // Audit 03 / Decision #2 (C): wipe SW caches on logout so user B
      // never resolves a stale cache entry that belonged to user A on
      // shared devices. Fire-and-forget — ignore SW failures since the
      // partition plugin (`cacheKeyWillBeUsed`) is the in-flight defense.
      try {
        // rel-12: лише кеші з даними користувача; precache лишається.
        await swClearCaches("user");
      } catch (err) {
        logger.warn("[auth.logout] swClearCaches failed", err);
      }
      await swSetActiveUser(null).catch((err) =>
        logger.warn("[auth.logout] swSetActiveUser(null) failed", err),
      );
      // Audit 10 / F17: delete the just-signed-out user's local SQLite DB so
      // user B never reads user A's rows on a shared device, then reset the
      // partition to `anon` for any post-logout anonymous usage. Dynamic import
      // keeps the sqlite-wasm chunk lazy (see `sqlite.lazy.test.ts`).
      try {
        // Скидаємо origin-device-id у розділі акаунта ДО wipe. Сервер
        // відсіює на pull операції, чий `origin_device_id` дорівнює нашому
        // (echo-suppression), тож після стирання копії пристрій мусить стати
        // «новим» (виміряно 2026-08-06: інакше власні рядки не поверталися).
        //
        // AI-CONTEXT: цей `remove` сам по собі вже НЕ скидає id. З
        // 2026-09-15 KV розділений по файлах, а id мінтиться й живе в
        // АНОНІМНОМУ розділі (рушій синку стартує до входу), тож тут він
        // влучає лише в розділ акаунта. Справжнє скидання — позначка, яку
        // ставить `purgeAppOwnedLocalData` нижче, і новий id на наступному
        // старті (`core/syncEngine/originDeviceReset.ts`, 2026-11-19). Дані
        // повертає й без нього разове відновлення копії
        // (`core/syncEngine/replicaBootstrap.ts`).
        await webKVStore.remove(SYNC_ORIGIN_DEVICE_ID_KEY);
      } catch (err) {
        logger.warn("[auth.logout] origin-device-id reset failed", err);
      }
      try {
        const sqliteMod = await import("../db/sqlite");
        await sqliteMod.wipeSqliteDb();
        sqliteMod.setSqliteUser(null);
      } catch (err) {
        logger.warn("[auth.logout] sqlite wipe/reset failed", err);
      }
      // `data-46`: анонімні рядки й claim незавершеного переносу цього
      // акаунта. Не кидає.
      if (leftovers) await discardAnonymousLeftoversOnLogout(leftovers);
      // Browser-QA 2026-06-15: logout used to leave the previous user's
      // local-first data behind (plaintext `finyk_tx_cache`, `nutrition_water_v1`,
      // the `kvvfs-*` SQLite store, the RQ persister snapshot, and the in-memory
      // warm cache) — all readable by the next user on a shared device. Purge the
      // app-owned slices of every physical store. Allowlist-scoped, so foreign
      // keys (PostHog/Sentry) are never touched. Dynamic import keeps the helper
      // (and its kv/idb deps) out of the eager auth chunk.
      try {
        const { purgeAppOwnedLocalData } =
          await import("../../shared/lib/storage/purgeLocalData");
        await purgeAppOwnedLocalData();
      } catch (err) {
        logger.warn("[auth.logout] local-first data purge failed", err);
      }
      // Second `clear()`: the teardown above is async, so a query that was
      // already in flight when the first clear ran can land afterwards and
      // repopulate the cache. Cheap and idempotent.
      queryClient.clear();

      // Останнім — повний reload. Усе вище чистить сховища, але НЕ
      // module-scope singleton-и: теплі SQLite-read-кеші модулів,
      // `booted`-прапорці boot-ів, лічильники поколінь reader-ів. Вони
      // живуть у памʼяті JS-модуля і переживають logout, тому наступний
      // вхід іншим акаунтом бачив числа попереднього: quick-stats-boot
      // рахував снапшот хаба з кешу старої партиції і переписував ним
      // щойно очищені ключі (виміряно 2026-08-06 — хаб 4 420 ₴ від
      // попереднього акаунта під сесією наступного). Identity-wipe-ефект
      // сюди не дістає: `logout()` навмисно стампить owner заздалегідь,
      // щоб не було двох teardown-ів, — тож reload має зробити logout.
      // Той самий механізм, що вже прийнятий для user → user switch.
      //
      // `assign(SIGN_IN_PATH)`, а не `reload()`: teardown щойно вичистив і
      // onboarding-прапорці, тож перезавантаження поточного маршруту
      // висаджує щойно розлогіненого користувача на `/welcome` — пройти
      // онбординг заново замість того, щоб просто увійти.
      navigateToSignIn();
      return true;
    },
    [askUnsyncedLoss, queryClient, user?.id],
  );

  // Привʼязуємо/відвʼязуємо аналітику до userId. Ref тримає попередній
  // userId, щоб `reset()` викликався тільки на реальному переході
  // authenticated → unauthenticated, а не при першому mount з `null`.
  // Traits (vibe / plan / locale / signup_date) збираються у
  // `buildIdentifyTraits()` — див. JSDoc у `identifyTraits.ts` про
  // джерела і поведінку при відсутності localStorage / navigator.
  const lastIdentifiedUserIdRef = useRef<string | null>(null);
  const userRef = useRef(user);
  useLayoutEffect(() => {
    userRef.current = user;
  });
  // AI-DANGER: auth-state transition effect. Calls `identifyPostHogUser` on
  // every login and `resetPostHog` on every logout. Wrong wiring here either
  // attributes one user's analytics events to another (privacy leak) or
  // silently stops identifying entirely. Pair changes here with a test of
  // the login → logout → re-login sequence on `lastIdentifiedUserIdRef`.
  useEffect(() => {
    const currentId = user?.id ?? null;
    const prevId = lastIdentifiedUserIdRef.current;
    const sessionUser = userRef.current;
    if (currentId && offlineIdentity) {
      // Офлайн-ідентичність: без identify і атрибуції OAuth (профілю немає),
      // їх зробить перша жива `me`. Партиція SW-кешу потрібна вже зараз:
      // NetworkFirst `/api/*` віддає з неї модульні дані офлайн.
      void swSetActiveUser(currentId).catch((err) =>
        logger.warn("[auth.identify] swSetActiveUser failed", err),
      );
    } else if (currentId && sessionUser && currentId !== prevId) {
      // WF-60: resolve any pending OAuth signup attribution now that `me`
      // has resolved post-redirect — see `consumePendingOAuthSignup` JSDoc.
      consumePendingOAuthSignup(sessionUser.createdAt ?? null);
      // `IdentifyTraits` має index-signature `[key: string]: unknown`,
      // тому присвоюється до `Record<string, unknown>` без касту.
      // Типи трейтів захищає сам `buildIdentifyTraits`.
      identifyPostHogUser(currentId, buildIdentifyTraits(sessionUser));
      lastIdentifiedUserIdRef.current = currentId;
      // Audit 03 / Decision #2 (C): partition SW cache keys per user.
      // Fire-and-forget; SW зберігає ключ у `sw-meta`, а при `anon` кеш /api
      // вимкнений (priv-08); повтор на `controllerchange` — окремий ефект нижче.
      void swSetActiveUser(currentId).catch((err) =>
        logger.warn("[auth.identify] swSetActiveUser failed", err),
      );
      // SQLite partition selection and reader boot are owned by
      // AnonymousDataMigrationProvider. Switching here would race the
      // local-anon snapshot on the first authenticated render.
    } else if (!currentId && prevId) {
      resetPostHog();
      lastIdentifiedUserIdRef.current = null;
    }
    // `user` навмисно НЕ в deps: traits, які залежать від `user`
    // (signup_date), стабільні на час життя ідентифікованої сесії, а
    // решта (vibe / plan / locale) тягнеться з зовнішніх джерел —
    // localStorage і `navigator`. Перезапуск ефекту на кожен новий
    // `user`-референс (наприклад, після refetch `/api/v1/me`)
    // спричинив би зайві identify-виклики при тому самому id.
    // `userRef` дає свіжі traits лише на переході id.
  }, [user?.id, offlineIdentity]);

  // priv-08: повтор SW_SET_USER на `controllerchange` (див. хук).
  useSwControllerResync(userRef);

  // Request a password reset email via Better Auth. Returns `true` when
  // the request was accepted (the server still answers OK even if the
  // address isn't registered — we don't leak account enumeration). The
  // UI uses that flag to show a neutral "check your inbox" state.
  const requestPasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    try {
      const redirectTo = `${window.location.origin}/reset-password`;
      const result = await requestPasswordResetApi({ email, redirectTo });
      if (result?.error) {
        setAuthError(
          translateAuthError(
            result.error,
            "Не вдалося надіслати лист для скидання.",
          ),
        );
        return false;
      }
      return true;
    } catch (err) {
      setAuthError(
        translateAuthError(
          asAuthErrorLike(err),
          "Не вдалося надіслати лист для скидання.",
        ),
      );
      return false;
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      status,
      serverUnavailable,
      offlineIdentity,
      pendingDeletion,
      authError,
      setAuthError,
      login,
      loginWithGoogle,
      loginWithApple,
      register,
      logout,
      requestPasswordReset,
      refresh,
    }),
    [
      user,
      isLoading,
      status,
      serverUnavailable,
      offlineIdentity,
      pendingDeletion,
      authError,
      login,
      loginWithGoogle,
      loginWithApple,
      register,
      logout,
      requestPasswordReset,
      refresh,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {unsyncedPrompt && (
        <Suspense fallback={null}>
          <UnsyncedLossDialog
            pending={unsyncedPrompt.pending}
            anonymous={unsyncedPrompt.anonymous}
            onResolve={unsyncedPrompt.resolve}
          />
        </Suspense>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

/**
 * Non-throwing variant of {@link useAuth} — `null` when rendered outside
 * `AuthProvider` instead of throwing.
 *
 * For shared hooks that are consumed BOTH by screens deep inside the
 * authenticated app shell AND by narrower call-sites that don't need the
 * full provider tree (e.g. a unit test rendering a single presentational
 * component, or a future non-authenticated embed). `useBiometrics`
 * (`core/profile/useBiometrics.ts`) is the first consumer: it only needs
 * `user?.id` to decide whether to fire the `/api/me/profile` write-through
 * push, and must not force every existing consumer of the hook to be
 * wrapped in `AuthProvider` just to read a local biometrics cache.
 */
export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}
