import { useEffect, useRef } from "react";
import type { NavigateFunction } from "react-router-dom";
import { useToast } from "@shared/hooks/useToast";
import { coreMessages } from "@shared/i18n/uk.core";
import { hasDirtyState } from "@shared/lib/ui/dirtyState";
import { parseOpenPathMessage } from "../../sw/openPath";
import type { HubNavigation } from "../hooks/useHubNavigation";

const ASK_DURATION_MS = 10_000;

/**
 * Клік по сповіщенню, коли застосунок уже відкритий: воркер шле адресу, а
 * перехід робить сторінка, без перезавантаження. Якщо є незбережений ввід,
 * лишаємось на місці й питаємо.
 */
export function useNotificationOpen(
  navigate: NavigateFunction,
  openModule: HubNavigation["openModule"],
): void {
  const toast = useToast();
  const latest = useRef({ navigate, openModule, toast });
  useEffect(() => {
    latest.current = { navigate, openModule, toast };
  });

  useEffect(() => {
    const sw =
      "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
    if (!sw) return undefined;

    const open = (path: string) => {
      const url = new URL(path, window.location.origin);
      const module =
        url.pathname === "/" ? url.searchParams.get("module") : null;
      if (module) {
        latest.current.openModule(module, { source: "pwa_shortcut" });
      } else {
        void latest.current.navigate(path);
      }
    };

    let askId: number | null = null;
    const onMessage = (event: MessageEvent) => {
      const path = parseOpenPathMessage(event.data);
      if (!path) return;
      // Діє лише останнє натиснуте сповіщення.
      if (askId !== null) latest.current.toast.dismiss(askId);
      askId = null;
      const { pathname, search, hash } = window.location;
      if (path === pathname + search + hash) return;
      if (!hasDirtyState()) {
        open(path);
        return;
      }
      const t = coreMessages.notificationOpen;
      askId = latest.current.toast.info(t.unsaved, ASK_DURATION_MS, {
        label: t.open,
        dismissLabel: t.stay,
        // Згода отримана, тож повне завантаження: перехід усередині того самого
        // модуля лишив би відкритий аркуш поверх нового екрана.
        onClick: () => window.location.assign(path),
      });
    };
    sw.addEventListener("message", onMessage);
    return () => sw.removeEventListener("message", onMessage);
  }, []);
}
