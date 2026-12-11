import type { messages as ukMessages, MessageGroupShape } from "./uk";

type UkAuth = (typeof ukMessages)["auth"];
type CheckEmailKeys =
  | "checkEmailTitle"
  | "checkEmailSentTo"
  | "checkEmailBody"
  | "checkEmailSpamHint"
  | "checkEmailBack"
  | "checkEmailResend"
  | "checkEmailResending"
  | "checkEmailResent"
  | "checkEmailResendWait"
  | "checkEmailResendFailed";

// Структурне дзеркало ключів екрана «Перевір пошту» з uk-групи `auth`;
// винесено з `en.ts`, бо той упирається в `max-lines` 600, і вливається
// туди spread-ом.
export const checkEmailEn: MessageGroupShape<Pick<UkAuth, CheckEmailKeys>> = {
  checkEmailTitle: "Check your inbox",
  checkEmailSentTo: "I sent an email to",
  checkEmailBody: "Open the link in it to continue.",
  checkEmailSpamHint: "No email after a few minutes? Check your spam folder.",
  checkEmailBack: "Back to sign in",
  checkEmailResend: "Send the email again",
  checkEmailResending: "Sending…",
  checkEmailResent: "Sent again. Check your inbox in a minute.",
  checkEmailResendWait: "You can resend in {seconds} s",
  checkEmailResendFailed: "Couldn't send the email. Try again later.",
};
