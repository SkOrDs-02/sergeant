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

/**
 * Ліниво: банер потрібен один раз за життя пристрою, а `RootLayout` сидить на
 * критичному шляху, стеля якого гейтиться окремо (`size:eager`). Тут лишається
 * лише крихітна перевірка «чи вже відповідав».
 */
const AnalyticsConsentBanner = lazyDefault(
  () => import("./AnalyticsConsentBanner"),
);

/**
 * Показує банер згоди, доки на цьому пристрої немає рішення. Залогіненому
 * чекає серверну гідрацію (`useAnalyticsConsentBoot`), щоб людина, яка вже
 * погодилась на іншому пристрої, не бачила банер на мить.
 *
 * З 2026-10-01 банер — запасний шлях: на екранах онбордингу згоду питає його
 * власний крок (`OnboardingConsentStep`), тож тут банер там не показується.
 * Лишається для тих, хто вже минув онбординг і ніколи не відповідав.
 *
 * На юридичних сторінках (`/legal/*`) банер теж не показується: його посилання
 * «Про приватність» веде якраз туди, і фіксований банер лишався б поверх самого
 * тексту політики. Рішення при цьому не ухвалюється — на решті маршрутів банер
 * з'явиться, доки згоди немає.
 *
 * На вході (`/sign-in`) так само: банер накривав кнопку «Увійти», а рішення
 * залогіненої людини однаково приїжджає з сервера після входу (фідбек власника
 * 2026-12-22).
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
