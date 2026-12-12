/**
 * Зникла таблиця синку на вже підготовленому handle SQLite.
 *
 * `SERGEANT-WEB-1Q` / `1R` (прод 2026-11-26): вкладка жила годину, після сну
 * пристрою `sync_op_cursor` і `sync_op_outbox` зникли з-під handle, який уже
 * пройшов підготовку схеми. Підготовка кешується per-handle (`prepCache` у
 * `singleton.ts`), тож без скидання кешу кожен тік (раз на 20-60 с) знову
 * падав на тій самій таблиці й ішов у Sentry, аж до перезавантаження.
 *
 * Тепер перша така помилка кожного тексту за сесію йде в Sentry (причину
 * зникнення ще треба знайти, тож сигнал лишається), повтори йдуть лише
 * хлібною крихтою, а кеш підготовки скидається на кожну, щоб наступний тік
 * прогнав міграції наново.
 */

/** `no such table` від SQLite або власна перевірка `prepareClient`. */
export function isSchemaLossMessage(message: string): boolean {
  return (
    /no such table/i.test(message) ||
    message.includes("sync_op_outbox missing after running")
  );
}

type Capture = (error: unknown, context?: Record<string, unknown>) => void;

/**
 * `captureException` спільного контексту синку: звичайні помилки йдуть у
 * Sentry як були (контекст у `extra`), втрата схеми проходить через фільтр.
 */
export function createSchemaLossCapture(deps: {
  /** Скинути кеш підготовки поточного handle. */
  readonly invalidate: () => void;
  readonly sentry: {
    readonly captureException: (
      error: unknown,
      hint?: { extra: Record<string, unknown> },
    ) => void;
    readonly addSentryBreadcrumb: (breadcrumb: {
      category: string;
      level: "warning";
      message: string;
    }) => void;
  };
}): Capture {
  const reported = new Set<string>();
  return (error, context) => {
    const message = error instanceof Error ? error.message : String(error);
    if (isSchemaLossMessage(message)) {
      deps.invalidate();
      if (reported.has(message)) {
        deps.sentry.addSentryBreadcrumb({
          category: "storage",
          level: "warning",
          message: `sqlite: schema still missing, re-preparing: ${message}`,
        });
        return;
      }
      reported.add(message);
    }
    deps.sentry.captureException(
      error,
      context !== undefined ? { extra: context } : undefined,
    );
  };
}
