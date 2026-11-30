/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Чип приладу страви й чип-попередження «Потрібна духовка» (спека
 * `docs/work/specs/nutrition-kitchen-equipment.md`). Один компонент на
 * рецепт, денний і тижневий план. Чи прилад «чужий» (`missing`), вирішує
 * не модель: сервер рахує на момент генерації, а при показі `missing`
 * перераховується за поточною технікою (`readEquipment`); тут лише показ.
 */
import { Badge } from "@shared/components/ui/Badge";
import { cn } from "@shared/lib/ui/cn";
import type { EquipmentView } from "../lib/equipmentDisplay";

interface EquipmentBadgesProps {
  equipment: EquipmentView | null;
  className?: string | undefined;
}

export function EquipmentBadges({
  equipment,
  className,
}: EquipmentBadgesProps) {
  if (!equipment) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {equipment.missing ? (
        // Прилад поза списком: лише чип-попередження, подвійний чип («Плита»
        // і «Потрібна плита») шумить.
        <Badge variant="warning" size="xs">
          {equipment.missingLabel}
        </Badge>
      ) : (
        <Badge variant="nutrition" size="xs">
          {equipment.label}
        </Badge>
      )}
    </span>
  );
}
