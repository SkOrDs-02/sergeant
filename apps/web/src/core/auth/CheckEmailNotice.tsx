import { useEffect, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { sendVerificationEmail } from "./authClient";

interface CheckEmailNoticeProps {
  email: string;
  onBack: () => void;
}

/** Пауза між повторами: сервер і так обмежує листи (5 на годину на адресу). */
const RESEND_COOLDOWN_S = 60;

type ResendState = "idle" | "sending" | "sent" | "failed";

/**
 * sec-46 / priv-29: екран після реєстрації, коли сервер сесії не видав.
 * Навмисно однаковий для нової і зайнятої адреси: про наявність акаунта
 * людина дізнається лише з листа у власній скриньці. Повтор листа теж
 * нічого не розкриває: сервер відповідає однаково для будь-якої адреси.
 */
export function CheckEmailNotice({ email, onBack }: CheckEmailNoticeProps) {
  const [state, setState] = useState<ResendState>("idle");
  const [cooldown, setCooldown] = useState(0);

  const coolingDown = cooldown > 0;
  useEffect(() => {
    if (!coolingDown) return;
    const id = setInterval(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [coolingDown]);

  const resend = async () => {
    setState("sending");
    try {
      const res = await sendVerificationEmail({ email, callbackURL: "/" });
      if (res.error) {
        setState("failed");
        return;
      }
      setState("sent");
      setCooldown(RESEND_COOLDOWN_S);
    } catch {
      setState("failed");
    }
  };

  const resendLabel =
    state === "sending"
      ? messages.auth.checkEmailResending
      : coolingDown
        ? messages.auth.checkEmailResendWait.replace(
            "{seconds}",
            String(cooldown),
          )
        : messages.auth.checkEmailResend;

  return (
    <div role="status" className="space-y-4 text-center">
      <p className="text-style-body text-text">
        {messages.auth.checkEmailSentTo}{" "}
        <strong className="break-all">{email}</strong>.{" "}
        {messages.auth.checkEmailBody}
      </p>
      <p className="text-style-caption text-subtle">
        {messages.auth.checkEmailSpamHint}
      </p>
      {state === "sent" && (
        <p className="text-style-caption text-text">
          {messages.auth.checkEmailResent}
        </p>
      )}
      {state === "failed" && (
        <p className="text-style-caption text-danger-strong dark:text-danger">
          {messages.auth.checkEmailResendFailed}
        </p>
      )}
      <Button
        type="button"
        variant="soft"
        size="lg"
        className="w-full"
        disabled={state === "sending" || coolingDown}
        onClick={() => void resend()}
      >
        {resendLabel}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        onClick={onBack}
      >
        {messages.auth.checkEmailBack}
      </Button>
    </div>
  );
}
