/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Гігієна URL Фініка: канонічний шлях і назва вкладки браузера.
 *
 * - Невідомий сегмент (`/finyk/abc`) → `replace` на `/finyk`.
 * - Регістр нормалізується (`/finyk/ASSETS` → `/finyk/assets`).
 * - Аліаси (`/finyk/cards`, `/finyk/payments`) → канонічний сегмент (`replace`).
 * - Параметри (`?cat=…`) і хеш зберігаються.
 * - `document.title` показує поточну вкладку: «Sergeant · Фінік · Операції»
 *   (формат `titleForPath` решти модулів: «Sergeant · <модуль>»).
 */
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { NAV_ITEMS } from "./components/finykNav";
import { finykRoutePath, parseFinykSegments } from "./lib/finykRouter";

const PAGE_IDS: ReadonlySet<string> = new Set(NAV_ITEMS.map((i) => i.id));

/** Канонічний шлях для pathname під `/finyk`, або `null`, якщо він уже канонічний. */
export function canonicalFinykPath(pathname: string): string | null {
  if (!pathname.startsWith("/finyk")) return null;
  const tail = pathname.slice("/finyk".length);
  if (tail === "" || tail === "/") return null;
  if (!tail.startsWith("/")) return null;
  const segments = tail.slice(1).split("/").filter(Boolean);
  const first = segments[0]?.toLowerCase();
  if (!first) return "/finyk";
  const parsed = parseFinykSegments([first]);
  const known = PAGE_IDS.has(first) || parsed.redirectFrom !== undefined;
  const target = known ? finykRoutePath(parsed.page) : "/finyk";
  const current = pathname.replace(/\/+$/, "");
  return target === current ? null : target;
}

export function finykTabTitle(pageId: string): string {
  const label = NAV_ITEMS.find((i) => i.id === pageId)?.label;
  return label ? `Sergeant · Фінік · ${label}` : "Sergeant · Фінік";
}

export function useFinykUrlHygiene(page: string): void {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const target = canonicalFinykPath(location.pathname);
    if (target) {
      void navigate(`${target}${location.search}${location.hash}`, {
        replace: true,
      });
    }
  }, [location.pathname, location.search, location.hash, navigate]);

  useEffect(() => {
    const title = finykTabTitle(page);
    // `RootLayout` ставить загальний «Sergeant · Фінік» ефектом на зміну
    // pathname, а ефекти батька йдуть ПІСЛЯ дитячих: власний запис
    // відкладаємо на мікротаск, інакше він би одразу перезаписався.
    queueMicrotask(() => {
      document.title = title;
    });
  }, [page, location.pathname]);
}
