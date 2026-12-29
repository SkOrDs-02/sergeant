/** Status: Active */
import { messages } from "@shared/i18n/uk";
import { useMemo, useState } from "react";
import { useHubStorageBump } from "../hub/useHubStorageBump";
import { buildSlides } from "../stories/buildSlides";
import type { Slide } from "../stories/types";
import { WeeklyDigestStories } from "./WeeklyDigestStories";

interface Props {
  weekKey: string;
  weekRange: string;
  onDiscuss: () => void;
}

export function DigestStoryButton({ weekKey, weekRange, onDiscuss }: Props) {
  const bump = useHubStorageBump();
  const [open, setOpen] = useState<Slide[] | null>(null);
  // У сторіс поточні дані. Збережена порада могла втратити сенс після
  // виправлення записів, тому вона залишається в датованому тексті.
  const live = useMemo(() => {
    void bump;
    return buildSlides(null, weekKey, weekRange);
  }, [weekKey, weekRange, bump]);
  // До закриття зберігаємо порядок слайдів, навіть якщо прийшов sync.
  // Видимість сум читається окремо в самих слайдах.
  if (!open && live.length < 2) return null;
  return (
    <div className="px-4 pb-3 pt-1">
      <button
        type="button"
        onClick={() => setOpen(live)}
        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-line bg-panel text-style-label font-semibold text-text hover:bg-panelHi transition-colors focus-ring"
      >
        {messages.sergeant.weeklyDigestStories}
      </button>
      <p className="mt-1 text-style-caption text-muted">
        {messages.sergeant.weeklyDigestStoriesNote}
      </p>
      {open && (
        <WeeklyDigestStories
          digest={null}
          weekKey={weekKey}
          weekRange={weekRange}
          preparedSlides={open}
          onClose={() => setOpen(null)}
          onDiscuss={() => {
            setOpen(null);
            onDiscuss();
          }}
        />
      )}
    </div>
  );
}
