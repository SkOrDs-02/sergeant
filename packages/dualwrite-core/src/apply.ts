/**
 * Shared dual-write types (ADR-0073, крок 1). The op-loop itself lives in
 * `createApplyOps.ts` — these types are its public request/result shape.
 *
 * AI-CONTEXT: цей пакет — дім generic dual-write фреймворку для 4 модульних
 * пайплайнів (finyk/fizruk/nutrition/routine, web + mobile). Він МУСИТЬ
 * лишатися вільним від DOM/React-Native/Sentry залежностей — усе платформне
 * (логер, телеметрія, uuid) інʼєктується споживачем (ADR-0073 § Risks #2).
 */

export interface ApplyDualWriteOptions {
  readonly userId: string;
  readonly clientTs: string;
  readonly logger?: DualWriteLogger | undefined;
  /**
   * `true` для реплею журналу після обриву: адаптер не має застосовувати
   * скорочення «рядок не змінився», бо попередній прогін міг записати рядок
   * локально, але не дописати outbox.
   */
  readonly replay?: boolean | undefined;
}

export type DualWriteLogger = (
  level: "warn" | "info",
  message: string,
  meta?: Record<string, unknown>,
) => void;

export interface ApplyDualWriteResult {
  readonly applied: number;
  readonly errored: number;
  readonly skipped: number;
}

/**
 * Причини, з яких fire-and-forget dual-write пропускається без застосування
 * жодної операції. Спільні для всіх модульних пайплайнів.
 */
export type DualWriteSkipReason =
  "context-unset" | "no-ops" | "user-id-missing" | "sqlite-unavailable";

/**
 * Результат одного fire-and-forget dual-write прогону: або застосовано (з
 * підсумком `ApplyDualWriteResult`), або пропущено з причиною. Канонічний дім
 * для 4 модульних пайплайнів (finyk/fizruk/nutrition/routine) — раніше
 * дублювався в кожному `sqliteWriter/index.ts`.
 */
export type DualWriteOutcome =
  | { status: "applied"; result: ApplyDualWriteResult }
  | { status: "skipped"; reason: DualWriteSkipReason };

/**
 * Generic outcome type for apply operations.
 */
export type ApplyOutcome = "applied" | "skipped";
