/**
 * Панель модулів хаба (мова H, redesign v3): рядки 44 px у панелі -
 * свотч 8 px у hue модуля, назва і значення дня табличними цифрами. Бар
 * знято 2026-12-22: він повторював число поруч. Заміна рейка пігулок під шапкою; тап по
 * рядку відкриває модуль.
 *
 * Показуємо тільки увімкнені в налаштуваннях модулі.
 *
 * Last validated: 2026-12-22
 * Status: Active
 */
import { useMemo } from "react";
import { cn } from "@shared/lib/ui/cn";
import { hapticTap } from "@shared/lib/adapters/haptic";
import {
  openHubModule,
  openHubModuleWithAction,
} from "@shared/lib/modules/hubNav";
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
const nextActions = {
  routine: { label: "Додати звичку", action: "add_habit" },
  nutrition: { label: "Записати їжу", action: "add_meal" },
  fizruk: { label: "Почати тренування", action: "start_workout" },
} as const;

export interface ModulePanelProps {
  activeModules: readonly string[];
  /** Тік сховища з батька: перечитати значення після запису в модулі. */
  showingPurchase?: boolean;
  /** Витрати дня вже стоять у hero, тож рядок Фініка їх не повторює. */
  spendInHero?: boolean;
  storageBump?: number | undefined;
}

export function ModulePanel({
  activeModules,
  storageBump,
  showingPurchase,
  spendInHero = false,
}: ModulePanelProps) {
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
      <ul className="rounded-panel bg-panel px-4">
        {rows.map(({ id, preview }, i) => {
          const label = MODULE_LABELS[id];
          const next =
            showingPurchase && id !== "finyk" ? nextActions[id] : null;
          return (
            <li key={id} className={cn(i > 0 && "border-t border-line")}>
              <button
                type="button"
                aria-label={
                  showingPurchase
                    ? `${label}: ${next?.label ?? coreMessages.actions.open}`
                    : `Перейти до модуля ${label}`
                }
                onClick={() => {
                  hapticTap();
                  if (next) {
                    openHubModuleWithAction(id, next.action, "module_rail");
                    return;
                  }
                  openHubModule(id, undefined, "module_rail");
                }}
                className="flex min-h-11 flex-wrap w-full items-center gap-3 text-left focus-ring"
              >
                <span
                  aria-hidden
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-mark",
                    MODULE_HUE[id],
                  )}
                />
                <span className="min-w-0 grow text-style-body font-semibold text-text">
                  {label}
                </span>
                <span className="max-w-full break-words text-right text-style-body font-medium tnum text-text">
                  {showingPurchase
                    ? (next?.label ?? coreMessages.actions.open)
                    : spendInHero && id === "finyk" && preview.main !== null
                      ? null
                      : (readModuleFact(id, preview, balanceHidden) ?? "–")}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
