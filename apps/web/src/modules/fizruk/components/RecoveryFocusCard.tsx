/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Відновлення на «Моє тіло»: той самий підсумок, що на Огляді, з кнопкою
 * на атлас. Сама фігура, легенда й зони живуть в «Стані мʼязів».
 */
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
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
      <Button variant="outline" className="mt-2 w-full" onClick={onOpenAtlas}>
        <Icon name="body" size="lg" aria-hidden />
        {t.openAtlas}
      </Button>
      <RecoveryHonestyNotes
        freshness={freshness}
        wellbeing={rec.wellbeingSignal}
        syncEnabled={syncEnabled}
      />
    </section>
  );
}
