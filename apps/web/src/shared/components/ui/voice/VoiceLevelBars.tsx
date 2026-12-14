import { cn } from "@shared/lib/ui/cn";

const BAR_HEIGHTS = ["h-2", "h-3", "h-4"] as const;

/** Три стовпчики гучності: видно, що мікрофон чує голос. */
export function VoiceLevelBars({ level }: { level: 0 | 1 | 2 | 3 }) {
  return (
    <span
      className="inline-flex items-end gap-0.5 h-4 shrink-0"
      data-voice-level={level}
      aria-hidden
    >
      {BAR_HEIGHTS.map((h, i) => (
        <span
          key={h}
          className={cn(
            "w-1 rounded-sm motion-safe:transition-all",
            level > i ? cn(h, "bg-danger") : "h-1 bg-line",
          )}
        />
      ))}
    </span>
  );
}
