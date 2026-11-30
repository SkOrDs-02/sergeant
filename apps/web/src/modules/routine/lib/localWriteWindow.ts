/**
 * Last validated: 2026-10-08
 * Status: Active
 *
 * Вікно локального запису для «Рутини»: лічильник незавершених
 * dual-write-ів плюс епоха їх завершень.
 *
 * Навіщо це окремо від наявного seq-гварда. `sqliteReader` уже вміє не
 * давати СТАРОМУ оновленню кеша затерти новіший write-through (DCRUD-007b:
 * write-through піднімає `statePublishedSeq`, і оновлення, видане раніше,
 * мовчки викидає свій результат). Той гвард рахує порядок ВИДАЧІ, і саме
 * тому він не рятує від випадку нижче:
 *
 *   1. людина створює звичку — write-through кладе її в теплий кеш;
 *   2. dual-write ще летить у SQLite;
 *   3. стартує оновлення кеша — воно НОВІШЕ за write-through за порядком
 *      видачі, тож гвард його пропускає;
 *   4. читає воно порожню базу, бо вставка ще не дійшла, і публікує нуль
 *      звичок.
 *
 * Далі все тихо: звичка зникає зі стану, перейменування застосовується до
 * порожнього списку й не дає жодної операції, а `HabitDetailSheet` показує
 * стару назву через міст `lastGoodHabit`. Людина бачить створену звичку,
 * потім її назва перестає оновлюватись, потім вона пропадає.
 *
 * Заміри 2026-09-15 на гейті `deep-module-crud › routine`:
 * `routineWriteThrough seq=1 habits=1` → `routineRefresh seq=2 published=1
 * habits=0` (публікує) → `routineDualwrite applied 2` — вставка дійшла вже
 * після того, як її результат затерли нулем.
 *
 * Тому потрібен не порядок видачі, а причинність: знімок, прочитаний доки
 * бодай один локальний запис у польоті, СТАРШИЙ за оптимістичний стан, хай
 * коли б його видали. `sqliteReader` звіряє епоху до і після читання й
 * відкидає такий знімок — наступне оновлення (те, що йде одразу за
 * `applyRoutineDualWriteOps`) публікує вже повну картину.
 *
 * Гвард стоїть в обох читачах `sqliteReader`: і в `refreshSqliteRoutineState`,
 * і в `refreshSqliteCompletions`. Другий довго був без нього, і boot-refresh
 * нового акаунта (він чекає на відкриття sqlite-wasm) затирав першу відмітку
 * нулем: кільце 0/1 за ~15 с після «Виконано» (rel-15, 2026-10-08).
 *
 * Гвард діє лише на ТЕПЛИЙ кеш (`refreshedAt !== null`). Реплей журналу на
 * старті (`registerRoutineDualWriteContext` → `startRoutineRun` з
 * `next = null`) відкриває це вікно, а write-through не робить: кеш холодний,
 * захищати в ньому нічого. Відкинутий знімок тут лишив би `completions` з
 * `refreshedAt = null` на всю сесію (історії відміток немає, стріки нульові),
 * бо повторного читання немає, а pull власні операції пристрою відкидає.
 *
 * Чому це не спрацьовувало на `kvvfs`: там уся вистава вкладалась в один
 * тік і крок 3 просто не встигав вклинитись між 1 і 4. Гонка була завжди —
 * база в OPFS лише розсунула її на видиму ширину.
 *
 * Свідомий компроміс: відкинутий знімок НЕ перечитується. Поки людина пише
 * без упину, теплий кеш тримає її власний стан (тобто екран правдивий), а
 * зміни з іншого пристрою чекають наступного pull-у. Ціна — затримка
 * чужих змін; альтернатива — втрата своїх, і вона гірша. Якщо колись
 * знадобиться і те, і те, правильне місце — повтор читання після того, як
 * `pending` впав до нуля, а не послаблення цього гварда.
 */

let pending = 0;
let epoch = 0;
let idleWaiters: Array<() => void> = [];

/** Викликається, коли dual-write стає в чергу. */
export function beginRoutineLocalWrite(): void {
  pending += 1;
}

/** Викликається, коли dual-write завершився — успіхом чи ні. */
export function endRoutineLocalWrite(): void {
  pending = Math.max(0, pending - 1);
  epoch += 1;
  if (pending === 0 && idleWaiters.length > 0) {
    const release = idleWaiters;
    idleWaiters = [];
    for (const resolve of release) resolve();
  }
}

/**
 * Резолвиться, коли жодного локального запису в польоті (`pending === 0`), або
 * через `ceilingMs`, якщо запис завис (завислий запис не має тримати того, хто
 * чекає). Для перечитування кеша після реплею журналу: читання, зроблене доки
 * інший запис у польоті, гвард вище відкидає (див. `./sqliteWriter/replayRefresh.ts`).
 * Повертає `true`, коли дочекались тиші, і `false` по стелі.
 */
export function whenRoutineLocalWritesIdle(
  ceilingMs: number,
): Promise<boolean> {
  if (pending === 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      idleWaiters = idleWaiters.filter((w) => w !== onIdle);
      resolve(false);
    }, ceilingMs);
    const onIdle = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    idleWaiters.push(onIdle);
  });
}

/**
 * Знімок стану вікна для читача. Порівнюється до й після читання:
 * `pending > 0` з будь-якого боку або зсув `epoch` означають, що знімок
 * причинно застарілий.
 */
export interface RoutineLocalWriteMark {
  readonly pending: number;
  readonly epoch: number;
}

export function markRoutineLocalWrites(): RoutineLocalWriteMark {
  return { pending, epoch };
}

/** `true`, якщо між міткою і зараз міг статись локальний запис. */
export function routineLocalWritesMoved(mark: RoutineLocalWriteMark): boolean {
  return mark.pending > 0 || pending > 0 || epoch !== mark.epoch;
}

/** Test-only escape hatch. */
export function __resetRoutineLocalWriteWindowForTests(): void {
  pending = 0;
  epoch = 0;
  const release = idleWaiters;
  idleWaiters = [];
  for (const resolve of release) resolve();
}
