import {
  navigateAfterDialogBack,
  takeDismissedEntryForNavigation,
} from "@shared/hooks/useHistoryDismiss";
import { deviceDayKey } from "@sergeant/shared";
import { evidenceDay } from "../lib/evidenceDay";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useBrowserLocation } from "../../../core/hooks/useBrowserLocation";
import {
  fizrukRoutePath,
  parseFizrukSegments,
  parseLegacyFizrukHash,
  type FizrukPage,
} from "../lib/fizrukRouter";
import { safeReadStringSS, safeWriteSS } from "@shared/lib/storage/storage";

/**
 * Defect #1 (page-audit follow-up): the contextual back arrow in
 * `FizrukHeader` resolves to a hardcoded `workouts` target (see
 * `FizrukApp.contextualBackTarget`) — no matter whether the user actually
 * arrived from Progress, the journal, or an active workout session.
 *
 * Tracking the last non-`exercise` fizruk pathname here — and substituting
 * it in for a bare `workouts` target while currently on the exercise page
 * — makes «Назад» return to the real origin without any of those
 * call-sites needing to change. `sessionStorage` (not `localStorage`) is
 * deliberate: tab-scoped, survives a refresh within the tab (Hard Rule /
 * defect requirement), and degrades honestly to the pre-existing
 * `workouts` default once the tab/session is gone — e.g. a fresh
 * direct deep-link to `/fizruk/exercise/<id>` in a new tab, which is
 * exactly the "sensible default" the defect asks for.
 */
const EXERCISE_RETURN_SESSION_KEY = "fizruk_exercise_return_path";

/**
 * Path-based router for the Fizruk module (initiative 0006 §Phase 2.c —
 * migration of `useHashRoute<FizrukPage>` → react-router). Page id (plus
 * optional `exercise/<id>` tail segment) lives in the URL pathname so
 * deep-links from other modules (PWA action handlers, Hub recommendations,
 * push notifications) can target a specific Fizruk page directly.
 *
 * Public shape mirrors `useHashRoute<FizrukPage>` (`{ page, segments,
 * navigate }`) so the call-site swap in `FizrukApp.tsx` is a one-line
 * import change. Behaviour difference: `navigate` writes the pathname via
 * `react-router` instead of mutating `window.location.hash`.
 *
 * Accepted legacy shapes (one-time redirect on mount):
 *   - `/fizruk#workouts`            → `/fizruk/workouts`
 *   - `/fizruk#exercise/abc-123`    → `/fizruk/exercise/abc-123`
 *   - `/fizruk#/workouts`           → `/fizruk/workouts`
 *   - `/?module=fizruk#workouts`    → `/fizruk/workouts` (works because
 *     `useHubNavigation` re-runs once the path updates).
 *
 * Unknown ids fall back to `defaultPage` (default `"dashboard"`).
 */
export interface UseFizrukRouteResult {
  page: FizrukPage;
  /**
   * Extra path segments after `<page>/` — `exercise/<id>` gives one,
   * `workout/<id>/<itemId>` gives two (the item opened on its own screen
   * inside the session).
   */
  segments: readonly string[];
  evidenceDate?: string | undefined;
  reminderTemplateId?: string | null;
  clearWorkoutReminder?: () => void;
  navigate: (
    next: FizrukPage | string,
    options?: FizrukNavigateOptions,
  ) => void;
}

/**
 * `back` — «назад»-подібний перехід (POP або replace). `replace` — заміна
 * поточного запису історії з ЗБЕРЕЖЕННЯМ його `fizrukFrom`: перехід між
 * сусідніми вправами сесії не росте стеком, а системне «Назад» з будь-якої
 * вправи веде до списку вправ, а не до попередньої.
 */
export interface FizrukNavigateOptions {
  back?: boolean;
  replace?: boolean;
}

/**
 * Splits the pathname into fizruk route segments. The route is mounted as
 * `/fizruk/*` in `apps/web/src/core/app/router.tsx`, so:
 *   `/fizruk`                      → `[]`
 *   `/fizruk/workouts`             → `["workouts"]`
 *   `/fizruk/exercise/abc-123`     → `["exercise", "abc-123"]`
 *
 * Anything outside `/fizruk` returns `[]` (the hook treats it as the
 * default `dashboard` tab — this branch only fires during transient
 * navigations, the `<App />` shell unmounts FizrukApp before the next
 * render in practice).
 */
function pathnameToSegments(pathname: string): string[] {
  if (!pathname.startsWith("/fizruk")) return [];
  const tail = pathname.slice("/fizruk".length);
  if (tail === "" || tail === "/") return [];
  if (!tail.startsWith("/")) return [];
  return tail.slice(1).split("/").filter(Boolean);
}

export function useFizrukRoute(
  defaultPage: FizrukPage = "dashboard",
): UseFizrukRouteResult {
  const routerLocation = useLocation();
  const location = useBrowserLocation(routerLocation);
  const navigateRR = useNavigate();

  const parsed = useMemo(() => {
    const segs = pathnameToSegments(location.pathname);
    if (segs.length === 0) {
      return { page: defaultPage, segment: undefined, subSegment: undefined };
    }
    return parseFizrukSegments(segs);
  }, [location.pathname, defaultPage]);

  const shownDay = evidenceDay(location.search);
  const reminder =
    parsed.page === "dashboard" && shownDay && shownDay <= deviceDayKey();
  // A plan from yesterday must not resolve to today's start button.
  const outdated = reminder && shownDay !== deviceDayKey();
  const page = outdated ? "history" : parsed.page;
  useEffect(() => {
    if (outdated)
      void navigateRR("/fizruk/history?date=" + shownDay, { replace: true });
  }, [outdated, shownDay, navigateRR]);
  const segments = useMemo<readonly string[]>(() => {
    if (!parsed.segment) return [];
    return parsed.subSegment
      ? [parsed.segment, parsed.subSegment]
      : [parsed.segment];
  }, [parsed.segment, parsed.subSegment]);

  // Hash compat: when a legacy URL (`/fizruk#workouts`,
  // `/fizruk#exercise/abc-123`, `/?module=fizruk#workouts`) lands on this
  // hook, rewrite to the equivalent path-based URL and clear the hash.
  // One-shot per mount — afterwards all navigation is path-based.
  const compatRedirected = useRef(false);
  useEffect(() => {
    if (compatRedirected.current) return;
    compatRedirected.current = true;
    const legacy = parseLegacyFizrukHash();
    if (!legacy) return;
    const target = fizrukRoutePath(legacy.page, legacy.segment);
    navigateRR(target, { replace: true });
  }, [navigateRR]);

  // Defect #1: remember the last non-exercise page so `navigate("workouts")`
  // issued *while on the exercise page* can return there instead of the
  // hardcoded journal fallback. Only writes when we're NOT on the exercise
  // page, so the value survives the transition into `exercise/<id>` and
  // stays available for `navigate()` below to read.
  useEffect(() => {
    if (page === "exercise") return;
    safeWriteSS(EXERCISE_RETURN_SESSION_KEY, location.pathname);
  }, [location.pathname, page]);

  const navigate = useCallback(
    (next: FizrukPage | string, options?: FizrukNavigateOptions) => {
      // Accept either a typed `FizrukPage` (`navigate("workouts")`) or a
      // `<page>/<segment>` string (`navigate("exercise/abc-123")`) — the
      // legacy `useHashRoute` hook supported both, so the call-sites in
      // `FizrukApp.tsx` / `FizrukRouter.tsx` rely on the same shape.
      const raw = String(next || "").trim();
      const parts = raw.split("/").filter(Boolean);
      const result = parseFizrukSegments(parts);
      const goTo = (target: string) => {
        const from = (routerLocation.state as { fizrukFrom?: string } | null)
          ?.fizrukFrom;
        // Відомий попередній екран повертаємо через POP без дубля в історії.
        // Cold deep link потребує REPLACE, інакше «Назад» знов відкриє довідник.
        if (options?.back && from === target) {
          // Після закриття аркуша його запис ще може бути над вправою.
          // Уже запущений Back має завершитися перед переходом до списку.
          if (navigateAfterDialogBack(() => void navigateRR(-1))) return;
          void navigateRR(takeDismissedEntryForNavigation() ? -2 : -1);
          return;
        }
        // Після закриття форми перехід не має змагатися з її Back.
        const enter = (replace: boolean) => {
          void navigateRR(target, {
            replace,
            state: options?.replace
              ? routerLocation.state
              : { fizrukFrom: location.pathname },
          });
        };
        const replace = Boolean(options?.replace || options?.back);
        if (navigateAfterDialogBack(() => enter(replace))) return;
        enter(takeDismissedEntryForNavigation() || replace);
      };

      // Defect #1: the header's back arrow on the exercise page asks for
      // `workouts` with `back`. Redirect it to the remembered source page.
      // Without `back` the target is literal: the «Тренування» tab must open
      // its own page. Deep-links with no recorded source (fresh tab, no prior
      // fizruk navigation this session) fall through to `workouts` below.
      if (
        options?.back &&
        page === "exercise" &&
        result.page === "workouts" &&
        !result.segment
      ) {
        const remembered = safeReadStringSS(EXERCISE_RETURN_SESSION_KEY);
        if (remembered && remembered !== location.pathname) {
          goTo(remembered);
          return;
        }
      }

      const target = fizrukRoutePath(
        result.page,
        result.segment,
        result.subSegment,
      );
      if (location.pathname === target) return;
      goTo(target);
    },
    [location.pathname, navigateRR, page, routerLocation.state],
  );

  return {
    page,
    segments,
    navigate,
    evidenceDate: shownDay,
    clearWorkoutReminder: () => {
      const params = new URLSearchParams(location.search);
      if (!params.has("template")) return;
      params.delete("template");
      params.delete("date");
      void navigateRR(
        {
          pathname: location.pathname,
          search: params.toString(),
          hash: routerLocation.hash,
        },
        { replace: true, state: routerLocation.state },
      );
    },
    reminderTemplateId:
      reminder && !outdated
        ? new URLSearchParams(location.search).get("template")
        : null,
  };
}
