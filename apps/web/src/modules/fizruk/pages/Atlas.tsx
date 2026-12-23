/**
 * Last validated: 2026-08-02
 * Status: Active
 */
import { useMemo } from "react";
import { BodyAtlas } from "../components/BodyAtlas";
import { InjurySection } from "../components/InjurySection";
import { buildAtlasData } from "../lib/atlasData";
import { useRecovery } from "../hooks/useRecovery";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";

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

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <h1 className="sr-only">{fizrukPagesMessages.references.atlas}</h1>
        <BodyAtlas data={atlasData} focusMuscleId={focusMuscleId} />

        <InjurySection onOpenBody={onOpenBody} />
      </div>
    </div>
  );
}
