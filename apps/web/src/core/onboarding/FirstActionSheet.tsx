/** Status: Active */
import { useEffect, useMemo, useState } from "react";
import {
  getOnboardingGoals,
  rankFirstActionCandidates,
} from "@sergeant/shared";
import { NavRow } from "@shared/components/ui/NavRow";
import { messages } from "@shared/i18n/uk";
import { webKVStore } from "@shared/lib/storage/storage";
import { trackEvent, ANALYTICS_EVENTS } from "../observability/analytics";
import { clearFirstActionPending, getVibePicks } from "./vibePicks";
import { PresetSheet, getPresetModule } from "./PresetSheet";
import type { ModuleId } from "./presetApply";

const COPY = messages.firstAction;

/** Порядок рядків: від найкоротшого запису. */
const ORDER = ["finyk", "routine", "nutrition", "fizruk"] as const;

function isModuleId(id: string): id is ModuleId {
  return (ORDER as readonly string[]).includes(id);
}

interface FirstActionHeroCardProps {
  onDismiss?: () => void;
}

/**
 * Головна без записів: чотири однакові рядки «що записати». Тап відкриває
 * `PresetSheet` модуля, а той або пише запис одразу (Рутина), або веде в
 * повну форму. Модулі, яких людина не обрала на `/welcome`, не показуємо.
 */
export function FirstActionHeroCard({ onDismiss }: FirstActionHeroCardProps) {
  const picks = useMemo<ModuleId[]>(
    () => getVibePicks().filter((id): id is ModuleId => isModuleId(id)),
    [],
  );
  const rows =
    picks.length > 0 ? ORDER.filter((id) => picks.includes(id)) : ORDER;
  const [activePresetId, setActivePresetId] = useState<ModuleId | null>(null);

  // Порядок рядків від цілей не залежить; ранг потрібен лише події, щоб
  // воронка порівнювала вибір людини з тим, що ми вважали головним.
  const ranking = rankFirstActionCandidates(
    picks,
    getOnboardingGoals(webKVStore),
  );

  useEffect(() => {
    if (picks.length === 0) return;
    trackEvent(ANALYTICS_EVENTS.ONBOARDING_FIRST_ACTION_SHOWN, {
      picks,
      primary: ranking.primary,
      primary_reason: ranking.reason,
    });
  }, [picks, ranking.primary, ranking.reason]);

  const openPreset = (id: ModuleId) => {
    if (!getPresetModule(id)) return;
    trackEvent(ANALYTICS_EVENTS.ONBOARDING_FIRST_ACTION_PICKED, {
      module: id,
      primary: ranking.primary,
      primary_reason: picks.length === 0 ? "no-picks" : ranking.reason,
      via: picks.length === 1 ? "primary" : "equal-choice",
    });
    setActivePresetId(id);
  };

  const handlePresetPick = (
    { persisted }: { persisted: boolean } = { persisted: true },
  ) => {
    // Тільки routine-пресет дійсно пише запис у storage. Для
    // finyk/fizruk/nutrition ми лише навігуємо у повний add-sheet
    // модуля, а реальне збереження відбудеться, коли користувач
    // натисне «Зберегти» там. Якщо б ми гасили FTUX-прапор одразу,
    // hero-картка зникала б назавжди навіть коли юзер скасував
    // add-sheet — і `detectFirstRealEntry` → `useFirstEntryCelebration`
    // ніколи б не спрацювали. Натомість лишаємо прапор висіти: при
    // наступному маунті дашборду hero-картка повертається, а коли
    // справжній запис зʼявиться — обидва механізми знімуть її разом.
    setActivePresetId(null);
    if (persisted) {
      clearFirstActionPending();
      onDismiss?.();
    }
  };

  return (
    <section aria-labelledby="first-action-title">
      <h2 id="first-action-title" className="text-style-headline text-text">
        {COPY.heading}
      </h2>
      <p className="mt-1 text-style-label text-muted">{COPY.subtitle}</p>
      <ul className="mt-3 divide-y divide-line border-b border-line">
        {rows.map((id) => (
          <li key={id}>
            <NavRow
              title={COPY.actions[id].title}
              caption={COPY.actions[id].hint}
              onClick={() => openPreset(id)}
              className="py-3"
            />
          </li>
        ))}
      </ul>
      <PresetSheet
        open={activePresetId != null}
        moduleId={activePresetId}
        onClose={() => setActivePresetId(null)}
        onPick={handlePresetPick}
      />
    </section>
  );
}
