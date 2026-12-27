/** Статус — Active. */
interface Props {
  label: string;
  value: string;
  share?: number | undefined;
}
export function StatRow({ label, value, share }: Props) {
  return (
    <div>
      <div className="digest-pair">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      {share != null && Number.isFinite(share) && (
        <div className="digest-track" aria-hidden="true">
          <div
            style={{ width: Math.max(0, Math.min(100, 100 * share)) + "%" }}
          />
        </div>
      )}
    </div>
  );
}
