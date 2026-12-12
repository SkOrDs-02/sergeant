/**
 * Status: Active
 *
 * Side-effect-only boot cluster for the Finyk
 * module, extracted out of `core/app/RootLayout.tsx` so it can be reached
 * through `React.lazy()`.
 *
 * The read/mirror boots also rebuild the derived Hub quick-stats snapshot
 * after login, so the card never depends on opening the Finyk screen first.
 */
import { LOCAL_ANON_USER_ID } from "../../../core/auth/localIdentity";
import { useLocalUserId } from "../../../core/auth/useLocalUserId";
import { useMonobankWebhook } from "./useMonobankWebhook";
import { useMonoBackfillProgress } from "./useMonoBackfillProgress";
import { useFinykDualWriteBoot } from "./useFinykDualWriteBoot";
import { useFinykSqliteReadBoot } from "./useFinykSqliteReadBoot";
import { useFinykMonoMirrorBoot } from "./useFinykMonoMirrorBoot";
import { useFinykQuickStatsBoot } from "./useFinykQuickStatsBoot";
import { useOnboardingDoneOnRealEntry } from "../../../core/onboarding/useOnboardingDoneOnRealEntry";

export default function FinykBootCluster(): null {
  useOnboardingDoneOnRealEntry("finyk");
  const userId = useLocalUserId();
  // Bank webhooks land on the server. Refresh their local mirror on every
  // authenticated route, not only when FinykApp happens to be mounted.
  const authed = userId !== null && userId !== LOCAL_ANON_USER_ID;
  const { webhookSyncState } = useMonobankWebhook({
    enabled: authed,
    loadJars: false,
  });
  // Сигнал «історія банку оновилась» мусить жити, коли людина пішла з
  // налаштувань. Опитує лише поки сервер каже `running` (раз на 2 с), у
  // стані idle це один запит на монтування; банк не підключений: без запиту.
  useMonoBackfillProgress({
    enabled:
      authed &&
      webhookSyncState != null &&
      webhookSyncState.status !== "disconnected",
  });
  useFinykDualWriteBoot();
  useFinykSqliteReadBoot();
  useFinykMonoMirrorBoot();
  useFinykQuickStatsBoot();
  return null;
}
