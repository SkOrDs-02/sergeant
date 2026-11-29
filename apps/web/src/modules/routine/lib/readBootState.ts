/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Фаза локального read-boot Рутини: «база ще не дала першого рішення».
 *
 * AI-CONTEXT: до першого читання SQLite теплий кеш порожній, тож екрани
 * малювали «Звичок ще немає» (гість із наявними звичками бачив це ~3,3 с після
 * кожного перезавантаження: `/me` → відкриття бази → міграції → читання,
 * заміри на продакшн-збірці 2026-11-29). Для залогіненого це закривала фаза
 * першого pull (`initialPullState`, журнал 2026-11-26 п.4), але вона стартує
 * лише з сесією. Цей стан — те саме для всіх, зокрема гостя: `pending` від
 * моменту, коли модуль очікує read-boot, до його першого рішення (успіх АБО
 * збій: на збої порожній стан правдивий, бо читати нема звідки). Стеля
 * `CEILING_MS` не дає застрягти, коли boot так і не стартує (повільний `/me`,
 * зависла база).
 *
 * Те саме вікно використовує шлях ЗАПИСУ: dual-write не застосовує опи, доки
 * boot не прочитав диск (`whenRoutineReadBootSettled`), інакше запис у
 * холодний кеш затирав порядок і prefs наявних звичок (див.
 * `sqliteReader.ts` → `rebaseColdWrite`).
 *
 * AI-DANGER: файл без runtime-імпортів навмисно. Його читають компоненти
 * Огляду / Звичок / Статистики й writer; будь-яке зайве ребро перекроює чанки.
 */

/** Скільки максимум тримаємо «завантажую», якщо boot так і не дав рішення. */
export const ROUTINE_READ_BOOT_CEILING_MS = 8_000;

let expected = false;
let started = false;
let settled = false;
let version = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let waiters: Array<() => void> = [];
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      /* підписник не має ламати шлях читання */
    }
  }
}

function armCeiling(): void {
  if (timer !== null || settled || !expected) return;
  timer = setTimeout(() => {
    timer = null;
    settleRoutineReadBoot();
  }, ROUTINE_READ_BOOT_CEILING_MS);
}

/**
 * Модуль очікує read-boot: з цього моменту порожній стан замінює «завантажую».
 * Викликається на module-scope хука буту (вантажиться разом з модулем).
 */
export function expectRoutineReadBootNow(): void {
  if (expected || settled) return;
  expected = true;
  armCeiling();
  notify();
}

/** `bootSqliteReadPath` фактично стартував (userId відомий). */
export function markRoutineReadBootStarted(): void {
  started = true;
  expectRoutineReadBootNow();
}

/** Перше рішення boot-у: дані прочитано або читати не вдалося. */
export function settleRoutineReadBoot(): void {
  if (settled) return;
  settled = true;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  const release = waiters;
  waiters = [];
  for (const resolve of release) resolve();
  notify();
}

/** `true`, доки порожній стан показувати рано. */
export function isRoutineReadBootPending(): boolean {
  return expected && !settled;
}

/**
 * Для шляху запису: резолвиться, коли boot прочитав диск. Якщо boot ще не
 * стартував (немає userId, а отже й контексту dual-write) або вже завершився,
 * не чекає: нічого, під що ставати в чергу.
 */
/** `true`, коли шлях запису має чекати boot (стартував, ще без рішення). */
export function isRoutineReadBootBlockingWrites(): boolean {
  return started && !settled;
}

export function whenRoutineReadBootSettled(): Promise<void> {
  if (!started || settled) return Promise.resolve();
  return new Promise<void>((resolve) => {
    waiters.push(resolve);
  });
}

export function getRoutineReadBootVersion(): number {
  return version;
}

export function subscribeRoutineReadBoot(listener: () => void): () => void {
  listeners.add(listener);
  armCeiling();
  return () => {
    listeners.delete(listener);
  };
}

/** Test-only: повний скид. */
export function __resetRoutineReadBootStateForTests(): void {
  expected = false;
  started = false;
  settled = false;
  version = 0;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  waiters = [];
  listeners.clear();
}
