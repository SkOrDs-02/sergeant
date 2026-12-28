/** Status: Active */
import { formatDayMonth, formatDateFull } from "@shared/lib/time/formatDate";
import { messages } from "@shared/i18n/uk";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toKyivISODate } from "@sergeant/shared";
import { maskAmount, useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { Sheet } from "@shared/components/ui/Sheet";
import { recentRecords } from "./readRecentRecords";

function dateLabel(day: string, referenceDay: string) {
  const date = new Date(day + "T12:00:00");
  return day.slice(0, 4) === referenceDay.slice(0, 4)
    ? formatDayMonth(date)
    : formatDateFull(date);
}
export function RecentRecords({
  activeModules,
  storageBump,
}: {
  activeModules: readonly string[];
  storageBump: number;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const navigate = useNavigate();
  const hidden = useBalanceHidden();
  const today = useDeviceDayKey();
  const kyiv = toKyivISODate(new Date(useKyivDayNow()));
  const rows = useMemo(() => {
    void storageBump;
    return recentRecords(activeModules, today, kyiv);
  }, [activeModules, today, kyiv, storageBump]);
  const record = rows.find((row) => row.id === selected);
  if (!rows.length) return null;
  return (
    <section aria-labelledby="recent-records">
      <h2
        id="recent-records"
        className="text-style-title break-words text-text"
      >
        {messages.firstAction.recent}
      </h2>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="flex min-h-[44px] w-full flex-wrap items-center justify-between gap-x-3 py-2 text-left text-style-body text-text focus-ring"
              onClick={() =>
                row.path ? navigate(row.path) : setSelected(row.id)
              }
            >
              <span className="min-w-0 break-words">
                {row.name}
                <time
                  dateTime={row.day}
                  className="block text-style-label text-subtle"
                >
                  {dateLabel(row.day, row.path ? kyiv : today)}
                </time>
              </span>
              {row.path && row.detail && (
                <span className="tnum">{maskAmount(row.detail, hidden)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {record && (
        <Sheet
          open
          onClose={() => setSelected(null)}
          title={record.name}
          description={dateLabel(record.day, record.path ? kyiv : today)}
        >
          <p className="break-words px-5 pb-5 text-style-body text-text">
            {record.detail}
          </p>
        </Sheet>
      )}
    </section>
  );
}
