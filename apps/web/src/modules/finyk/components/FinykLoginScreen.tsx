import { useState } from "react";
import { z } from "zod";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { cn } from "@shared/lib/ui/cn";
import { useApiForm } from "@shared/forms";
import { messages } from "@shared/i18n/uk";

const tokenSchema = z.object({
  token: z.string().trim().min(1, "Введи токен Monobank API"),
});
type TokenValues = z.infer<typeof tokenSchema>;

export interface FinykLoginScreenProps {
  showToken?: boolean;
  authError: string | null;
  error: string | null;
  connecting: boolean;
  /** Called with the trimmed validated token when the form is submitted. */
  onConnect: (token: string) => void;
  onContinueWithoutBank: () => void;
  onBackToHub?: () => void;
  /** Opens sign-in when the connect failed only because there is no account. */
  onOpenAuth?: () => void;
  /**
   * 409 `MONO_HISTORY_FROM_OTHER_CLIENT`: на акаунті лишилась історія іншого
   * підключення. Показує пояснення і дві дії: видалити стару історію та
   * підключити з тим самим токеном (без повторного вводу) або скасувати.
   */
  historyConflict?: boolean;
  resolvingHistoryConflict?: boolean;
  onResolveHistoryConflict?: () => void;
  onDismissHistoryConflict?: () => void;
  /** Override the back-button label. Defaults to "Назад до хабу" (top-level use). */
  backLabel?: string;
}

/**
 * Login screen for Finyk module.
 *
 * Shown when the user has neither a Monobank token (`!clientInfo`) nor a
 * "manual only" bypass set. Lets the user paste a Mono API token or proceed
 * without a bank connection (manual expenses only). The token is sent
 * server-side via the Monobank webhook flow — there is no longer a
 * "remember on this device" checkbox because tokens are never persisted in
 * the browser after the legacy polling cleanup.
 *
 * F7 (2026-06-03): migrated from manual `tokenInput` / `onTokenInputChange`
 * prop-drilling to `useApiForm` (zod resolver). `onConnect` now receives the
 * validated token string; callers no longer need to track the input value.
 */
export function FinykLoginScreen({
  authError,
  error,
  connecting,
  onConnect,
  onContinueWithoutBank,
  onBackToHub,
  onOpenAuth,
  historyConflict = false,
  resolvingHistoryConflict = false,
  onResolveHistoryConflict,
  onDismissHistoryConflict,
  backLabel = "Назад до хабу",
}: FinykLoginScreenProps) {
  const conflictCopy = messages.finyk.monoDisconnect.conflict;
  const [showTokenVisible, setShowTokenVisible] = useState(false);

  const {
    register,
    submit,
    watch,
    setValue,
    formState,
    isSubmitting,
    serverError,
  } = useApiForm<TokenValues>({
    schema: tokenSchema,
    defaultValues: { token: "" },
    onSubmit: async (values) => {
      // Pass the validated + trimmed token up to the parent. The parent
      // calls `connect(token)` which is async; we do not await it here so
      // the parent's `connecting` prop drives the loading state below.
      onConnect(values.token);
    },
    formOptions: { mode: "onTouched" },
  });

  const tokenValue = watch("token") ?? "";

  return (
    <div className="min-h-dvh flex items-center justify-center p-5 bg-bg safe-area-pt-pb">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <h1 className="text-style-headline text-text">ФІНІК</h1>
          <p className="text-style-label text-muted mt-1">
            Персональний фінансовий менеджер
          </p>
        </div>

        <form
          onSubmit={submit}
          noValidate
          className={cn(
            "bg-panel  border rounded-panel p-6",
            "border-line dark:border-line",
          )}
        >
          <label
            className="text-style-label text-muted mb-2 block"
            htmlFor="finyk-mono-token"
          >
            API токен Monobank
          </label>
          <p className="text-style-caption text-subtle mb-2">
            Mono → Налаштування → Інші → API
          </p>
          <div className="relative mt-1">
            <Input
              id="finyk-mono-token"
              className="pr-24"
              type={showTokenVisible ? "text" : "password"}
              placeholder="Встав токен Mono API"
              autoComplete="off"
              aria-invalid={!!formState.errors.token}
              aria-describedby={
                formState.errors.token ? "finyk-token-error" : undefined
              }
              {...register("token")}
            />
            {/* Обидві кнопки в одному flex-ряду: на coarse-pointer `Button`
                росте до 44px, і два абсолютні блоки з фіксованими `right-*`
                накладались один на одного й на текст поля. */}
            <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 w-8 p-0 border-0"
                aria-label="Вставити з буфера обміну"
                title="Вставити з буфера"
                onClick={async () => {
                  try {
                    const text = (await navigator.clipboard.readText()).trim();
                    // Use RHF setValue so the form's internal state + validation
                    // are updated alongside the DOM input value.
                    setValue("token", text, {
                      shouldDirty: true,
                      shouldTouch: true,
                      shouldValidate: true,
                    });
                  } catch {
                    // Clipboard read can fail on permissions or in test envs.
                    // The user can still paste manually.
                  }
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 w-8 p-0 border-0"
                aria-label={
                  showTokenVisible ? "Приховати токен" : "Показати токен"
                }
                onClick={() => setShowTokenVisible((v) => !v)}
              >
                {showTokenVisible ? (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </Button>
            </div>
          </div>

          {formState.errors.token && (
            <p
              id="finyk-token-error"
              className="mt-1.5 text-style-caption text-danger-strong"
              role="alert"
            >
              {formState.errors.token.message}
            </p>
          )}

          {/* AI-NOTE: підказка під полем токена — кегль узгоджений з рядком
              помилки того самого поля вище, який теж caption. Різні кеглі на
              двох рядках, що належать одному інпуту, читались би як два різні
              за важливістю повідомлення. */}
          <p className="text-style-caption text-subtle mt-2">
            Токен відправляється на сервер і не зберігається у браузері.
          </p>

          {authError &&
            (authError === messages.finyk.monoConnectErrors.accountRequired ? (
              <div className="mt-3 text-style-label bg-panel border border-warning/40 rounded-lg px-3 py-2.5 space-y-1">
                <p className="font-semibold text-text">Потрібен вхід</p>
                <p className="text-style-caption text-muted">{authError}</p>
                {onOpenAuth && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-1"
                    onClick={onOpenAuth}
                  >
                    Увійти
                  </Button>
                )}
              </div>
            ) : (
              <div className="mt-3 text-style-label bg-panel border border-warning/40 rounded-lg px-3 py-2.5 space-y-1">
                <p className="font-semibold text-text">
                  Токен потребує оновлення
                </p>
                <p className="text-style-caption text-muted">{authError}</p>
                <p className="text-style-caption text-muted">
                  Отримай новий токен: Monobank → Налаштування → API
                </p>
              </div>
            ))}
          {historyConflict && (
            <div
              className="mt-3 text-style-label bg-panel border border-warning/40 rounded-lg px-3 py-2.5 space-y-2"
              role="alert"
              data-testid="mono-history-conflict"
            >
              <p className="font-semibold text-text">{conflictCopy.title}</p>
              <p className="text-style-caption text-muted">
                {conflictCopy.body}
              </p>
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="solid"
                  tone="danger"
                  className="w-full min-h-[44px]"
                  disabled={resolvingHistoryConflict}
                  loading={resolvingHistoryConflict}
                  onClick={onResolveHistoryConflict}
                >
                  {resolvingHistoryConflict
                    ? conflictCopy.working
                    : conflictCopy.deleteAndConnect}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full min-h-[44px]"
                  disabled={resolvingHistoryConflict}
                  onClick={onDismissHistoryConflict}
                >
                  {conflictCopy.cancel}
                </Button>
              </div>
            </div>
          )}
          {/* Server-level error (from useApiForm) or parent-provided error */}
          {(serverError || (error && !authError)) && (
            <p
              className="mt-3 text-style-label text-danger-strong dark:text-danger bg-panel rounded-lg px-3 py-2"
              role="alert"
            >
              {serverError ?? error}
            </p>
          )}

          <Button
            type="submit"
            className="mt-4 w-full min-h-[48px] text-style-body font-semibold"
            disabled={connecting || isSubmitting || !tokenValue.trim()}
            tone="ink"
            variant="solid"
          >
            {connecting || isSubmitting
              ? messages.loadingActions.connecting
              : "Підключити Monobank"}
          </Button>

          <div className="my-4 flex items-center gap-3 text-style-caption text-muted">
            <span className="flex-1 h-px bg-line" />
            або
            <span className="flex-1 h-px bg-line" />
          </div>
          <Button
            type="button"
            variant="outline"
            className="w-full min-h-[48px]"
            onClick={onContinueWithoutBank}
          >
            Почати без банку
          </Button>
          {/* AI-NOTE: пояснення висить на кнопці над ним, а не стоїть саме
              по собі. Той самий прецедент, що й опис під слайдером щільності
              та підписи двох кнопок експорту в Налаштуваннях (прохід
              2026-09-02): рядок, привʼязаний до контрола, лишається дрібним. */}
          <p className="mt-2 text-center text-style-caption text-subtle">
            Ручні витрати, бюджети та аналітика – без API-токена. Monobank можна
            підключити пізніше.
          </p>
          {typeof onBackToHub === "function" && (
            <Button
              type="button"
              variant="outline"
              className="mt-1 w-full min-h-[44px]"
              onClick={onBackToHub}
            >
              {backLabel}
            </Button>
          )}
        </form>
      </div>
    </div>
  );
}
