/**
 * Крок проходу нагадувань: push «Серія під загрозою» при закритому застосунку.
 *
 * Рішення власника 2026-11-29 (канон `routine.md` § Журнал рішень): вечірнє
 * попередження, яке вкладка показує сама (`streakAtRiskNotify.ts`), тепер
 * дублює сервер, щоб воно приходило й тоді, коли застосунок закритий.
 *
 * Кличе планувальник (`./scheduler.ts`) ПІСЛЯ `runReminderSweep` і push
 * Фініка. Порядок важливий для стелі: нагадування звичок цієї хвилини вже
 * застовпили свої слоти `push_daily_cap`, тож зведенню дістається те, що
 * лишилось, а не навпаки (пріоритет рішення власника). З тієї ж причини
 * ключі їхніх нагадувань у журналі на цей момент уже є (див. «Власні
 * нагадування»).
 *
 * ── Правило часу ────────────────────────────────────────────────────────
 *
 * 20:00 за годинником ПРИСТРОЮ людини (`user_preferences.time_zone`,
 * ADR-0078), день для вибірки теж її (`clock.dayKey`). Вікно довибору
 * [20:00, 20:15]: якщо хвилину 20:00 пропущено (рестарт, збій), наступна
 * хвилина вікна наздожене. Історію читаємо один раз на людину за добу:
 * після оцінки ключ дня застовплено в `push_reminder_log`, а наступні
 * хвилини вікна відсіює дешевий пакетний запит ключів до читання історії.
 *
 * ── Ідемпотентність ─────────────────────────────────────────────────────
 *
 * Ключ дедупу = `routine_notify_streak_risk_<день>`, той самий рядок, що
 * `Notification.tag` вкладки (`streakAtRiskNotifyKey`), тож в ОС сповіщення
 * вкладки і push склеюються. Claim-before-send, як у решти проходу:
 * `INSERT ... ON CONFLICT DO NOTHING`, виграв лише один процес. Окремого
 * advisory-lock прохід нагадувань не має і тут не потрібен: другу репліку
 * відсікає саме claim.
 *
 * Збій МІЖ claim ключа і відправкою (кинув `claimBudgetSlot`) не з'їдає
 * добу: `decide` знімає щойно застовплений ключ (`releaseKey`), і наступна
 * хвилина вікна пробує знову. Дубля немає: ключ знімає лише той процес, що
 * його поставив, а наступний claim знову виграє рівно один. Якщо знімання
 * саме впало, ключ лишається (мовчання дешевше за потік дублів), метрика
 * `error` і лог це видно.
 *
 * ── Стеля й тихі години ─────────────────────────────────────────────────
 *
 * Push займає слот спільної стелі (`claimBudgetSlot`). Слота немає: ключ дня
 * лишається зайнятим, push не йде, зведення цього дня не буде (відповідь
 * власника).
 *
 * Слот звичкам (рішення власника 2026-11-29, «берегти слот звичкам»):
 * власні нагадування мають пріоритет над зведенням. Зведення НЕ шлеться, якщо
 * вільних слотів стелі не більше, ніж push-ів, які основний прохід ще надішле
 * сьогодні після поточної хвилини (`laterHabitPushes`: ті самі предикати
 * `routineDueNow` і розкладання `planSends`). Тоді ключ дня займається (рішення
 * на добу ухвалено, щохвилини до 20:15 не перераховуємо), метрика
 * `reserved_for_habits`, слот не береться. Межі: оцінка о 20:00 не знає, що
 * людина відмітить звичку о 20:30 (слот тоді лишиться невикористаним, а
 * зведення вже не прийде); нагадування Фізрука, Харчування й нудж Сержанта в
 * оцінку не входять. Читання одне на пачку, не на людину. Тихі години людини перевіряються на ПОТОЧНІЙ хвилині вікна
 * ДО читання історії і до claim ключа: тихі години, що закінчуються о 20:05,
 * дають push о 20:05 (довибір у межах вікна корисний, а не «без
 * відкладення»); тихі години до 20:30 глушать усе вікно, ключ не займається,
 * але й історія не читається жодної хвилини, бо відсів стоїть раніше.
 *
 * ── Власні нагадування звичок ───────────────────────────────────────────
 *
 * Звичку виключаємо зі зведення за ФАКТОМ, як клієнт: лише коли її власне
 * нагадування за останні 30 хв справді надіслано (є ключ
 * `reminderNotifyKey` у `push_reminder_log`; проход нагадувань стовпить його
 * тільки після виграного слота стелі). Нагадування, що не пішло через стелю
 * чи тихі години, звичку не виключає. Ключі читаємо одним запитом на пачку.
 * Якщо ВСІ під загрозою виключені й виключення скінчиться ще в межах вікна,
 * ключ дня не займаємо (довибір спробує знову), а історію тієї самої людини
 * зайвий раз перечитує лише коротке вікно (до 20:15). Якщо чекати нема
 * чого, це звичайне «нікого».
 *
 * ── Навантаження ────────────────────────────────────────────────────────
 *
 * Кандидати обробляються пачками по `USER_BATCH_SIZE`: кожна пачка читає
 * свої звички, відмітки, «не зміг» і дочитування, одразу вирішує й шле, а
 * історія попередньої пачки не тримається в пам'яті. Тік має бюджет часу
 * (`TICK_BUDGET_MS`): що не встигло, лишається без ключа дня й дістається
 * наступній хвилині вікна.
 *
 * Hard Rule #21: у лог і метрики не йдуть назви звичок і тексти; userId лише
 * у попередженні про збій, як у сусідніх логах цього каталогу.
 */

import type { Pool } from "pg";

import {
  isStreakAtRiskAlertActive,
  streakAtRiskNotificationContent,
  streakAtRiskNotifyKey,
  STREAK_AT_RISK_HM,
  STREAK_AT_RISK_URL,
  type RoutinePrefs,
  type StreakAtRisk,
} from "@sergeant/routine-domain";

import { env } from "../../env/env.js";
import { logger, serializeError } from "../../obs/logger.js";
import { routineStreakRiskPushTotal } from "../../obs/metrics.js";
import { sendToUserQuietly } from "../../push/send.js";
import { claimBudgetSlot } from "./budgetSlots.js";
import {
  claimKey,
  loadClaimedKeys,
  loadCompletions,
  loadHabits,
  loadSentReminderKeys,
  loadSkips,
  releaseKey,
  reservedForHabits,
} from "./streakRiskDb.js";
import {
  habitIdsNeedingFullHistory,
  inStreakRiskWindow,
  lookbackStartKey,
  notAfter,
  recentOwnReminderKeys,
  streaksAtRiskFor,
  withoutSentOwnReminders,
  type FullHistory,
  type UserStreakHistory,
} from "./streakRisk.js";
import { hmToMinute, isInQuietWindow } from "./time.js";
import {
  userClockFromRow,
  type UserClock,
  type UserClockRow,
} from "./userClock.js";

/** Скільки людей відправляємо одночасно (як `SEND_CONCURRENCY` проходу). */
const SEND_CONCURRENCY = 10;

/**
 * Скільки людей читає й вирішує одна пачка. 100 людей з довгими серіями це
 * десятки тисяч рядків відміток, а не мільйони: пам'ять тіка обмежена
 * пачкою, а не кількістю людей у поясі.
 */
export const USER_BATCH_SIZE = 100;

/**
 * Скільки мілісекунд тік може братися за НОВІ пачки. Пачка, що вже
 * почалась, дороблюється; решта кандидатів (ключа дня в них немає) дістається
 * наступній хвилині вікна довибору.
 */
export const TICK_BUDGET_MS = 20_000;

export type StreakRiskOutcome =
  | "sent"
  | "nobody"
  | "own_reminder_wait"
  | "cap_exhausted"
  | "reserved_for_habits"
  | "quiet_hours"
  | "no_target"
  | "deduped"
  | "time_budget"
  | "error";

export interface StreakRiskSweepResult {
  /** Скільки людей потрапило у вікно 20:00-20:15 цього проходу. */
  inWindow: number;
  /** Скільки з них оцінено (історію прочитано). */
  evaluated: number;
  /** Скільком push справді відправлено (виклик відправки завершився). */
  sent: number;
}

export interface StreakRiskSweepOpts {
  enabled?: boolean;
  /** Лише для тестів. */
  batchSize?: number;
  /** Лише для тестів. */
  budgetMs?: number;
  /** Лише для тестів: годинник для бюджету. */
  nowMs?: () => number;
}

function count(outcome: StreakRiskOutcome, by = 1): void {
  try {
    routineStreakRiskPushTotal.inc({ outcome }, by);
  } catch {
    /* метрика ніколи не ламає прохід */
  }
}

interface CandidateRow extends UserClockRow {
  user_id: string;
  reminders_enabled: string | null;
  risk_enabled: string | null;
  privacy: string | null;
  has_target: boolean;
}

interface Candidate {
  userId: string;
  clock: UserClock;
  privacyMinimal: boolean;
}

/**
 * Люди з увімкненими нагадуваннями й тумблером зведення, у яких є хоч одна
 * активна звичка. `has_target` не фільтр, а колонка: «немає підписки» має
 * лишитись видимою причиною в метриці.
 */
async function loadCandidates(pool: Pool): Promise<CandidateRow[]> {
  const { rows } = await pool.query<CandidateRow>(
    `SELECT p.user_id,
            p.data->>'routineRemindersEnabled' AS reminders_enabled,
            p.data->>'routineStreakAtRiskEnabled' AS risk_enabled,
            p.data->>'routineReminderPrivacy' AS privacy,
            u.push_daily_cap, u.time_zone, u.quiet_hours_enabled,
            u.quiet_hours_start_min, u.quiet_hours_end_min,
            (EXISTS (SELECT 1 FROM push_subscriptions s
                      WHERE s.user_id = p.user_id AND s.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM push_devices d
                         WHERE d.user_id = p.user_id AND d.deleted_at IS NULL)
            ) AS has_target
       FROM routine_prefs p
       LEFT JOIN user_preferences u ON u.user_id = p.user_id
      WHERE (p.data->>'routineRemindersEnabled') = 'true'
        AND COALESCE(p.data->>'routineStreakAtRiskEnabled', 'true') <> 'false'
        AND EXISTS (SELECT 1 FROM routine_habits h
                     WHERE h.user_id = p.user_id AND h.deleted_at IS NULL
                       AND h.archived = false)`,
  );
  return rows;
}

function toCandidate(
  row: CandidateRow,
  now: Date,
  lastSweepAt: Date | null,
): Candidate | null {
  const prefs = {
    routineRemindersEnabled: row.reminders_enabled === "true",
    ...(row.risk_enabled === null
      ? {}
      : { routineStreakAtRiskEnabled: row.risk_enabled !== "false" }),
  } as RoutinePrefs;
  if (!isStreakAtRiskAlertActive(prefs)) return null;
  return {
    userId: row.user_id,
    clock: userClockFromRow(row, now, lastSweepAt),
    privacyMinimal: row.privacy === "minimal",
  };
}

interface Pending {
  userId: string;
  tag: string;
  title: string;
  body: string;
}

/**
 * Один прохід кроку. Збій однієї людини не зупиняє решту; збій усього
 * кроку лише логується: основний прохід нагадувань уже відпрацював.
 */
export async function runStreakRiskPushSweep(
  pool: Pool,
  now: Date,
  lastSweepAt: Date | null,
  opts: StreakRiskSweepOpts = {},
): Promise<StreakRiskSweepResult> {
  const result: StreakRiskSweepResult = { inWindow: 0, evaluated: 0, sent: 0 };
  if (!(opts.enabled ?? env.ROUTINE_STREAK_RISK_PUSH_ENABLED)) return result;
  const clockMs = opts.nowMs ?? Date.now;
  const startedAt = clockMs();
  const budgetMs = opts.budgetMs ?? TICK_BUDGET_MS;
  const batchSize = Math.max(1, opts.batchSize ?? USER_BATCH_SIZE);
  try {
    const rows = await loadCandidates(pool);
    // Фільтр вікна й тихих годин у JS: годинники різні, SQL їх не знає.
    // Тихі години стоять ДО читання історії й claim ключа (див. шапку).
    const inWindow: Candidate[] = [];
    for (const row of rows) {
      const c = toCandidate(row, now, lastSweepAt);
      if (!c || !inStreakRiskWindow(c.clock.hm)) continue;
      result.inWindow++;
      // Причини мовчання рахуємо лише в першу хвилину вікна: ці люди ключа не
      // застовплюють, тож їх бачить кожна хвилина вікна, і лічильник
      // роздувся б у ~16 разів.
      const first = c.clock.hm === STREAK_AT_RISK_HM;
      if (!row.has_target) {
        if (first) count("no_target");
        continue;
      }
      const { quiet, hm } = c.clock;
      if (
        quiet &&
        isInQuietWindow(hmToMinute(hm), { enabled: true, ...quiet })
      ) {
        if (first) count("quiet_hours");
        continue;
      }
      inWindow.push(c);
    }
    if (inWindow.length === 0) return result;

    const claimed = await loadClaimedKeys(
      pool,
      inWindow.map((c) => ({ userId: c.userId, dayKey: c.clock.dayKey })),
    );
    const fresh = inWindow.filter((c) => !claimed.has(c.userId));

    for (let i = 0; i < fresh.length; i += batchSize) {
      if (i > 0 && clockMs() - startedAt > budgetMs) {
        // Решта без ключа дня: наступна хвилина вікна їх підбере. Лише
        // кількість, жодних даних людей.
        const left = fresh.length - i;
        count("time_budget", left);
        logger.warn({
          msg: "routine_streak_risk_sweep_time_budget",
          left,
          budgetMs,
        });
        break;
      }
      const pending = await evaluate(
        pool,
        fresh.slice(i, i + batchSize),
        result,
      );
      await sendAll(pending, result);
    }
    if (result.evaluated > 0) {
      logger.info({
        msg: "routine_streak_risk_sweep",
        inWindow: result.inWindow,
        evaluated: result.evaluated,
        sent: result.sent,
      });
    }
  } catch (err) {
    count("error");
    logger.warn({
      msg: "routine_streak_risk_sweep_failed",
      err: serializeError(err, { includeStack: false }),
    });
  }
  return result;
}

/**
 * Відправка пачки. `sent` рахуємо ПІСЛЯ успішного виклику: збій відправки
 * не маскується під успіх. Ключ при цьому не знімаємо: чи дійшло, ми не
 * знаємо, а дубль гірший за пропуск.
 */
async function sendAll(
  pending: readonly Pending[],
  result: StreakRiskSweepResult,
): Promise<void> {
  for (let i = 0; i < pending.length; i += SEND_CONCURRENCY) {
    await Promise.all(
      pending.slice(i, i + SEND_CONCURRENCY).map(async (p) => {
        try {
          await sendToUserQuietly(
            p.userId,
            {
              title: p.title,
              body: p.body,
              tag: p.tag,
              url: STREAK_AT_RISK_URL,
              data: { module: "routine" },
            },
            { module: "routine" },
          );
          result.sent++;
          count("sent");
        } catch (err) {
          count("error");
          logger.warn({
            msg: "routine_streak_risk_send_failed",
            userId: p.userId,
            err: serializeError(err, { includeStack: false }),
          });
        }
      }),
    );
  }
}

/**
 * Прочитати історію пачки (один запит на вид даних на ПАЧКУ), порахувати
 * вибірку, застовпити ключ і слот. Повертає готові до відправки сповіщення.
 */
async function evaluate(
  pool: Pool,
  fresh: readonly Candidate[],
  result: StreakRiskSweepResult,
): Promise<Pending[]> {
  const userIds = fresh.map((c) => c.userId);
  const [habitsByUser, skipsByUser] = await Promise.all([
    loadHabits(pool, userIds),
    loadSkips(pool, userIds),
  ]);
  const habitIds = [
    ...new Set([...habitsByUser.values()].flatMap((hs) => hs.map((h) => h.id))),
  ];
  // Нижня межа одна на пачку: найраніша доба серед її людей (різниця поясів
  // дає зайву добу в когось, що безпечно).
  const fromKey = fresh
    .map((c) => lookbackStartKey(c.clock.dayKey))
    .reduce((a, b) => (a < b ? a : b));
  const completionsByUser = await loadCompletions(
    pool,
    userIds,
    habitIds,
    fromKey,
  );

  const histories = new Map<string, UserStreakHistory>();
  const escalate = new Map<string, string[]>();
  for (const c of fresh) {
    const completions: Record<string, string[]> = {};
    for (const [id, keys] of Object.entries(
      completionsByUser.get(c.userId) ?? {},
    )) {
      completions[id] = notAfter(keys, c.clock.dayKey);
    }
    const history: UserStreakHistory = {
      todayKey: c.clock.dayKey,
      habits: habitsByUser.get(c.userId) ?? [],
      completions,
      skips: skipsByUser.get(c.userId) ?? {},
    };
    histories.set(c.userId, history);
    const ids = habitIdsNeedingFullHistory(history);
    if (ids.length > 0) escalate.set(c.userId, ids);
  }

  // Другий рівень: повна історія лише звичок, чия серія могла дійти до краю.
  const fullByUser = new Map<string, FullHistory>();
  if (escalate.size > 0) {
    const ids = [...new Set([...escalate.values()].flat())];
    const full = await loadCompletions(
      pool,
      [...escalate.keys()],
      ids,
      "0000-01-01",
    );
    for (const [userId, habits] of escalate) {
      const history = histories.get(userId)!;
      const completions: Record<string, string[]> = {};
      for (const id of habits) {
        completions[id] = notAfter(
          full.get(userId)?.[id] ?? [],
          history.todayKey,
        );
      }
      fullByUser.set(userId, { completions, skips: {} });
    }
  }

  // Які власні нагадування звичок справді надіслано: один запит на пачку.
  const sentReminders = await loadSentReminderKeys(
    pool,
    fresh.flatMap((c) =>
      recentOwnReminderKeys(
        histories.get(c.userId)!.habits,
        c.clock.hm,
        c.clock.dayKey,
      ).map((key) => ({ userId: c.userId, key })),
    ),
  );

  // Перший прохід: хто лишився зі зведенням після виключення власних нагадувань.
  const splits = new Map<
    string,
    { items: StreakAtRisk[]; retryable: boolean }
  >();
  for (const c of fresh) {
    try {
      const history = histories.get(c.userId)!;
      const raw = streaksAtRiskFor(history, fullByUser.get(c.userId));
      const mine = new Set(
        [...sentReminders]
          .filter((k) => k.startsWith(`${c.userId}|`))
          .map((k) => k.slice(c.userId.length + 1)),
      );
      splits.set(
        c.userId,
        withoutSentOwnReminders(
          raw,
          history.habits,
          c.clock.hm,
          c.clock.dayKey,
          mine,
        ),
      );
    } catch (err) {
      failUser(c, err);
    }
  }

  // «Берегти слот звичкам»: лише ті, кому зведення справді належить; один
  // пакетний набір запитів на пачку (див. `loadReserveData`).
  const reserved = await reservedForHabits(
    pool,
    fresh
      .filter(
        (c) => c.clock.cap > 0 && (splits.get(c.userId)?.items.length ?? 0) > 0,
      )
      .map((c) => ({ userId: c.userId, ...c.clock })),
  );

  const pending: Pending[] = [];
  for (const c of fresh) {
    const split = splits.get(c.userId);
    if (!split) continue;
    try {
      const outcome = await decide(
        pool,
        c,
        split.items.length > 0,
        split.retryable,
        reserved.has(c.userId),
      );
      result.evaluated++;
      if (outcome === "sent") {
        // Текст складається тут, де відомі назви; у лог він не потрапляє.
        // Метрику `sent` пише `sendAll` після успішної відправки.
        pending.push(buildPending(c, split.items));
      } else {
        count(outcome);
      }
    } catch (err) {
      failUser(c, err);
    }
  }
  return pending;
}

function failUser(c: Candidate, err: unknown): void {
  count("error");
  logger.warn({
    msg: "routine_streak_risk_user_failed",
    userId: c.userId,
    err: serializeError(err, { includeStack: false }),
  });
}

function buildPending(c: Candidate, items: readonly StreakAtRisk[]): Pending {
  const { title, body } = streakAtRiskNotificationContent(
    items,
    c.privacyMinimal ? "minimal" : "full",
  );
  return {
    userId: c.userId,
    tag: streakAtRiskNotifyKey(c.clock.dayKey),
    title,
    body,
  };
}

/**
 * Рішення для однієї людини: застовпити ключ дня й слот стелі. `sent`
 * означає «слати» (ключ і слот уже за нами).
 *
 * Нікого немає, але виключення власним нагадуванням скінчиться ще у вікні:
 * ключ НЕ займаємо (`own_reminder_wait`), довибір спробує знову.
 */
async function decide(
  pool: Pool,
  c: Candidate,
  hasItems: boolean,
  retryable: boolean,
  reserved: boolean,
): Promise<StreakRiskOutcome> {
  if (!hasItems && retryable) return "own_reminder_wait";
  // Ключ дня займаємо в усіх підсумках оцінки, і коли нікого, і коли немає
  // слота: так історію читаємо раз на добу, а не кожну хвилину вікна.
  if (!(await claimKey(pool, c.userId, c.clock.dayKey))) return "deduped";
  if (!hasItems) return "nobody";
  // Слот лишається звичкам, ключ дня зайнято: рішення на добу ухвалено.
  if (reserved) return "reserved_for_habits";
  let slot: string | null;
  try {
    slot = await claimBudgetSlot(pool, c.userId, c.clock.dayKey, c.clock.cap);
  } catch (err) {
    // Збій між claim ключа й відправкою не має з'їсти добу: знімаємо ключ,
    // який щойно поставили самі, щоб наступна хвилина вікна спробувала знову.
    try {
      await releaseKey(pool, c.userId, c.clock.dayKey);
    } catch (releaseErr) {
      logger.warn({
        msg: "routine_streak_risk_release_failed",
        userId: c.userId,
        err: serializeError(releaseErr, { includeStack: false }),
      });
    }
    throw err;
  }
  return slot ? "sent" : "cap_exhausted";
}
