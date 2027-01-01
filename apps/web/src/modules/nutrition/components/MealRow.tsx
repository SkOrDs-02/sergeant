/**
 * Last validated: 2026-05-20
 * Status: Active
 */
import { useEffect, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Measure } from "@shared/components/ui/Measure";
import { type Meal } from "@sergeant/nutrition-domain";
import {
  focusNeighborRow,
  focusRowProps,
  focusRowTargetProps,
} from "@shared/lib/ui/focusFallback";
import { messages } from "@shared/i18n/uk";
import { getMealThumbnailBlob } from "../lib/mealPhotoStorage";

function MealThumb({ mealId }: { mealId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | undefined;
    (async () => {
      const b = await getMealThumbnailBlob(mealId);
      if (b) {
        u = URL.createObjectURL(b);
        setUrl(u);
      }
    })();
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [mealId]);
  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      width="40"
      height="40"
      className="w-10 h-10 rounded-lg object-cover shrink-0"
    />
  );
}

interface MealRowProps {
  meal: Meal;
  /** Немає: видалення лишається за свайпом і аркушем прийому. */
  onRemove?: (() => void) | undefined;
  onEdit?: (() => void) | undefined;
  /** `false`: час уже стоїть у заголовку прийому. */
  showTime?: boolean;
}

export function MealRow({
  meal,
  onRemove,
  onEdit,
  showTime = true,
}: MealRowProps) {
  const mac = meal.macros ?? {
    kcal: null,
    protein_g: null,
    fat_g: null,
    carbs_g: null,
  };
  const macroSource = String(meal?.macroSource || "manual");
  const sourceLabel =
    macroSource === "photoAI" || macroSource === "chatAI"
      ? "Сержант"
      : macroSource === "recipeAI"
        ? "рецепт Сержанта"
        : macroSource === "productDb"
          ? "продукт"
          : macroSource === "recipe"
            ? "рецепт"
            : "";
  // Походження КБЖВ текстом у мета-рядку, без значка й гліфа Сержанта
  // (мова H: іконок у рядках немає).
  const meta = [
    showTime ? meal.time : null,
    meal.amount_g != null && meal.amount_g > 0
      ? `${Math.round(meal.amount_g)} г`
      : null,
    sourceLabel || null,
  ].filter(Boolean);
  return (
    <div className="flex items-center gap-3 py-2.5 group" {...focusRowProps}>
      <MealThumb mealId={meal.id} />
      <button
        type="button"
        onClick={onEdit}
        disabled={!onEdit}
        {...focusRowTargetProps}
        className={cn(
          "flex flex-1 min-w-0 flex-wrap items-baseline justify-end gap-x-3 gap-y-1 rounded-lg text-left focus-ring",
          onEdit ? "cursor-pointer" : "cursor-default",
        )}
      >
        <span className="flex min-w-[min(100%,112px)] flex-[1_1_min-content] flex-col">
          <span className="text-style-body font-semibold text-text wrap-break-word">
            {meal.name}
          </span>
          <span className="flex flex-wrap gap-x-2 text-style-caption text-muted">
            {meta.map((part) => (
              <span
                key={part as string}
                title={part === sourceLabel ? "Походження КБЖВ" : undefined}
              >
                {part}
              </span>
            ))}
            {mac.protein_g != null && (
              <span>
                Б <Measure value={Math.round(mac.protein_g)} unit="г" />
              </span>
            )}
            {mac.fat_g != null && (
              <span>
                Ж <Measure value={Math.round(mac.fat_g)} unit="г" />
              </span>
            )}
            {mac.carbs_g != null && (
              <span>
                В <Measure value={Math.round(mac.carbs_g)} unit="г" />
              </span>
            )}
          </span>
        </span>
        {mac.kcal != null && (
          <Measure
            value={Math.round(mac.kcal)}
            unit="ккал"
            tone="inherit"
            className="shrink-0 text-style-body font-medium text-text tabular-nums"
          />
        )}
      </button>
      {onRemove && (
        <Button
          variant="ghost"
          size="xs"
          iconOnly
          onClick={(e) => {
            // Кнопка зникне разом із рядком; фокус переносимо на сусіда ДО
            // видалення, інакше він падає на <body> (аудит ux-08).
            focusNeighborRow(e.currentTarget);
            onRemove();
          }}
          aria-label={messages.nutrition.mealRow.deleteAria.replace(
            "{name}",
            meal.name,
          )}
          className="text-muted hover:text-danger-strong pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus/45"
        >
          <Icon name="close" size="sm" aria-hidden />
        </Button>
      )}
    </div>
  );
}
