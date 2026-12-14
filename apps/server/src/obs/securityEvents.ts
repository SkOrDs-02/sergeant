/**
 * I7 — Security events typed emitter.
 *
 * Two-layer design:
 *   1. `emitSecurityEvent(event)` — synchronous, never throws. Logs via Pino
 *      at appropriate level, bumps the rate-limit counter, and fans out to
 *      registered listeners.
 *   2. `onSecurityEvent(cb)` / `offSecurityEvent(cb)` — listener registry for
 *      out-of-process push (e.g. Telegram alerts in `securityRoom.ts`).
 *
 * Rate-limit: max `MAX_EVENTS_PER_MINUTE` emissions per (event type, source
 * network) per 60 s window. Source network = `/24` (IPv6 `/64`) of the
 * optional `ip`; without `ip` the bucket is per event type. A separate
 * per-event ceiling `MAX_EVENTS_PER_MINUTE_GLOBAL` bounds total fan-out when
 * a flood rotates source networks. Keying by source means forged requests
 * from one network cannot exhaust the budget and mask real alerts from
 * elsewhere. Suppressed events are counted in a separate Pino warn — the
 * rate limiter itself never throws.
 *
 * Privacy: `userIdHash` MUST be sha256(userId).slice(0,16) — the raw userId
 * must never appear in this payload (L10 hardening). Callers use `hashUserId`
 * from `lib/userIdHash.ts`.
 *
 * See docs/start/instructions/security-events.md for operator playbook.
 */

import { ipPrefix } from "../auth/sessionFingerprint.js";
import { logger } from "./logger.js";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type SecurityEventName =
  | "mono_webhook_bad_payload"
  | "stripe_webhook_bad_sig"
  | "liqpay_webhook_bad_sig"
  | "plata_webhook_bad_sig"
  | "auth_session_ua_drift"
  | "auth_apple_client_secret_failed"
  | "prompt_injection_attempt"
  | "transcribe_usd_cap_hit"
  | "speech_usd_cap_hit"
  | "chat_tool_cap_hit";

export type SecurityEventSeverity =
  "critical" | "high" | "medium" | "low" | "info";

export interface SecurityEvent {
  event: SecurityEventName;
  severity: SecurityEventSeverity;
  /** sha256(userId).slice(0,16) — never the raw userId (L10). */
  userIdHash?: string | undefined;
  details: string;
  /** ISO 8601 — set automatically if omitted. */
  timestamp?: string | undefined;
  /**
   * Client IP of the request that triggered the event. Used ONLY to pick the
   * rate-limit bucket (by `/24` / `/64`); never logged and never passed to
   * listeners.
   */
  ip?: string | undefined;
}

/** Resolved form with guaranteed timestamp, used by listeners. */
export interface ResolvedSecurityEvent extends Omit<SecurityEvent, "ip"> {
  timestamp: string;
}

export type SecurityEventListener = (event: ResolvedSecurityEvent) => void;

// ─────────────────────────────────────────────────────────────────────────────
// Rate-limit state (per event type)
// ─────────────────────────────────────────────────────────────────────────────

/** Max events per (event type, source network) per 60 s window. */
export const MAX_EVENTS_PER_MINUTE = 10;

/**
 * Ceiling per event type across all source networks, so a flood that rotates
 * networks still cannot spam downstream consumers (Telegram) without bound.
 */
export const MAX_EVENTS_PER_MINUTE_GLOBAL = 60;

/**
 * Upper bound on tracked buckets. Only expired windows are evicted; while the
 * map is full of open windows, new sources share one overflow bucket per event
 * type (same per-source and global limits).
 */
export const MAX_RATE_BUCKETS = 1000;

const WINDOW_MS = 60_000;

interface RateBucket {
  count: number;
  windowStartMs: number;
}

const rateBuckets = new Map<string, RateBucket>();
const globalBuckets = new Map<string, RateBucket>();
/**
 * Спільний бакет на тип події для джерел, яким не знайшлось місця в повній
 * мапі. Розмір обмежений кількістю типів подій, тож окремої стелі не треба.
 */
const overflowBuckets = new Map<string, RateBucket>();

/**
 * Звільняє місце в мапі лише за рахунок вікон, що вже закрились. Відкрите
 * вікно не витісняємо ніколи: інакше джерело, яке вичерпало ліміт, після
 * заповнення мапи іншими джерелами отримало б свіжий лічильник.
 */
function evictExpiredBuckets(nowMs: number): void {
  for (const [key, bucket] of rateBuckets) {
    if (nowMs - bucket.windowStartMs >= WINDOW_MS) rateBuckets.delete(key);
  }
}

function takeToken(
  map: Map<string, RateBucket>,
  key: string,
  limit: number,
  nowMs: number,
): boolean {
  let bucket = map.get(key);
  if (!bucket || nowMs - bucket.windowStartMs >= WINDOW_MS) {
    if (bucket) map.delete(key);
    bucket = { count: 0, windowStartMs: nowMs };
    map.set(key, bucket);
  }
  if (bucket.count >= limit) return false;
  bucket.count++;
  return true;
}

/**
 * IPv4-mapped IPv6 (`::ffff:203.0.113.9`) зводимо до IPv4, інакше всі такі
 * адреси падають в один `/64` (`0:0:0:0::/64`) і різні мережі ділять бакет.
 */
function sourceNetwork(ip: string | undefined): string | null {
  const mapped = ip?.trim().match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  return ipPrefix(mapped?.[1] ?? ip);
}

function bucketKey(event: SecurityEventName, ip: string | undefined): string {
  const network = sourceNetwork(ip);
  return network ? `${event}|${network}` : event;
}

function isRateLimited(
  event: SecurityEventName,
  ip: string | undefined,
  nowMs: number,
): boolean {
  const key = bucketKey(event, ip);
  let sourceMap = rateBuckets;
  let sourceKey = key;
  if (!rateBuckets.has(key) && rateBuckets.size >= MAX_RATE_BUCKETS) {
    evictExpiredBuckets(nowMs);
    // Мапа повна відкритими вікнами. Нове джерело не глушимо наглухо (інакше
    // флуд однієї події заглушив би перші алерти всіх інших), а рахуємо в
    // спільному overflow-бакеті свого типу події. Відомі джерела рахуються
    // далі за своїми лічильниками, відкриті вікна не скидаються.
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      sourceMap = overflowBuckets;
      sourceKey = event;
    }
  }
  if (!takeToken(sourceMap, sourceKey, MAX_EVENTS_PER_MINUTE, nowMs))
    return true;
  return !takeToken(globalBuckets, event, MAX_EVENTS_PER_MINUTE_GLOBAL, nowMs);
}

// ─────────────────────────────────────────────────────────────────────────────
// Listener registry
// ─────────────────────────────────────────────────────────────────────────────

const listeners: SecurityEventListener[] = [];

/**
 * Register a listener. Called once at boot by `securityRoom.ts`
 * (or other push consumers). Returns an unsubscribe function.
 */
export function onSecurityEvent(cb: SecurityEventListener): () => void {
  listeners.push(cb);
  return () => offSecurityEvent(cb);
}

export function offSecurityEvent(cb: SecurityEventListener): void {
  const idx = listeners.indexOf(cb);
  if (idx !== -1) listeners.splice(idx, 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Severity → Pino level mapping
// ─────────────────────────────────────────────────────────────────────────────

function pinoLevel(
  severity: SecurityEventSeverity,
): "error" | "warn" | "info" | "debug" {
  switch (severity) {
    case "critical":
    case "high":
      return "error";
    case "medium":
      return "warn";
    case "low":
      return "info";
    case "info":
      return "debug";
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public emitter
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Emit a security event. Never throws. Rate-limited per (event type,
 * source network); see the module header.
 *
 * @example
 * emitSecurityEvent({
 *   event: "mono_webhook_bad_payload",
 *   severity: "high",
 *   details: "Zod validation failed: amount is NaN",
 * });
 */
export function emitSecurityEvent(event: SecurityEvent): void {
  const nowMs = Date.now();

  const { ip, ...publicEvent } = event;

  if (isRateLimited(event.event, ip, nowMs)) {
    // Emit a single Pino warn per suppressed event to keep visibility without
    // spamming downstream consumers.
    try {
      logger.warn({
        msg: "security_event_rate_limited",
        event: event.event,
        severity: event.severity,
      });
    } catch {
      /* logger must never crash the call site */
    }
    return;
  }

  const resolved: ResolvedSecurityEvent = {
    ...publicEvent,
    timestamp: publicEvent.timestamp ?? new Date(nowMs).toISOString(),
  };

  const logPayload = {
    msg: "security_event",
    event: resolved.event,
    severity: resolved.severity,
    details: resolved.details,
    timestamp: resolved.timestamp,
    ...(resolved.userIdHash ? { userIdHash: resolved.userIdHash } : {}),
  };

  try {
    const level = pinoLevel(resolved.severity);
    logger[level](logPayload);
  } catch {
    /* logger must never crash the call site */
  }

  // Fan-out to listeners (fire-and-forget; listener errors are isolated).
  for (const cb of listeners) {
    try {
      cb(resolved);
    } catch (err) {
      try {
        logger.warn({
          msg: "security_event_listener_error",
          event: resolved.event,
          err: err instanceof Error ? err.message : String(err),
        });
      } catch {
        /* ignore */
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Test helpers (exported only for Vitest — not part of production surface)
// ─────────────────────────────────────────────────────────────────────────────

/** Reset internal rate-limit state. For tests only. */
export function _resetRateLimitState(): void {
  rateBuckets.clear();
  globalBuckets.clear();
  overflowBuckets.clear();
}

/** Number of tracked per-source buckets. For tests only. */
export function _rateBucketCount(): number {
  return rateBuckets.size;
}

/** Current listener count. For tests only. */
export function _listenerCount(): number {
  return listeners.length;
}
