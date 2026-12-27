import { useCallback, useEffect, useState } from "react";
import { ANALYTICS_EVENTS, trackEvent } from "../observability/analytics";
import { pickRelease, type WhatsNewRelease } from "./releases";
import { readLastSeenId, writeLastSeenId } from "./storage";

/**
 * Стан рядка «Що нового» на Головній і аркуша, який він відкриває.
 *
 * Аркуш сам не вискакує (рішення власника 2026-12-28): рядок стоїть унизу
 * «Варто знати», доки людина не прочитає випуск або доки не мине
 * `RELEASE_VISIBLE_DAYS` від дати випуску (`pickRelease`). Прочитаним випуск
 * стає під час закриття аркуша чи переходу з нього, а не під час відкриття,
 * щоб рядок не зникав з-під відкритого аркуша.
 */
export interface UseWhatsNewOptions {
  /** `false`, поки сесія невідома або в людини ще немає жодного запису. */
  enabled: boolean;
  /** `user.createdAt` або `null` для анонімної сесії, див. `pickRelease`. */
  accountCreatedAt?: string | null;
}

export interface UseWhatsNewResult {
  /** Непрочитаний випуск або `null`: тоді рядка немає. */
  release: WhatsNewRelease | null;
  open: boolean;
  show: () => void;
  onClose: () => void;
  onFollow: (href: string) => void;
}

// `whats_new_shown` рахує випуск раз за сесію: Головна перемонтовується на
// кожному перемиканні вкладок.
const SESSION_SHOWN_RELEASE_IDS = new Set<string>();

/** Лише для тестів. */
export function __resetWhatsNewSessionForTesting(): void {
  SESSION_SHOWN_RELEASE_IDS.clear();
}

export function useWhatsNew({
  enabled,
  accountCreatedAt = null,
}: UseWhatsNewOptions): UseWhatsNewResult {
  const [seenId, setSeenId] = useState(readLastSeenId);
  const [open, setOpen] = useState(false);
  const release = enabled ? pickRelease(seenId, accountCreatedAt) : null;
  const id = release?.id;
  const date = release?.date;

  useEffect(() => {
    if (!id || SESSION_SHOWN_RELEASE_IDS.has(id)) return;
    SESSION_SHOWN_RELEASE_IDS.add(id);
    trackEvent(ANALYTICS_EVENTS.WHATS_NEW_SHOWN, { id, release_date: date });
  }, [id, date]);

  const show = useCallback(() => {
    if (!id) return;
    trackEvent(ANALYTICS_EVENTS.WHATS_NEW_OPENED, { id, source: "home" });
    setOpen(true);
  }, [id]);

  const markRead = useCallback(() => {
    if (id) {
      writeLastSeenId(id);
      setSeenId(id);
    }
    setOpen(false);
  }, [id]);

  const onClose = useCallback(() => {
    trackEvent(ANALYTICS_EVENTS.WHATS_NEW_DISMISSED, { id, via: "close" });
    markRead();
  }, [id, markRead]);

  const onFollow = useCallback(
    (href: string) => {
      trackEvent(ANALYTICS_EVENTS.WHATS_NEW_CTA_CLICKED, { id, href });
      markRead();
    },
    [id, markRead],
  );

  return { release, open, show, onClose, onFollow };
}
