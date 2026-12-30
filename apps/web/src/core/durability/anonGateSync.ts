/**
 * Last validated: 2026-12-09
 * Status: Active
 */
import { markSyncBootPending } from "../syncEngine/initialPullState";
import { markAnonGate } from "./anonPartitionShadow";
import { trackAnonymousHandoff } from "./anonymousLeftoversOnLogout";
import { repairStuckOutboxForUser } from "./anonymousOutboxRepair.js";

/**
 * Піднімає обидва sync-runtime для автентифікованого юзера — незалежно від
 * того, чим скінчився перенос анонімних даних.
 *
 * AI-DANGER: не переносити назад у success-гілку `kickoff`. Історія обох
 * дір (browser QA 2026-08-04, Obs-009):
 *
 *   - **reader** підіймався ЛИШЕ в `.then()` переносу. Якщо
 *     `migrateAnonymousDataToProfile` падав, reader не стартував узагалі, а
 *     «Перенести пізніше» лише ховає блокуючий екран — сесія тихо жила без
 *     жодного `pull`, тобто зміни з інших пристроїв не приїжджали.
 *   - **writer** мав єдиний call-site у самому переносі, ще й ПІСЛЯ раннього
 *     `return` для `snapshot.length === 0`. Тому вхід на пристрої без
 *     анонімних даних (звичайний вхід на новому девайсі) не стартував
 *     writer, і `sync_op_outbox` — куди пише кожен модульний sqliteWriter —
 *     не дренився всю сесію.
 *
 * `switchSqliteUser` тут обовʼязковий і має бути ПЕРЕД boot-ом: якщо перенос
 * впав посеред cleanup-фази, активна партиція могла лишитись анонімною, а
 * runtime резолвить клієнта на кожному тіку — тоді серверні рядки юзера
 * лягли б у анонімну базу. Виклик ідемпотентний (early-return на тому ж
 * ключі), тож на успішному шляху це no-op. Швидкий шлях передає
 * `switchPartition: false`: він уже перемкнув партицію сам, до рендера дітей.
 */
export async function bootSyncForUser(
  userId: string,
  { switchPartition = true }: { switchPartition?: boolean } = {},
): Promise<void> {
  try {
    if (switchPartition) {
      const sqlite = await import("../db/sqlite.js");
      await sqlite.switchSqliteUser(userId);
    }
    const sync = await import("../syncEngine/singleton.js");
    await Promise.all([
      sync.bootSyncEngineReader(),
      sync.bootSyncEngineWriter(),
    ]);
  } catch {
    // Обидва boot-и мають власний catch-all із Sentry-репортом; сюди долітає
    // хіба збій `switchSqliteUser`. Ковтаємо: ми у `finally`, і неспійманий
    // reject тут зламав би гейт, який щойно відпрацював коректно.
  }
}

/**
 * Відкриває партицію користувача перед тим, як гейт віддасть їй модулі після
 * «Перенести пізніше»: перенос міг упасти, лишивши активною анонімну. На
 * відміну від `bootSyncForUser` збій НЕ ковтається: без своєї партиції
 * записи лягли б не туди.
 *
 * Кеші модулів перечитуємо тут же: до входу вони наповнились гостьовими
 * рядками, і Головна показувала б запис, якого в цій партиції нема, доки
 * людина не перезавантажить сторінку. Збій перечитування записам не шкодить.
 */
export async function openProfilePartition(userId: string): Promise<void> {
  const sqlite = await import("../db/sqlite.js");
  await sqlite.switchSqliteUser(userId);
  const client = (await sqlite.getSqliteDb()).migrationClient();
  const { migrateModuleSchemas } =
    await import("./anonymousPartitionPreflight.js");
  await migrateModuleSchemas(client);
  try {
    const [{ refreshCachesAfterPull }, { CLIENT_PULL_SUPPORTED_TABLES }] =
      await Promise.all([
        import("../syncEngine/refreshCachesAfterPull.js"),
        import("../syncEngine/applyPullOp.js"),
      ]);
    await refreshCachesAfterPull(
      client,
      userId,
      new Set(CLIENT_PULL_SUPPORTED_TABLES),
    );
  } catch {
    // Застарілий екран до перезавантаження кращий за закритий застосунок.
  }
}

const fastPathInFlight = new Map<string, Promise<void>>();

/**
 * Швидкий шлях (спека `anonymous-migration-fast-path.md`, PR3): прапорець
 * CLEAN доводить, що анонімних рядків нема, тож розвідки нема: анонімний файл
 * не відкривається, `switchSqliteUser(null)` не викликається.
 *
 * AI-DANGER: перемикання на партицію користувача робимо САМІ й дітей не
 * рендеримо, доки воно не завершилось. `activeUserKey` стартує з `anon`, а
 * `AuthContext` партицію не перемикає (лише скидає на виході), тож діти, що
 * зрендерились би раніше, читали б і писали в анонімну партицію й анонімний
 * KV (його записи потім перетирають налаштування акаунта, `kvStoreBoot.ts`).
 * `switchSqliteUser` також перечитує KV warm-cache.
 *
 * Повертає проміс саме перемикання: гейт чекає на нього, а ремонт черги й
 * boot синку їдуть далі у фоні, у порядку повного шляху (перемикання,
 * ремонт, reader/writer; інваріант 6: синк піднімається рівно раз).
 * Single-flight на користувача: StrictMode запускає ефект двічі підряд.
 *
 * Handoff позначаємо так само, як порожня гілка повного шляху: CLEAN довів,
 * що за цим акаунтом нема ні рядків, ні claim, тож вихід не платить за
 * зайве перемикання на анонімну партицію (`anonymousLeftoversOnLogout`).
 * Збій перемикання знімає позначку.
 */
export function runFastPath(userId: string): Promise<void> {
  const existing = fastPathInFlight.get(userId);
  if (existing) return existing;
  markSyncBootPending();
  const switched = import("../db/sqlite.js")
    .then((sqlite) => sqlite.switchSqliteUser(userId))
    .then(() => markAnonGate("anon-gate:probe-skipped"));
  trackAnonymousHandoff(userId, switched);
  const background = switched
    .then(async () => {
      // Інваріант 6: синк піднімається навіть тоді, коли ремонт черги впав.
      await repairStuckOutboxForUser(userId).catch(() => undefined);
      await bootSyncForUser(userId, { switchPartition: false });
    })
    .catch(() => {
      // Збій перемикання бачить гейт через `switched` і йде повною розвідкою.
    })
    .finally(() => {
      fastPathInFlight.delete(userId);
    });
  void background;
  fastPathInFlight.set(userId, switched);
  return switched;
}

/** Test-only. */
export function __resetAnonGateSyncForTests(): void {
  fastPathInFlight.clear();
}
