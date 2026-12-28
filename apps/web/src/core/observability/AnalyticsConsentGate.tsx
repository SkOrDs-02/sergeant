/**
 * @status Active
 * @owner @Skords-01
 */
import { Suspense, useSyncExternalStore } from "react";
import { lazyDefault } from "../lib/lazyImport";
import { useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import {
  isLegalRoutePath,
  isOnboardingPath,
  SIGN_IN_PATH,
} from "../app/appPaths";
import {
  getAnalyticsDecision,
  isAnalyticsServerHydrated,
  subscribeAnalyticsConsent,
} from "./analyticsConsent";

/** Завантажуємо лише на Головній після першого запису. */
const AnalyticsConsentBanner = lazyDefault(
  () => import("./AnalyticsConsentBanner"),
);

/**
 * Показує банер згоди, доки на цьому пристрої немає рішення. Залогіненому
 * чекає серверну гідрацію (`useAnalyticsConsentBoot`), щоб людина, яка вже
 * погодилась на іншому пристрої, не бачила банер на мить.
 *
 */
export function AnalyticsConsentGate() {
  const { pathname } = useLocation();
  const { status } = useAuth();
  const decision = useSyncExternalStore(
    subscribeAnalyticsConsent,
    getAnalyticsDecision,
    getAnalyticsDecision,
  );
  const hydrated = useSyncExternalStore(
    subscribeAnalyticsConsent,
    isAnalyticsServerHydrated,
    isAnalyticsServerHydrated,
  );

  if (decision !== null) return null;
  if (isOnboardingPath(pathname)) return null;
  if (isLegalRoutePath(pathname)) return null;
  if (pathname === SIGN_IN_PATH) return null;
  if (status === "loading") return null;
  if (status === "authenticated" && !hydrated) return null;

  return (
    <Suspense fallback={null}>
      <AnalyticsConsentBanner />
    </Suspense>
  );
}
