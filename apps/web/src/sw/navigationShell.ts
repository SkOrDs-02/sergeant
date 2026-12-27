/**
 * Звідки сервіс-воркер бере HTML для навігації. Чиста логіка без workbox, щоб
 * тестувалась під jsdom (той самий підхід, що `./offlineFallback`).
 *
 * AI-DANGER: HTML навігації і прекеш ассетів мають бути з ОДНІЄЇ збірки, тож
 * оболонка береться з прекешу, а не з мережі. До 2026-12-27 тут був
 * `NetworkFirst`: після деплою старий воркер віддавав НОВИЙ `index.html`, а
 * його чанків (хеші міняються майже в усіх) у старому прекеші немає. Тап по
 * пушу (`/?module=finyk`) тягнув ~90 файлів мобільною мережею паралельно з
 * установкою нового воркера, і один загублений чанк давав картку «Цей блок не
 * відкрився». Іконка (`/`) працювала, бо `/` без query віддає сам прекеш.
 * Свіжу збірку приносить оновлення воркера (`core/app/autoUpdate.ts`), а не
 * навігація.
 */
import { resolveOfflineShell } from "./offlineFallback";

/**
 * Адреси, які оболонка не перехоплює: API, службові шляхи Vercel і файли з
 * розширенням (`/robots.txt`). `NavigationRoute` звіряє `pathname + search`,
 * тож крапка в query (`?next=a.b`) файлом не вважається.
 */
export const NAVIGATION_DENYLIST: RegExp[] = [
  /^\/api\//,
  /^\/_vercel\//,
  /^\/\.well-known\//,
  /^\/(?:[^?]*\/)?[^/?]+\.[a-z0-9]+(?:\?|$)/i,
];

/**
 * Оболонка з прекешу; якщо її там немає (кеш стерто, квота), `fallback`
 * (мережа).
 */
export async function resolveNavigation<T>(
  matchShell: (url: string) => Promise<T | undefined | null>,
  fallback: () => Promise<T>,
): Promise<T> {
  const shell = await resolveOfflineShell(matchShell).catch(() => undefined);
  return shell ?? fallback();
}
