/** Status: Active */
import { isFinykBalanceHidden } from "@finyk/lib/balanceVisibility";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { formatTimeHm, KYIV_TIME_ZONE } from "@shared/lib/time/formatDate";
import { trackAdviceReaction } from "../observability/adviceTelemetry";
import type { DigestPayload, ModuleKey } from "./WeeklyDigestModuleBlock";

const labels: Record<ModuleKey, string> = {
  finyk: "Фінанси",
  fizruk: "Тренування",
  nutrition: "Їжа",
  routine: "Звички",
};

export function reportTime(generatedAt?: string) {
  if (!generatedAt) return "";
  const date = new Date(generatedAt);
  if (!Number.isFinite(date.getTime())) return "";
  const day = formatDayKeyUk(getKyivDayKey(date), {
    relative: false,
    todayKey: getKyivDayKey(),
  });
  return `${day}, ${formatTimeHm(date, { timeZone: KYIV_TIME_ZONE })}`;
}

export function digestDraft(
  digest: DigestPayload,
  weekRange: string,
  hidden: boolean,
) {
  const time = reportTime(digest.generatedAt);
  const lines = [
    `Мій звіт за ${weekRange}${time ? ` (складено ${time})` : ""}.`,
  ];
  // У старих звітах навіть коментар про їжу може називати витрати без
  // валюти. Під маскою не переносимо в поле вводу вільний текст моделі.
  if (hidden) {
    lines.push("Обговорімо цей тиждень без фінансових даних.");
  } else {
    for (const key of Object.keys(labels) as ModuleKey[]) {
      const block = digest[key];
      const fact = block?.summary?.trim() || block?.comment?.trim();
      if (fact) lines.push(`${labels[key]}: ${fact}`);
    }
    const tip = digest.overallRecommendations?.find((s) => s.trim());
    if (tip) lines.push(`Порада зі звіту: ${tip}`);
  }
  lines.push("На що варто звернути увагу наступного тижня?");
  return lines.join("\n");
}

export function discussDigest(
  digest: DigestPayload,
  weekRange: string,
  adviceId: string | null,
) {
  trackAdviceReaction(adviceId, "ask_ai");
  emitHubBus("openChat", {
    message: digestDraft(digest, weekRange, isFinykBalanceHidden()),
    autoSend: false,
  });
}
