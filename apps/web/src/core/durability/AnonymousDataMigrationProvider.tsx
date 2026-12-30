/**
 * Last validated: 2026-12-09
 * Status: Active
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@shared/components/ui/Button";
import { useToast } from "@shared/hooks/useToast";
import { coreMessages as messages } from "@shared/i18n/uk.core";
import {
  safeReadStringLSDurable,
  safeRemoveLSDurable,
  safeWriteStringLSDurable,
} from "@shared/lib/storage/storage";
import { captureException } from "../observability/sentry";
import {
  classifyTickError,
  readOnlineStatus,
} from "../syncEngine/tickErrorReport";
import {
  LEGAL_COOKIES_PATH,
  LEGAL_OFFER_PATH,
  LEGAL_PRIVACY_PATH,
  LEGAL_TERMS_PATH,
  STATUS_PATH,
} from "../app/appPaths";
import { useAuth } from "../auth/AuthContext";
import {
  migrateAnonymousDataToProfile,
  type AnonymousMigrationResult,
} from "./anonymousDataMigration.js";
import { trackAnonymousHandoff } from "./anonymousLeftoversOnLogout";
import {
  bootSyncForUser,
  openProfilePartition,
  runFastPath,
} from "./anonGateSync";
import {
  readAnonPartitionState,
  readAnonPartitionToken,
} from "./anonPartitionState";
import { PageLoader } from "../app/PageLoader";
import {
  hasCompletedInitialPull,
  markSyncBootPending,
  subscribeInitialPull,
} from "../syncEngine/initialPullState";
import {
  ANON_PEEK_DELAY_MS,
  markAnonGate,
  peekAnonymousPartition,
  reportStaleClean,
} from "./anonPartitionShadow";

interface MigrationGateValue {
  readonly isReady: boolean;
}

const MigrationGateContext = createContext<MigrationGateValue>({
  isReady: true,
});

interface MigrationRun {
  promise: Promise<AnonymousMigrationResult>;
  /** Розвідка вже знайшла рядки — перенос справді триває. */
  transferring: boolean;
  /** Підписники, що чекають на перехід у фазу переносу. */
  readonly listeners: Set<() => void>;
}

const inFlightByUser = new Map<string, MigrationRun>();
const successToastUsers = new Set<string>();

/**
 * Скільки тримати екран порожнім, поки триває розвідка.
 *
 * AI-CONTEXT: гейт монтується на КОЖНОМУ старті авторизованої сесії, і до
 * цієї правки повноекранне «Переносимо дані в профіль…» показувалось увесь
 * час роботи `migrateAnonymousDataToProfile` — включно з випадком, коли
 * переносити нема чого взагалі (`snapshot.length === 0`). А це не миттєво:
 * перемикання партиції SQLite, міграції схем чотирьох модулів і скан усіх
 * таблиць. Тобто на кожному перезавантаженні (у тому числі автоматичному з
 * `chunkReload`) користувач бачив тривожний текст про перенесення даних без
 * жодного перенесення. Рендер дітей при цьому лишається заблокованим: під
 * час розвідки активна партиція перемкнута на анонімну, і читання модулів у
 * цю мить бачило б чужі дані.
 *
 * AI-CONTEXT: grace лише відкладає панель, але не вирішує, ЩО в ній написано.
 * Якщо розвідка не вклалась у {@link PROBE_GRACE_MS} (на новому пристрої це
 * 5-13 с: міграції схем чотирьох модулів і скан таблиць), панель з'являється
 * без `onTransferStart`, тобто рядків для переносу ще не знайдено, а можливо
 * й нема зовсім. Тому в цьому стані текст нейтральний («Завантаження…»), а
 * «Переношу дані в профіль…» показується лише після `transferring === true`.
 * Інакше ми знову брехали б про перенос, якого немає (аудит 2026-10-01, ux-01).
 * Сам гейт і розвідка лишаються: блокування рендеру навмисне.
 */
export const PROBE_GRACE_MS = 500;

/**
 * Маршрути, які не читають і не пишуть дані профілю. Юридичні тексти й
 * публічний статус мають лишатись доступними за будь-якого стану синку —
 * інакше збій переносу ховає від користувача Політику приватності, яку ми
 * зобовʼязані показувати. Перенос на цих сторінках усе одно триває у фоні,
 * просто не блокує рендер.
 */
const GATE_EXEMPT_PATHS: ReadonlySet<string> = new Set([
  LEGAL_PRIVACY_PATH,
  LEGAL_TERMS_PATH,
  LEGAL_COOKIES_PATH,
  LEGAL_OFFER_PATH,
  STATUS_PATH,
]);

/**
 * Рішення «перенесу пізніше» переживає перезавантаження — інакше кожен старт
 * застосунку знову замикав би користувача тим самим екраном.
 *
 * AI-DANGER: саме `*LSDurable`, не `safeWriteLS`. Звичайний шлях після
 * `bootstrapKvStore()` резолвиться у SQLite-кеш, а запис назад у базу —
 * fire-and-forget; людина, яка тисне «перенесу пізніше» і одразу йде далі,
 * перезавантажує сторінку швидше, ніж той upsert долітає. Прод 2026-09-21:
 * рішення не переживало жодного переходу, і користувач із впалим переносом
 * упирався в блокуючий екран знову й знову — тобто НЕ МІГ користуватись
 * застосунком, щойно залогінившись. Durable-пара синхронно дзеркалить
 * значення в localStorage, звідки бут його й перечитує.
 */
function deferralKey(userId: string): string {
  return `hub_anon_migration_deferred_v1:${userId}`;
}

/**
 * Короткий технічний код збою для екрана: крок + причина без даних рядків.
 *
 * Перевірка структурна, а не `instanceof`: помилку кидає модуль, який
 * приїжджає окремим чанком, а тести підміняють його цілком — на такій межі
 * порівняння конструкторів ламається тихо й віддає `null` там, де діагноз
 * якраз і потрібен. Повний `message` (крок + `[vfs=… disk=…]`) від цього не
 * страждає: він їде в Sentry незалежно.
 */
function migrationFailureDetail(error: unknown): string {
  const shape =
    typeof error === "object" && error !== null
      ? (error as { name?: unknown; detail?: unknown; step?: unknown })
      : null;
  const name =
    typeof shape?.name === "string" && shape.name.length > 0
      ? shape.name
      : error instanceof Error
        ? error.name
        : "";
  if (name !== "AnonymousMigrationStepError") {
    return `unknown: ${name || typeof error}`;
  }
  const { detail, step } = shape ?? {};
  const safeStep =
    typeof step === "string" && step.trim().length > 0
      ? step.trim()
      : "unknown";
  const safeDetail =
    typeof detail === "string" && detail.trim().length > 0
      ? detail.trim()
      : "unknown";
  return `${safeStep}: ${safeDetail}`.slice(0, 240);
}

/**
 * `"1"`: відкладено, звʼязку після того ще не було. `"retry"`: сервер уже
 * відповідав, тож наступний старт пробує перенести.
 *
 * AI-DANGER: перенос НІКОЛИ не йде під живими модулями. Він перемикає
 * партицію SQLite, тож модулям на цей час нема чого віддати як власника, і
 * їхні записи мовчки нікуди не йшли: «Витрату додано», а після
 * перезавантаження порожньо (2026-12-30). Тому або перенос і закритий екран,
 * або партиція профілю і живий застосунок.
 */
function readDeferral(userId: string): "1" | "retry" | null {
  const raw = safeReadStringLSDurable(deferralKey(userId));
  return raw === "1" || raw === "retry" ? raw : null;
}

function runSingleFlight(
  userId: string,
  onTransferStart?: () => void,
  probeOnly = false,
): Promise<AnonymousMigrationResult> {
  const existing = inFlightByUser.get(userId);
  if (existing) {
    // Прогін уже йде (StrictMode-подвійний маунт, повторний рендер). Або
    // одразу віддаємо факт, або підписуємось на нього.
    if (onTransferStart) {
      if (existing.transferring) onTransferStart();
      else existing.listeners.add(onTransferStart);
    }
    return existing.promise;
  }
  const run: MigrationRun = {
    promise: Promise.resolve({ migratedRows: 0, sourceRows: 0 }),
    transferring: false,
    listeners: new Set(onTransferStart ? [onTransferStart] : []),
  };
  run.promise = migrateAnonymousDataToProfile(userId, {
    ...(probeOnly && { probeOnly }),
    onTransferStart: () => {
      run.transferring = true;
      for (const listener of run.listeners) listener();
      run.listeners.clear();
    },
  }).finally(() => {
    inFlightByUser.delete(userId);
  });
  inFlightByUser.set(userId, run);
  // `data-46`: вихід не чіпає анонімну партицію посеред прогону, а після
  // успішного прогону й не дивиться в неї (див. `anonymousLeftoversOnLogout`).
  // Відкладений перенос не «завершений»: вихід мусить попередити про рядки.
  trackAnonymousHandoff(
    userId,
    run.promise.then((result) => {
      if (result.transferPending) throw new Error("transfer pending");
    }),
  );
  return run.promise;
}

export function AnonymousDataMigrationProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { user, status } = useAuth();
  const { pathname } = useLocation();
  if (status !== "authenticated" || !user?.id) {
    return (
      <MigrationGateContext.Provider value={{ isReady: true }}>
        {children}
        {status === "unauthenticated" && <AnonymousPartitionPeek />}
      </MigrationGateContext.Provider>
    );
  }
  return (
    <AuthenticatedMigrationGate
      key={user.id}
      userId={user.id}
      blocking={!GATE_EXEMPT_PATHS.has(pathname)}
    >
      {children}
    </AuthenticatedMigrationGate>
  );
}

/**
 * Поки людина без акаунта, анонімна партиція й так відкрита: тихо
 * перевіряємо її й ставимо CLEAN, щоб наступний вхід мав доказ
 * (`anonPartitionShadow.ts`). Нічого не рендерить.
 */
function AnonymousPartitionPeek() {
  useEffect(() => {
    const timer = setTimeout(() => {
      void peekAnonymousPartition();
    }, ANON_PEEK_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

function AuthenticatedMigrationGate({
  children,
  userId,
  blocking,
}: {
  children: ReactNode;
  userId: string;
  blocking: boolean;
}) {
  const { success, warning } = useToast();
  /**
   * Швидкий шлях: CLEAN прочитано СИНХРОННО на маунті (не старший за 7 діб,
   * `anonPartitionState.ts`). UNKNOWN, DIRTY, нечитане сховище = повна
   * розвідка (fail-safe, інваріант 2). Рішення фіксується на маунті гейта:
   * повторний вхід того самого користувача перемонтує гейт (`key`) і читає
   * прапорець наново.
   */
  const [fastPath, setFastPath] = useState(() => {
    const clean = readAnonPartitionState() === "clean";
    if (clean) markAnonGate("anon-gate:authenticated");
    return clean;
  });
  const [state, setState] = useState<
    "running" | "ready" | "failed" | "deferred"
  >("running");
  /**
   * `offline` — браузер сам сказав, що інтерфейсу немає, і текст помилки
   * транспортний. Це не той самий випадок, що «перенос зламався»: користувач
   * на LTE у метро отримував тривожну плашку про незахищені дані там, де
   * чесна відповідь — «немає звʼязку, повторю пізніше».
   */
  const [failureKind, setFailureKind] = useState<"offline" | "generic">(
    "generic",
  );
  /**
   * Технічний код збою — прямо на екрані, дрібним.
   *
   * AI-CONTEXT: звіт власника 2026-09-13 прийшов трьома скріншотами ОДНОГО
   * й того самого тексту. Sentry тут не заміна: людина фотографує екран і
   * шле фото, а не лізе в дашборд, тож діагноз має бути в кадрі. Сюди йде
   * `detail` — сама причина, без службового префікса кроку й без
   * `[vfs=… disk=…]`: те й те адресоване нам, не людині, і в Sentry їде
   * повним `message` (звіт власника 2026-09-21). Ані вмісту рядків, ані
   * ідентифікаторів користувача тут немає й не має бути.
   */
  const [failureCode, setFailureCode] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [probeGraceElapsed, setProbeGraceElapsed] = useState(false);

  // Свідомо БЕЗ синхронного setState — інакше `react-hooks/set-state-in-effect`
  // ловить каскадний ререндер на маунті. Початковий стан уже `"running"`, тож
  // ефекту досить просто запустити роботу; перехід у `"running"` потрібен лише
  // на повторі, і живе він у `retry`.
  const enterDeferred = useCallback(async () => {
    try {
      await openProfilePartition(userId);
    } catch {
      setState("failed");
      return;
    }
    safeWriteStringLSDurable(deferralKey(userId), "1");
    setState("deferred");
  }, [userId]);

  const kickoff = useCallback(() => {
    const deferral = readDeferral(userId);
    // Синк для цього користувача вже вирішено стартувати: до першого рішення
    // reader-а модулі не малюють порожній стан (FULL-20261126-ROUTINE-1/6).
    markSyncBootPending();
    // Сирий токен ДО розвідки: `clean:` + знайдені рядки = сторож (M1).
    const tokenBefore = readAnonPartitionToken();
    void runSingleFlight(userId, () => setTransferring(true), deferral === "1")
      .then((result) => {
        reportStaleClean(tokenBefore, result.sourceRows);
        if (result.transferPending) {
          setState("deferred");
          return;
        }
        safeRemoveLSDurable(deferralKey(userId));
        setState("ready");
        if (result.migratedRows > 0 && !successToastUsers.has(userId)) {
          successToastUsers.add(userId);
          success(messages.sync.anonymousMigrationSuccess);
        }
      })
      .catch((error: unknown) => {
        // AI-CONTEXT: до 2026-09-13 тут стояв голий `.catch(() => …)` —
        // провал переносу не їхав ні в Sentry, ні в консоль, тож звіт
        // власника «проблема з перенесенням якась» неможливо було
        // діагностувати: у нас нема жодного поля про те, на якому кроці і
        // з чим саме воно впало. Класифікацію беремо ту саму, що й
        // sync-тіки (`tickErrorReport`), щоб офлайн-шум не залив issue.
        const online = readOnlineStatus();
        const verdict = classifyTickError(
          error,
          "anonymous-profile-migration",
          online,
        );
        setFailureKind(verdict.report ? "generic" : "offline");
        setFailureCode(migrationFailureDetail(error));
        if (verdict.report) {
          captureException(error, { extra: verdict.context });
        }
        // Людина вже просила пустити її далі: удруге не питаємо.
        if (deferral !== null) {
          void enterDeferred();
          return;
        }
        setState("failed");
      })
      // Синк піднімаємо в `finally`, а не в success-гілці: він потрібен і
      // після провалу переносу (юзер лишається в акаунті й натисне
      // «Перенести пізніше»), і на чистому пристрої, де переносити нічого.
      // Гейт більше не чекає на boot — «ready» означає «перенос завершено»,
      // а не «синк прогрітий».
      .finally(() => {
        void bootSyncForUser(userId);
      });
  }, [enterDeferred, success, userId]);

  // Сервер відповів: наступний старт спробує перенести. Не зараз: перенос під
  // живими модулями губить їхні записи (див. `readDeferral`).
  useEffect(() => {
    if (state !== "deferred") return;
    const arm = () => {
      if (hasCompletedInitialPull(userId))
        safeWriteStringLSDurable(deferralKey(userId), "retry");
    };
    arm();
    return subscribeInitialPull(arm);
  }, [state, userId]);

  useEffect(() => {
    if (fastPath) {
      let cancelled = false;
      runFastPath(userId).then(
        () => {
          if (!cancelled) setState("ready");
        },
        () => {
          // Перемикання не вдалось: повна розвідка покаже збій панеллю.
          if (!cancelled) setFastPath(false);
        },
      );
      return () => {
        cancelled = true;
      };
    }
    kickoff();
    return undefined;
  }, [fastPath, kickoff, userId]);

  // Позначки User Timing: діти вже в DOM після коміту зі `state === "ready"`.
  useEffect(() => {
    if (!fastPath || state !== "ready") return;
    markAnonGate("anon-gate:children-rendered");
    try {
      performance.measure(
        "anon-gate:fast-path",
        "anon-gate:authenticated",
        "anon-gate:children-rendered",
      );
    } catch {
      // Без User Timing вимір просто не зʼявиться.
    }
  }, [fastPath, state]);

  // Страховка на випадок повільної розвідки: якщо вона не вклалась у
  // {@link PROBE_GRACE_MS}, показуємо панель, щоб порожній екран не виглядав
  // як зависання. Швидкий шлях (переносити нема чого) до цього не доходить.
  useEffect(() => {
    if (fastPath) return;
    const timer = setTimeout(() => setProbeGraceElapsed(true), PROBE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [fastPath]);

  const retry = useCallback(() => {
    setState("running");
    setFailureKind("generic");
    setFailureCode(null);
    setTransferring(false);
    kickoff();
  }, [kickoff]);

  const defer = useCallback(() => {
    warning(messages.sync.anonymousMigrationDeferredToast);
    void enterDeferred();
  }, [enterDeferred, warning]);

  const retryNow = useCallback(() => {
    // Явне прохання перенести: повний прогін, а при збої знову вибір.
    safeRemoveLSDurable(deferralKey(userId));
    retry();
  }, [retry, userId]);

  // Відкладено = працюємо в партиції профілю, гостьові рядки чекають окремо.
  const isReady = state === "ready" || state === "deferred";
  const value = useMemo(() => ({ isReady }), [isReady]);

  // Перенос ще не завершено, але користувач попросив пустити його далі (або
  // маршрут узагалі не потребує профільних даних). Показуємо тонку смугу
  // замість повного екрана: застосунок працює, а факт «дані ще не в профілі»
  // лишається на очах, поки не зникне сам.
  const showDeferredNotice =
    state === "deferred" || (!isReady && !fastPath && !blocking);

  // Панель показуємо, лише коли є що сказати: почався справжній перенос, він
  // впав, або розвідка затягнулась понад {@link PROBE_GRACE_MS}. Доти рендер
  // дітей так само заблоковано — просто порожнім полотном кольору фону,
  // невідмінним від звичайного буту застосунку.
  const showProgressPanel =
    transferring || state === "failed" || probeGraceElapsed;

  // Швидкий шлях: перемикання партиції зазвичай коротке, тож замість
  // порожнього полотна чи панелі (її таймера тут нема) показуємо скелетон
  // хабу (рішення власника Q6). Діти не рендеряться: див. `runFastPath`.
  if (!isReady && blocking && fastPath) {
    return (
      <MigrationGateContext.Provider value={value}>
        <PageLoader />
      </MigrationGateContext.Provider>
    );
  }

  if (!isReady && blocking && !showProgressPanel) {
    return (
      <MigrationGateContext.Provider value={value}>
        <div className="min-h-screen bg-bg" aria-hidden="true" />
      </MigrationGateContext.Provider>
    );
  }

  if (!isReady && blocking) {
    return (
      <MigrationGateContext.Provider value={value}>
        <main className="flex min-h-screen items-center justify-center bg-bg px-6 text-text">
          <section className="w-full max-w-md rounded-panel border border-line bg-panel p-6 text-center shadow-e1">
            {state === "failed" ? (
              <>
                <p
                  className="mb-5 text-style-body leading-relaxed text-muted"
                  role="alert"
                >
                  {failureKind === "offline"
                    ? messages.sync.anonymousMigrationFailureOffline
                    : messages.sync.anonymousMigrationFailure}
                </p>
                {failureCode !== null && (
                  <p className="mb-5 break-all text-style-caption text-muted">
                    {failureCode}
                  </p>
                )}
                <div className="flex flex-col gap-2">
                  <Button onClick={retry}>
                    {messages.sync.anonymousMigrationRetry}
                  </Button>
                  <Button variant="outline" onClick={defer}>
                    {messages.sync.anonymousMigrationDefer}
                  </Button>
                </div>
              </>
            ) : (
              <p
                className="text-style-body leading-relaxed text-muted"
                role="status"
                aria-live="polite"
              >
                {transferring
                  ? messages.sync.anonymousMigrationProgress
                  : messages.status.loading}
              </p>
            )}
          </section>
        </main>
      </MigrationGateContext.Provider>
    );
  }

  return (
    <MigrationGateContext.Provider value={value}>
      {/*
        AI-DANGER: діти стоять в ОДНІЙ позиції дерева з плашкою і без неї.
        Раніше гілка без плашки віддавала голих `children`, а гілка з плашкою
        ті самі діти у двох обгортках, тож у мить, коли відкладений перенос
        завершувався, React перемонтовував увесь модуль: відкритий діалог чи
        недописана форма зникали (E2E `routine-smoke`, «Нова звичка»; після
        preflight ux-01 перенос завершується за ~1 с, тобто посеред дії). Без
        плашки обидві обгортки мають `display: contents`, тож верстка та сама,
        що й у голих дітей.
      */}
      {/*
        AI-DANGER: плашка мусить жити у flex-колонці, а не просто «перед
        дітьми». `#root` має `height: 100dvh` (у standalone — `100vh`) і
        `overflow: hidden` (`styles/base.css`), а shell застосунку —
        `h-app-dvh`, тобто `height: 100%` ВІД цього ж рута. Простий сусід
        зверху зсовував shell рівно на свою висоту, і нижній навбар
        виїжджав за обрізаний край рута: юзер бачив плашку і застосунок без
        навігації (звіт власника 2026-09-13, скріншот PWA). Тут `flex-1
        min-h-0` віддає shell рівно залишок висоти, а `shrink-0` не дає
        плашці стиснутись у нечитабельний рядок.

        Інсет верху дописаний у `pt-[calc(...)]`, а не окремою утилітою
        `safe-area-pt`: обидві пишуть `padding-top` в одному шарі, і хто
        переможе, вирішував би порядок правил у згенерованому CSS, а не
        намір. Це друга половина того самого звіту: рут починається
        під статус-баром, тож текст плашки заїжджав під динамічний острів.
        Падінг (а не `top`) тягне фон `bg-warning-soft` у смугу інсету, і
        під островом лишається колір плашки, а не порожнеча.
      */}
      <div
        className={
          showDeferredNotice
            ? "flex h-full flex-col overflow-hidden"
            : "contents"
        }
      >
        {showDeferredNotice && (
          <div
            role="status"
            className="shrink-0 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-warning-soft px-4 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] text-center text-style-body text-warning-soft-fg"
          >
            <span>{messages.sync.anonymousMigrationDeferredNotice}</span>
            <button
              type="button"
              onClick={retryNow}
              className="rounded underline underline-offset-2 hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45"
            >
              {messages.sync.anonymousMigrationDeferredRetry}
            </button>
          </div>
        )}
        <div className={showDeferredNotice ? "min-h-0 flex-1" : "contents"}>
          {children}
        </div>
      </div>
    </MigrationGateContext.Provider>
  );
}

export function useAnonymousDataMigrationReady(): boolean {
  return useContext(MigrationGateContext).isReady;
}

/** Test-only. */
export function __resetAnonymousMigrationSingleFlightForTests(): void {
  inFlightByUser.clear();
  successToastUsers.clear();
}
