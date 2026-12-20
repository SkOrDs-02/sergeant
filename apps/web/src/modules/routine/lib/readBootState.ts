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
 * збій: на збої порожній стан правдивий, бо читати нема звідки).
 *
 * ДВІ стелі, і вони різні (ревʼю 2026-11-29, D2). `GATE_CEILING_MS` відраховується
 * від очікування (імпорт модуля) і відпускає ЛИШЕ гейт порожнього стану, коли
 * boot так і не стартує (повільний `/me`). `BOOT_CEILING_MS` відраховується від
 * СТАРТУ буту й дає рішення (`settled`) для шляху запису. Раніше одна стеля від
 * імпорту «вирішувала» boot до його старту: опи лягали на диск раніше за SELECT.
 *
 * Шлях ЗАПИСУ використовує лише рішення буту (`whenRoutineReadBootSettled`):
 * dual-write не торкається диска, доки boot не відкрив і не мігрував базу.
 * Захист whole-blob рядків (порядок, prefs) від запису з холодного стану
 * від цього вікна НЕ залежить: він прив'язаний до `isRoutineStateDiskLoaded`.
 *
 * AI-DANGER: файл без runtime-імпортів навмисно. Його читають компоненти
 * Огляду / Звичок / Статистики й writer; будь-яке зайве ребро перекроює чанки.
 */

/** Скільки максимум тримаємо «завантажую», якщо boot так і не стартував. */
export const ROUTINE_READ_BOOT_CEILING_MS = 8_000;
/** Скільки максимум чекаємо рішення буту ПІСЛЯ його старту. */
export const ROUTINE_READ_BOOT_RUN_CEILING_MS = 8_000;

let expected = false;
let started = false;
let settled = false;
let gateReleased = false;
let exhausted = false;
let version = 0;
let userGeneration = 0;

/** Відрізняє зміну акаунта від очікування старту першого читання. */
export function routineReadUserGeneration(): number {
  return userGeneration;
}

/** Стеля показу порожнього екрана не означає готовності даних. */
export function routineReadAwaitingData(): boolean {
  return expected && !settled;
}
let timer: ReturnType<typeof setTimeout> | null = null;
let runTimer: ReturnType<typeof setTimeout> | null = null;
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

/** Стеля гейта від очікування: відпускає лише порожній стан, не шлях запису. */
function armCeiling(): void {
  if (timer !== null || settled || gateReleased || !expected) return;
  timer = setTimeout(() => {
    timer = null;
    gateReleased = true;
    notify();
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
  if (started) return;
  started = true;
  expectRoutineReadBootNow();
  if (!settled && runTimer === null) {
    runTimer = setTimeout(() => {
      runTimer = null;
      settleRoutineReadBoot();
    }, ROUTINE_READ_BOOT_RUN_CEILING_MS);
  }
}

/** Перше рішення boot-у: дані прочитано або читати не вдалося. */
export function settleRoutineReadBoot(): void {
  if (settled) return;
  settled = true;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (runTimer !== null) {
    clearTimeout(runTimer);
    runTimer = null;
  }
  const release = waiters;
  waiters = [];
  for (const resolve of release) resolve();
  notify();
}

/**
 * Повтори читання диска вичерпано (`boot-retries-exhausted`): цієї сесії диск
 * Рутини не прочитано. Це окремий стан від «ще читається»: імпорт бекапу не
 * має обіцяти «скоро», а чесно сказати, що читання не вдалося. Стелі часу
 * немає навмисно: replace поверх непрочитаного диска небезпечний.
 */
export function markRoutineReadBootExhausted(): void {
  if (exhausted) return;
  exhausted = true;
  notify();
}

export function isRoutineReadBootExhausted(): boolean {
  return exhausted;
}

/**
 * Користувач змінився без reload (гість → акаунт): read-path перебутовується,
 * тож «вирішено» й «вичерпано» гостя не діють. Очікувачів запису відпускаємо
 * (їхні опи підуть у нову партицію після нового рішення, а не повиснуть).
 */
export function resetRoutineReadBootForUserChange(): void {
  userGeneration++;
  settled = false;
  started = false;
  gateReleased = false;
  exhausted = false;
  expected = true;
  if (runTimer !== null) {
    clearTimeout(runTimer);
    runTimer = null;
  }
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  const release = waiters;
  waiters = [];
  for (const resolve of release) resolve();
  armCeiling();
  notify();
}

/** `true`, доки порожній стан показувати рано. */
export function isRoutineReadBootPending(): boolean {
  return expected && !settled && !gateReleased;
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
  gateReleased = false;
  exhausted = false;
  version = 0;
  userGeneration = 0;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (runTimer !== null) {
    clearTimeout(runTimer);
    runTimer = null;
  }
  // Завислі очікувачі відпускаємо: інакше їхні записи тримали б наступний тест.
  const release = waiters;
  waiters = [];
  for (const resolve of release) resolve();
  listeners.clear();
}
