import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_LOCALE,
  type Locale,
  type LocalizedMessages,
  parseLocale,
  parseSupportedLocale,
  getMessages,
} from "./index";
import {
  safeReadStringLSDurable,
  safeWriteStringLSDurable,
} from "@shared/lib/storage/storage";

/**
 * `useLocale` — single source of truth for UI language selection.
 *
 * Resolution priority (highest wins):
 *   1. Supported `?lang=` on the current URL — explicit override (e.g.
 *      Stripe redirect-back with locale, marketing-shared link).
 *   2. `localStorage["sergeant:locale"]` — user's last persisted choice.
 *   3. `DEFAULT_LOCALE` ("uk").
 *
 * Під час монтування і `popstate` зберігаємо підтримувану мову з URL
 * в активне KV та localStorage. `setLocale('uk')` зберігає вибір
 * і прибирає `?lang` через `history.replaceState`.
 *
 * Чому НЕ react-router-dom `useSearchParams`: hook повинен бути доступним
 * з `<HubChatOverlay>`, `<PaywallModal>` тощо у contexts де router може
 * не бути присутнім (storybook, isolated tests). Native `URLSearchParams`
 * + `popstate` listener покриває use case без додаткової залежності.
 *
 * SSR safety: на сервері `window` undefined → повертаємо `DEFAULT_LOCALE`.
 * Sergeant — SPA-only зараз, але keeping SSR-safe не коштує нічого.
 */

const LOCALE_STORAGE_KEY = "sergeant:locale";

function readUrlLocale(): Locale | null {
  return parseSupportedLocale(
    new URLSearchParams(window.location.search).get("lang"),
  );
}

function readStoredLocale(): Locale {
  return parseLocale(safeReadStringLSDurable(LOCALE_STORAGE_KEY));
}

function readInitialLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  return readUrlLocale() ?? readStoredLocale();
}

export interface UseLocaleResult {
  /** Currently resolved locale ('uk' or 'en'). */
  locale: Locale;
  /**
   * Fully-resolved message catalog for the current locale. Uses the precise
   * literal type from `uk.ts` so consumers retain narrow autocomplete and
   * deep-key access (`messages.paywall["foo"].title`) without casts.
   */
  messages: LocalizedMessages;
  /** Imperative setter — persists to localStorage + cleans up `?lang` URL param. */
  setLocale: (next: Locale) => void;
}

export function useLocale(): UseLocaleResult {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);

  // Listen for back/forward navigation that changes `?lang=` (e.g. user hits
  // back after a Stripe redirect). `popstate` fires only on actual history
  // moves — not on pushState — which is exactly what we want.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const persistUrlLocale = (): Locale | null => {
      const next = readUrlLocale();
      if (next && safeReadStringLSDurable(LOCALE_STORAGE_KEY) !== next) {
        safeWriteStringLSDurable(LOCALE_STORAGE_KEY, next);
      }
      return next;
    };
    persistUrlLocale();
    const onPopState = () => {
      const next = persistUrlLocale() ?? readStoredLocale();
      setLocaleState((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    if (typeof window === "undefined") return;
    safeWriteStringLSDurable(LOCALE_STORAGE_KEY, next);
    // Clean `?lang=` from URL if present — without it, subsequent loads
    // resolve from localStorage cleanly. `history.replaceState` keeps the
    // user on the same URL без додаткового pushState navigation.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.delete("lang");
        window.history.replaceState(window.history.state, "", url);
      }
    } catch {
      /* malformed URL or cross-origin — ignore */
    }
  }, []);

  // Memoize the resolved catalog. `getMessages` for EN allocates a frozen
  // object on every call (per #3123 contract); without `useMemo` consumers
  // that pass `messages` in dep arrays (`useEffect(..., [messages])`,
  // `useMemo(..., [messages])`) would re-run every render. UK path keeps
  // referential identity intact (`getMessages('uk') === uk`).
  const messages = useMemo(() => getMessages(locale), [locale]);

  return { locale, messages, setLocale };
}
