import { createPortal } from "react-dom";
import { cn } from "@shared/lib/ui/cn";
import { voiceStatusText, type VoicePhase } from "./voiceStatusText";

const CHIP_WIDTH = 240;
const CHIP_HEIGHT_ESTIMATE = 44;
const CHIP_VIEWPORT_MARGIN = 8;

const BAR_HEIGHTS = ["h-2", "h-3", "h-4"] as const;

export interface VoiceStatusChipProps {
  phase: Exclude<VoicePhase, "idle">;
  level: 0 | 1 | 2 | 3;
  autoStop: boolean;
  anchorRect: DOMRect;
}

/**
 * Підказка біля мікрофона, поки голос у роботі: що відбувається зараз і
 * чи чути людину. Без неї запис виглядав як кнопка, що нічого не робить.
 */
export function VoiceStatusChip({
  phase,
  level,
  autoStop,
  anchorRect,
}: VoiceStatusChipProps) {
  if (typeof document === "undefined") return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const placeAbove =
    vh - anchorRect.bottom < CHIP_HEIGHT_ESTIMATE + CHIP_VIEWPORT_MARGIN;
  const top = placeAbove
    ? Math.max(
        CHIP_VIEWPORT_MARGIN,
        anchorRect.top - CHIP_HEIGHT_ESTIMATE - CHIP_VIEWPORT_MARGIN,
      )
    : anchorRect.bottom + CHIP_VIEWPORT_MARGIN;
  const rawLeft = anchorRect.left + anchorRect.width / 2 - CHIP_WIDTH / 2;
  const left = Math.max(
    CHIP_VIEWPORT_MARGIN,
    Math.min(vw - CHIP_WIDTH - CHIP_VIEWPORT_MARGIN, rawLeft),
  );

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      data-voice-phase={phase}
      style={{ position: "fixed", top, left, width: CHIP_WIDTH, zIndex: 9999 }}
      className="pointer-events-none rounded-panel bg-panel/95 border border-line shadow-xl px-3 py-2 flex items-center gap-2 motion-safe:animate-fade-in"
    >
      {phase === "listening" ? (
        <span
          className="flex items-end gap-0.5 h-4 shrink-0"
          data-voice-level={level}
          aria-hidden
        >
          {BAR_HEIGHTS.map((h, i) => (
            <span
              key={h}
              className={cn(
                "w-1 rounded-full motion-safe:transition-all",
                level > i ? cn(h, "bg-danger") : "h-1 bg-line",
              )}
            />
          ))}
        </span>
      ) : (
        <span
          className="size-2 rounded-full bg-muted shrink-0 motion-safe:animate-pulse"
          aria-hidden
        />
      )}
      <span className="text-style-caption text-text">
        {voiceStatusText(phase, autoStop)}
      </span>
    </div>,
    document.body,
  );
}
