/**
 * Панель модулів хаба (мова H, redesign v3): рядки 44 px у панелі -
 * свотч 10 px у hue модуля, назва, бар 5 px (лише коли значення не нуль) і
 * значення дня табличними цифрами. Заміна рейка пігулок під шапкою; тап по
 * рядку відкриває модуль.
 *
 * Показуємо тільки увімкнені в налаштуваннях модулі.
 *
 * Last validated: 2026-11-19
 * Status: Active
 */
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useMemo } from "react";
import { cn } from "@shared/lib/ui/cn";
import { hapticTap } from "@shared/lib/adapters/haptic";
import { openHubModule } from "@shared/lib/modules/hubNav";
import { MODULE_LABELS } from "@shared/lib/modules/moduleLabels";
import { coreMessages } from "@shared/i18n/uk.core";
import { isFinykBalanceHidden } from "@finyk/lib/balanceVisibility";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import {
  MODULE_HUE,
  MODULE_ORDER,
  readModuleFact,
  readModulePreview,
} from "@shared/lib/modules/moduleFacts";

export interface ModulePanelProps {
  activeModules: readonly string[];
  /** Тік сховища з батька: перечитати значення після запису в модулі. */
  storageBump?: number | undefined;
}

export function ModulePanel({ activeModules, storageBump }: ModulePanelProps) {
  const balanceHidden = isFinykBalanceHidden();
  // Знімок Фініка дійсний лише в день запису: о київській півночі рядок
  // має перечитатись, навіть якщо в сховище ніхто не писав.
  const kyivNow = useKyivDayNow();
  const rows = useMemo(() => {
    void storageBump;
    void kyivNow;
    return MODULE_ORDER.filter((id) => activeModules.includes(id)).map(
      (id) => ({
        id,
        preview: readModulePreview(id),
      }),
    );
  }, [activeModules, storageBump, kyivNow]);
  if (!rows.length) return null;

  return (
    <nav aria-label={coreMessages.hub.moduleRail} data-testid="module-panel">
      <div className="mb-1 hidden xl:block">
        <SectionHeading as="h2" size="lg" variant="muted">{coreMessages.hub.moduleRail}</SectionHeading>
      </div>
      <ul className="rounded-panel bg-panel px-4">
        {rows.map(({ id, preview }, i) => {
          const label = MODULE_LABELS[id];
          const progress =
            typeof preview.progress === "number"
              ? Math.max(0, Math.min(100, preview.progress))
              : null;
          return (
            <li key={id} className={cn(i > 0 && "border-t border-line")}>
              <button
                type="button"
                aria-label={`Перейти до модуля ${label}`}
                onClick={() => {
                  hapticTap();
                  openHubModule(id, undefined, "module_rail");
                }}
                className="flex h-11 w-full items-center gap-3 text-left focus-ring"
              >
                <span
                  aria-hidden
                  className={cn(
                    "h-2.5 w-2.5 shrink-0 rounded-mark",
                    MODULE_HUE[id],
                  )}
                />
                <span className="w-24 shrink-0 truncate text-style-body font-semibold text-text">
                  {label}
                </span>
                {/* Порожня доріжка при нулі читалась як «немає даних» у всіх
                    чотирьох рядках (redesign v3.1, Д3), тож бар зʼявляється
                    лише з першим ненульовим значенням. */}
                <span
                  aria-hidden
                  data-testid={progress ? "module-panel-bar" : undefined}
                  className={cn(
                    "h-[5px] flex-1 overflow-hidden rounded-sm",
                    progress && "bg-track",
                  )}
                >
                  {progress ? (
                    <span
                      className={cn("block h-full", MODULE_HUE[id])}
                      style={{ width: `${progress}%` }}
                    />
                  ) : null}
                </span>
                {/* Мінімум, а не стала ширина: «2 трен. за тиж.» не
                    влазить у 80 px, а смуга ліворуч гнучка й поступиться. */}
                <span className="min-w-20 shrink-0 whitespace-nowrap text-right text-style-body font-medium tnum text-text">
                  {readModuleFact(id, preview, balanceHidden) ?? "–"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
