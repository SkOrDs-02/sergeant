import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { MeshBackground } from "@shared/components/layout/MeshBackground";
import { BrandLogo } from "../app/BrandLogo";
import { useAuth } from "./AuthContext";
import { LoginForm } from "./LoginForm";
import { RegisterForm } from "./RegisterForm";
import { ForgotPasswordPanel } from "./ForgotPasswordPanel";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { AppleSignInButton } from "./AppleSignInButton";
import { useForgotPassword } from "./useForgotPassword";
import { ANALYTICS_EVENTS, trackEvent } from "../observability/analytics";
import { LegalLinks } from "../legal/LegalLinks";
import { SessionExpiredNotice } from "./SessionExpiredNotice";
import { CheckEmailNotice } from "./CheckEmailNotice";
import { messages } from "@shared/i18n/uk";

/**
 * `?forgot=1` на сторінці входу одразу відкриває панель скидання пароля:
 * туди веде лист «у тебе вже є акаунт» (sec-46). Читаємо `location`
 * напряму, а не через роутер: сторінка рендериться і поза ним.
 */
function forgotRequestedInUrl(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("forgot") === "1";
}

interface AuthPageProps {
  onContinueWithoutAccount?: () => void;
}

export function AuthPage({ onContinueWithoutAccount }: AuthPageProps) {
  const { loginWithGoogle, loginWithApple, authError, setAuthError } =
    useAuth();
  /**
   * Соцвхід вимикається на деплої, який живе НЕ на домені з `BETTER_AUTH_URL`.
   *
   * Better Auth будує OAuth `redirect_uri` з єдиного статичного `baseURL`.
   * Тому фронт на власному домені — як бета-проєкт на окремому Vercel —
   * відправляє людину в Google зі свого домену, а Google повертає її на
   * домен із `baseURL`, тобто на прод. Кнопка, яка викидає тестера з бети
   * у чужий застосунок, гірша за відсутню.
   *
   * Opt-out, а не opt-in: прод на соцвхід покладається, і мовчазна втрата
   * кнопки через незадану змінну коштувала б дорожче за зайвий рядок у
   * конфігу бети.
   */
  const socialLoginEnabled =
    import.meta.env["VITE_SOCIAL_LOGIN_ENABLED"] !== "false";
  // Apple requires a configured Apple Developer Program. Keep it opt-in so a
  // missing production credential can never appear as a working sign-in path.
  const appleLoginEnabled =
    import.meta.env["VITE_APPLE_LOGIN_ENABLED"] === "true";
  const [mode, setMode] = useState<"login" | "register">("login");
  const [checkEmailFor, setCheckEmailFor] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const forgot = useForgotPassword({ initiallyOpen: forgotRequestedInUrl() });

  const switchMode = () => {
    setMode((m) => (m === "login" ? "register" : "login"));
    setAuthError(null);
    forgot.closePanel();
  };

  const backToSignIn = () => {
    setCheckEmailFor(null);
    setMode("login");
    setAuthError(null);
  };

  // `surface` дозволяє PostHog розщепити drop-off між sign_in vs sign_up;
  // подія летить ДО редіректу на провайдера, бо після
  // `window.location` redirect React-life-cycle ламається і
  // `trackEvent` може не встигнути долетіти до PostHog (їх SDK
  // дебаунсить flush). Див. ADR-0010 PR-4.3 / `SIGNUP_PROVIDER_SELECTED`
  // payload contract в `packages/shared/src/lib/analyticsEvents.ts`.
  const handleGoogleSignIn = async () => {
    trackEvent(ANALYTICS_EVENTS.SIGNUP_PROVIDER_SELECTED, {
      provider: "google",
      surface: mode === "login" ? "sign_in" : "sign_up",
    });
    setGoogleLoading(true);
    await loginWithGoogle();
    // У сценарії success браузер вже перейшов на Google і цей код не
    // виконається. Скидаємо локальний спіннер тільки на випадок, якщо
    // OAuth не запустився (помилка вже в `authError`).
    setGoogleLoading(false);
  };

  const handleAppleSignIn = async () => {
    trackEvent(ANALYTICS_EVENTS.SIGNUP_PROVIDER_SELECTED, {
      provider: "apple",
      surface: mode === "login" ? "sign_in" : "sign_up",
    });
    setAppleLoading(true);
    await loginWithApple();
    setAppleLoading(false);
  };

  return (
    <>
      {/*
        Phase 7 D1 — visual refresh. MeshBackground wraps the whole auth
        shell (auth is pre-module, so no `<ModuleAccentProvider>` here);
        BrandLogo sits ABOVE the hero card per the redesign brief.
        Flow logic is intentionally untouched — see
        `docs/design/design/redesign-v2/phase-7-product-decisions-2026-05-22.md` D1.
      */}
      <MeshBackground
        className="items-center px-5 overflow-y-auto"
        style={{
          paddingTop: "max(1.25rem, env(safe-area-inset-top))",
          paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))",
        }}
      >
        <main
          id="main"
          tabIndex={-1}
          className="w-full max-w-sm my-auto motion-safe:animate-in motion-safe:fade-in motion-safe:duration-slower"
        >
          <div className="text-center mb-6">
            <BrandLogo as="h1" size="md" className="justify-center" />
          </div>

          <SessionExpiredNotice />

          {typeof onContinueWithoutAccount === "function" && (
            <div className="mb-4 space-y-2">
              <Button
                type="button"
                variant="outline"
                size="md"
                className="w-full"
                onClick={onContinueWithoutAccount}
              >
                Поки що пропустити
              </Button>
              <p className="text-center text-style-body text-subtle leading-relaxed px-2">
                Без акаунта облік працює на цьому пристрої. Вхід потрібен для
                Сержанта, чеків і нагадувань при закритому застосунку.
              </p>
            </div>
          )}

          <Card
            prominence="hero"
            padding="lg"
            className="space-y-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-slow"
          >
            <div className="text-center">
              <h2 className="text-style-headline text-text text-balance">
                {checkEmailFor !== null
                  ? messages.auth.checkEmailTitle
                  : mode === "login"
                    ? "Вхід в акаунт"
                    : "Створити акаунт"}
              </h2>
              {checkEmailFor === null && (
                <p className="text-style-label text-subtle mt-2">
                  {mode === "login"
                    ? appleLoginEnabled
                      ? "Email і пароль, Google або Apple"
                      : "Email і пароль або Google"
                    : "Email і пароль: мінімум 10 символів"}
                </p>
              )}
            </div>

            {checkEmailFor !== null ? (
              <CheckEmailNotice email={checkEmailFor} onBack={backToSignIn} />
            ) : (
              <>
                {/*
                  `key={mode}` re-mount-ить форму при зміні режиму. Це
                  надійніший шлях, ніж намагатися переключити schema на
                  льоту: `useApiForm` фіксує zod-resolver під час mount-у,
                  і RHF не перевалідовує існуючі поля при зміні
                  `defaultValues`. Зайвих ререндерів немає — користувач
                  перемикає режим явно через кнопку «Немає акаунту?».
                */}
                {mode === "login" ? (
                  <LoginForm
                    key="login"
                    onForgotPassword={forgot.openPanel}
                    showForgot={forgot.showForgot}
                  />
                ) : (
                  <RegisterForm
                    key="register"
                    onCheckEmail={setCheckEmailFor}
                  />
                )}

                {forgot.showForgot && mode === "login" && (
                  <ForgotPasswordPanel state={forgot} authError={authError} />
                )}

                {socialLoginEnabled && (
                  <>
                    {/* Роздільник живе всередині гілки: без кнопок «або»
                        веде в нікуди. */}
                    <div className="my-6 flex items-center gap-3 text-style-caption text-muted">
                      <span className="flex-1 h-px bg-line" />
                      або
                      <span className="flex-1 h-px bg-line" />
                    </div>

                    <div className="space-y-3">
                      <GoogleSignInButton
                        loading={googleLoading}
                        onClick={handleGoogleSignIn}
                      />
                      {appleLoginEnabled && (
                        <AppleSignInButton
                          loading={appleLoading}
                          onClick={handleAppleSignIn}
                        />
                      )}
                    </div>
                  </>
                )}

                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={switchMode}
                    className="min-h-touch-target text-style-label text-brand-strong hover:underline px-3 py-2 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45"
                  >
                    {mode === "login"
                      ? "Немає акаунту? Зареєструватися"
                      : "Вже є акаунт? Увійти"}
                  </button>
                </div>
              </>
            )}
          </Card>

          <LegalLinks compact className="mt-5" />
        </main>
      </MeshBackground>
    </>
  );
}
