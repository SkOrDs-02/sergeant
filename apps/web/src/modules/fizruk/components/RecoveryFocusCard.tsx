/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Відновлення на «Моє тіло»: той самий підсумок, що на Огляді, з переходом
 * на карту мʼязів. Сама карта, легенда й зони живуть в «Атласі».
 */
import { Button } from "@shared/components/ui/Button";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { useAuthOptional } from "../../../core/auth/AuthContext";
import { isSyncableUserId } from "../../../core/syncEngine/syncableUserId";
import { useDailyLog } from "../hooks/useDailyLog";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";
import { useHeroRecovery } from "../hooks/useHeroRecovery";
import { useRecovery } from "../hooks/useRecovery";
import { useReplicaFreshness } from "../hooks/useReplicaFreshness";
import { useWorkouts } from "../hooks/useWorkouts";
import { HeroRecoveryBars } from "./dashboard/HeroRecoveryBars";
import { RecoveryHonestyNotes } from "./RecoveryHonestyNotes";

const t = fizrukPagesMessages.body;

export function RecoveryFocusCard({
  onOpenAtlas,
}: {
  onOpenAtlas: () => void;
}) {
  const rec = useRecovery();
  const { workouts } = useWorkouts();
  const { musclesUk } = useExerciseCatalog();
  const { entries: dailyLogEntries } = useDailyLog();
  const { rows, recoverByDate } = useHeroRecovery({
    rec,
    workouts,
    musclesUk,
    dailyLogEntries,
  });
  const freshness = useReplicaFreshness();
  const syncEnabled = isSyncableUserId(useAuthOptional()?.user?.id ?? "");

  return (
    <section
      aria-label={t.recovery}
      className="space-y-2 rounded-panel bg-fizruk-tint p-4 text-text"
    >
      <HeroRecoveryBars
        rows={rows}
        recoverByDate={recoverByDate}
        onOpenAtlas={onOpenAtlas}
      />
      {rec.wellbeingMult > 1.1 && (
        <p className="text-style-label">
          {rec.wellbeingMult >= 1.3 ? t.recoveryMuchSlower : t.recoverySlower}
        </p>
      )}
      <Button variant="text" className="-ml-2" onClick={onOpenAtlas}>
        {t.showOnBody}
      </Button>
      <RecoveryHonestyNotes
        freshness={freshness}
        wellbeing={rec.wellbeingSignal}
        syncEnabled={syncEnabled}
      />
    </section>
  );
}
