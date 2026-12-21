/** Status: Active. One-shot measurement only. Never used to grant access. */
import {
  safeReadStringSS,
  safeWriteSS,
  safeRemoveSS,
  safeReadLSDurable,
  safeRemoveLSDurable,
  safeWriteLSDurable,
} from "@shared/lib/storage/storage";
import { ANALYTICS_EVENTS, trackEvent } from "../observability/analytics";

// WF-60 OAuth signup attribution — `signIn.social` full-page-redirects to the
// provider, so `loginWithGoogle`/`loginWithApple` never resolve on success and
// can't fire `SIGNUP_COMPLETED` themselves (see their JSDoc). We stash which
// provider button was pressed in sessionStorage right before the redirect —
// together with the timestamp of that redirect — then resolve signup-vs-login
// after the callback lands back on `/`: Better Auth stamps `createdAt` once, at
// row insert, so an account created no earlier than the redirect we just made
// is by definition an account this redirect created, while a repeat login's
// `createdAt` predates it by however long the account has existed. The flag is
// read-once (removed unconditionally) so a login that merely follows an
// earlier abandoned signup attempt can't misfire on a later real login.
const PENDING_OAUTH_PROVIDER_KEY = "sergeant.auth.pendingOAuthProvider";

// The account counts as created *by this redirect* if its `createdAt` is not
// older than the moment we left for the provider. Anchoring to the redirect
// start rather than to `Date.now()` keeps slow flows honest — 2FA, account
// chooser or a distracted user can stretch an OAuth round-trip well past any
// fixed "recent enough" window, and a missed signup here is exactly the
// undercount this whole fix exists to remove.
//
// The tolerance absorbs client/server clock skew only: `createdAt` is stamped
// by the server, the redirect timestamp by the browser. It is deliberately not
// a "recency" budget — widening it does not make a stale login look fresh,
// because a repeat login's account is older by days, not minutes.
const OAUTH_CLOCK_SKEW_TOLERANCE_MS = 10 * 60 * 1000;

export function markPendingOAuthProvider(provider: "google" | "apple"): void {
  safeWriteSS(PENDING_OAUTH_PROVIDER_KEY, `${provider}:${Date.now()}`);
}

export function attributeSignup(
  createdAt: string | null | undefined,
  verified: boolean,
): void {
  const email = consumeEmailSignup(createdAt, verified);
  const raw = safeReadStringSS(PENDING_OAUTH_PROVIDER_KEY);
  safeRemoveSS(PENDING_OAUTH_PROVIDER_KEY);
  if (!raw) {
    if (email)
      trackEvent(ANALYTICS_EVENTS.SIGNUP_COMPLETED, { method: "email" });
    return;
  }

  const sep = raw.lastIndexOf(":");
  const provider = sep === -1 ? raw : raw.slice(0, sep);
  if (provider !== "google" && provider !== "apple") return;

  // Pre-timestamp flags (written by an older build still in a live tab) fall
  // back to "now" so an in-flight upgrade degrades to the previous behaviour
  // instead of dropping the event outright.
  const startedAtMs = sep === -1 ? Date.now() : Number(raw.slice(sep + 1));
  if (!Number.isFinite(startedAtMs)) return;

  if (!createdAt) return;
  const createdAtMs = new Date(createdAt).getTime();
  if (Number.isNaN(createdAtMs)) return;

  if (createdAtMs < startedAtMs - OAUTH_CLOCK_SKEW_TOLERANCE_MS) return;
  trackEvent(ANALYTICS_EVENTS.SIGNUP_COMPLETED, { method: provider });
}

// A verification link can open a new tab. Keep only the request window
// on the same browser, without an address, auth response or identifier.
// Mirror before navigation, which can preempt SQLite write-back.
const KEY = "sergeant.auth.emailSignupWindow";
const DAY = 86_400_000;

export function rememberEmailRequest(
  startedAt: number,
  pending: boolean,
): void {
  safeRemoveSS(PENDING_OAUTH_PROVIDER_KEY);
  safeWriteLSDurable(KEY, { startedAt, receivedAt: Date.now(), pending });
  if (pending) trackEvent(ANALYTICS_EVENTS.SIGNUP_EMAIL_PENDING);
}

export function consumeEmailSignup(
  createdAt: string | null | undefined,
  verified: boolean,
): boolean {
  const request = safeReadLSDurable<{
    startedAt: number;
    receivedAt: number;
    pending: boolean;
  }>(KEY);
  if (!request) return false;
  safeRemoveLSDurable(KEY);
  const { startedAt, receivedAt, pending } = request;
  const created = createdAt ? Date.parse(createdAt) : NaN;
  // Prefer missing an attribution to counting a prior account, a delayed
  // unrelated registration, or an unverified session as a new signup.
  return (
    Number.isFinite(startedAt) &&
    Number.isFinite(receivedAt) &&
    typeof pending === "boolean" &&
    (!pending || verified) &&
    Date.now() - startedAt <= DAY &&
    created >= startedAt &&
    created <= receivedAt
  );
}
