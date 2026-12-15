/**
 * Подія в Sentry, коли бут кешу Фініка (SQLite-читання чи дзеркало Mono)
 * не вдався.
 *
 * AI-CONTEXT: раніше збій буту лише логувався (`logger.warn`) або лишав
 * крихту, яка без події нікуди не доходить. Тож коли на iPhone знімок
 * хаба застряг на вчорашньому числі, у Sentry не було жодного сліду
 * (фідбек власника 2026-12-14). Бут повторюється на кожному фокусі
 * вкладки (`useRetryingBoot`), тому подія йде одна на вид буту за життя
 * сторінки, інакше стійкий збій засипав би проєкт. `WhenReady`, бо бут
 * часто падає раніше, ніж лениво завантажився SDK.
 *
 * Last validated: 2026-12-14
 * Status: Active
 */
import { captureExceptionWhenReady } from "../../../core/observability/sentry.js";

export type FinykBootKind = "sqlite-read" | "mono-mirror";

const reported = new Set<FinykBootKind>();

export function reportFinykBootFailure(
  kind: FinykBootKind,
  err: unknown,
): void {
  if (reported.has(kind)) return;
  reported.add(kind);
  captureExceptionWhenReady(
    err instanceof Error ? err : new Error(String(err)),
    {
      level: "warning",
      tags: {
        "finyk.boot.failed": kind,
        "finyk.boot.error_name": err instanceof Error ? err.name : "unknown",
      },
    },
  );
}

/** Test helper: дозволити повторну подію між спеками. */
export function __resetFinykBootFailureReportsForTests(): void {
  reported.clear();
}
