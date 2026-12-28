/** Status: Active */
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  getOnboardingGoals,
  rankFirstActionCandidates,
} from "@sergeant/shared";
import { openHubModuleWithAction } from "@shared/lib/modules/hubNav";
import { lazyImport } from "../lib/lazyImport";
import { messages } from "@shared/i18n/uk";
import { webKVStore } from "@shared/lib/storage/storage";
import { trackEvent, ANALYTICS_EVENTS } from "../observability/analytics";
import { clearFirstActionPending, getVibePicks } from "./vibePicks";
import type { FirstPurchase } from "./firstRecord";
import type { ModuleId } from "./presetApply";
const FirstRecordSheet = lazyImport(
  () => import("./FirstRecordSheet"),
  "FirstRecordSheet",
);

const COPY = messages.firstAction;

/** Порядок рядків: від найкоротшого запису. */
const ORDER = ["finyk", "routine", "nutrition", "fizruk"] as const;

function isModuleId(id: string): id is ModuleId {
  return (ORDER as readonly string[]).includes(id);
}

interface FirstActionHeroCardProps {
  onDismiss?: () => void;
  onPurchase?: ((entry: FirstPurchase) => void) | undefined;
}
export function FirstActionHeroCard({
  onPurchase,
  onDismiss,
}: FirstActionHeroCardProps) {
  const picks = useMemo<ModuleId[]>(
    () => getVibePicks().filter((id): id is ModuleId => isModuleId(id)),
    [],
  );
  const rows =
    picks.length > 0 ? ORDER.filter((id) => picks.includes(id)) : ORDER;
  const [draft, setDraft] = useState<{
    id: Exclude<ModuleId, "fizruk">;
    name: string;
  } | null>(null);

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

  const open = (id: ModuleId, example: boolean) => {
    trackEvent(ANALYTICS_EVENTS.ONBOARDING_FIRST_ACTION_PICKED, {
      module: id,
      primary: ranking.primary,
      primary_reason: picks.length === 0 ? "no-picks" : ranking.reason,
      via: picks.length === 1 ? "primary" : "equal-choice",
    });
    if (id === "fizruk") {
      openHubModuleWithAction(id, "start_workout");
      return;
    }
    setDraft({ id, name: example ? COPY.actions[id].example : "" });
  };

  return (
    <section aria-labelledby="first-action-title">
      <h2 id="first-action-title" className="text-style-headline text-text">
        {COPY.heading}
      </h2>
      <p className="mt-1 text-style-body text-subtle">{COPY.subtitle}</p>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {rows.map((id) => {
          const action = COPY.actions[id];
          return (
            <li
              key={id}
              className="flex flex-wrap items-center justify-between gap-x-2 py-2"
            >
              <button
                type="button"
                className="min-h-[44px] grow rounded-md text-left text-style-body font-semibold text-text focus-ring"
                onClick={() => open(id, false)}
              >
                {action.title}
              </button>
              <button
                type="button"
                className="min-h-[44px] rounded-full border border-line px-4 text-style-body text-text focus-ring"
                aria-label={
                  id === "fizruk"
                    ? COPY.workout
                    : COPY.example.replace("{name}", action.example)
                }
                onClick={() => open(id, true)}
              >
                {id !== "fizruk" && <span aria-hidden>+ </span>}
                {action.example}
              </button>
            </li>
          );
        })}
      </ul>
      {draft && (
        <Suspense fallback={null}>
          <FirstRecordSheet
            moduleId={draft.id}
            initialName={draft.name}
            onClose={() => setDraft(null)}
            onSaved={(purchase) => {
              if (purchase) onPurchase?.(purchase);
              clearFirstActionPending();
              setDraft(null);
              onDismiss?.();
            }}
          />
        </Suspense>
      )}
    </section>
  );
}
