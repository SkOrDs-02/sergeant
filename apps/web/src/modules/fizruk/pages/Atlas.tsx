/**
 * Last validated: 2026-08-02
 * Status: Active
 */
import { useMemo } from "react";
import { BodyAtlas } from "../components/BodyAtlas";
import { InjurySection } from "../components/InjurySection";
import { buildAtlasData } from "../lib/atlasData";
import { useRecovery } from "../hooks/useRecovery";
import { Card } from "@shared/components/ui/Card";

interface AtlasProps {
  /** Перехід на «Моє тіло» — там живе єдиний пікер зон болю (див. шапку
   *  `InjurySection`). Тут секція лише читає активні позначки. */
  onOpenBody?: (() => void) | undefined;
  /**
   * Спека `fizruk-hero-recovery-bars.md` рішення 4 — атласна зона (або
   * зона травми), на яку веде тап по рядку hero. Прокинуто в
   * `<BodyAtlas>`, яка сама вирішує, чи вміє її підсвітити.
   */
  focusMuscleId?: string | undefined;
}

export function Atlas({ onOpenBody, focusMuscleId }: AtlasProps = {}) {
  const rec = useRecovery();

  // Memoized per `rec.by` so the SVG gets identity-stable input across
  // storage / BroadcastChannel ticks that don't change the recovery snapshot.
  const atlasData = useMemo(() => buildAtlasData(rec.by), [rec.by]);
  const hasData = Object.values(atlasData).some(
    (row) => row?.daysSince != null,
  );

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-3">
        <Card
          as="section"
          tone="fizruk"
          prominence={hasData ? "hero" : "panel"}
          padding="none"
          className="relative overflow-hidden"
          aria-label="Атлас мʼязів"
        >
          <div className="relative flex flex-wrap items-center justify-between px-3 py-1">
            <h1 className="text-style-title font-bold text-text">
              Стан відновлення
            </h1>
            <details>
              <summary className="text-style-caption focus-ring cursor-pointer min-h-[44px] py-3">
                Як читати карту
              </summary>
              <p className="text-style-body text-text mt-2">
                Карта втоми, давності тренувань і обʼєму по групах мʼязів.
              </p>
            </details>
          </div>
        </Card>

        <Card padding="sm">
          <BodyAtlas data={atlasData} focusMuscleId={focusMuscleId} />
        </Card>

        <InjurySection onOpenBody={onOpenBody} />
      </div>
    </div>
  );
}
