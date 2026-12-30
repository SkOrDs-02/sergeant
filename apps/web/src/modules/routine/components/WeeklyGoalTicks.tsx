/** Status: Active. Кількість і ціль завжди є текстом поряд. */
export function WeeklyGoalTicks({
  done,
  target,
}: {
  done: number;
  target: number;
}) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex flex-wrap gap-1 align-middle"
    >
      {Array.from({ length: target }, (_, i) => (
        <span
          key={i}
          className={
            i < done ? "h-2 w-5 bg-current" : "h-2 w-5 border border-current"
          }
        />
      ))}
    </span>
  );
}
