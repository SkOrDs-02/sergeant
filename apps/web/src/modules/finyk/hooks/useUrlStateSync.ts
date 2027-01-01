/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Дзеркало стану сторінки в параметри URL (`?m=…&q=…`), щоб він переживав
 * розмонтування: у Фініку вкладки — це маршрути, тож «Аналіз → Рік → тап по
 * категорії → Операції → Назад» повертав Аналіз на поточний місяць, бо `useState`
 * помирав разом зі сторінкою (звіт 2026-11-29).
 *
 * AI-CONTEXT: робоча копія стану лишається в `useState` власника, URL — її
 * дзеркало, а не друге джерело правди. Причини: (1) поле пошуку не повинно
 * чекати на навігацію React Router (вона йде в `startTransition`, і кероване
 * поле губило б символи); (2) дрил-даун з Аналітики підхоплює фільтр прямо в
 * рендері, до першого кадру. Два напрямки:
 *   - стан → URL (`replace` або `push` за `historyMode`), чужі параметри
 *     (`?date=`, `?tx=`, `?cat=`) не чіпаємо;
 *   - URL → стан, лише коли адресу змінив НЕ цей хук (Назад/Вперед, тап по
 *     активній вкладці). Власні записи впізнаємо за набором `written`: без
 *     цього пізній коміт «ab» затирав би вже набране «abc».
 * Поза роутером (юніт-тести хуків і сторінок без `MemoryRouter`) хук нічого
 * не робить: поведінка лишається як була. Реалізацію (з роутером чи без)
 * обирає `useInRouterContext()` стабільно на весь час життя компонента, як у
 * `pages/budgets/useClearCatParam.ts`; лише публічне API react-router.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
} from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";

interface LocationLike {
  key?: string;
  pathname: string;
  search: string;
  hash: string;
}

type HistoryMode = "push" | "replace";

type NavigateFn = (
  to: { pathname: string; search: string; hash: string },
  options: { replace: boolean },
) => unknown;

interface RouterHandle {
  location: LocationLike;
  navigate: NavigateFn;
}

function useRouterRouted(): RouterHandle {
  const location = useLocation();
  const navigate = useNavigate();
  return { location, navigate };
}

function useRouterNoop(): RouterHandle | null {
  return null;
}

/** Роутер (`location` + `navigate`) або `null`, коли компонент поза роутером. */
function useOptionalRouter(): RouterHandle | null {
  const inRouter = useInRouterContext();
  const useImpl = inRouter ? useRouterRouted : useRouterNoop;
  return useImpl();
}

/** Поточний `location` або `null`, коли компонент поза роутером. */
export function useOptionalLocation(): LocationLike | null {
  return useOptionalRouter()?.location ?? null;
}

/** Початковий `URLSearchParams` для ініціалізаторів `useState` (порожній поза роутером). */
export function useInitialUrlParams(): URLSearchParams {
  const loc = useOptionalLocation();
  const [initial] = useState(() => new URLSearchParams(loc?.search ?? ""));
  return initial;
}

export interface UrlStateSyncOptions<S> {
  /** Поточний стан; мусить мати стабільне посилання, доки не змінився. */
  state: S;
  /** Прийняти стан, розібраний з адреси (Назад/Вперед). */
  setState: (next: S) => void;
  parse: (params: URLSearchParams) => S;
  /** Записати стан у `params` (значення за замовчуванням видаляє ключі). */
  apply: (params: URLSearchParams, state: S) => void;
  equal: (a: S, b: S) => boolean;
  /** `push` для змін, що мають бути кроком в історії; решта `replace`. */
  historyMode: (prev: S, next: S) => HistoryMode;
}

export function useUrlStateSync<S>(options: UrlStateSyncOptions<S>): void {
  const router = useOptionalRouter();
  const location = router?.location ?? null;
  const navigate = router?.navigate ?? null;
  const { state } = options;

  const latest = useRef({ location, navigate, options });
  useLayoutEffect(() => {
    latest.current = { location, navigate, options };
  });

  const written = useRef(new Set<string>());
  const prevState = useRef(state);
  const mounted = useRef(false);
  const search = location?.search ?? null;
  const prevSearch = useRef(search);

  // Стан → URL.
  useEffect(() => {
    const { location: loc, navigate: nav, options: o } = latest.current;
    const prev = prevState.current;
    prevState.current = state;
    const isFirstRun = !mounted.current;
    mounted.current = true;
    if (!loc || !nav) return;
    const current = new URLSearchParams(loc.search);
    const next = new URLSearchParams(current);
    o.apply(next, state);
    const nextString = next.toString();
    if (nextString === current.toString()) return;
    const nextSearch = nextString ? `?${nextString}` : "";
    written.current.add(nextSearch);
    // Перший запис (підхоплений дрил-даун) не додає крок в історію.
    const mode: HistoryMode = isFirstRun
      ? "replace"
      : o.historyMode(prev, state);
    void nav(
      { pathname: loc.pathname, search: nextSearch, hash: loc.hash },
      { replace: mode === "replace" },
    );
  }, [state]);

  // URL → стан (адресу змінив не цей хук).
  useEffect(() => {
    const before = prevSearch.current;
    prevSearch.current = search;
    if (before === search || search === null) return;
    if (written.current.delete(search)) return;
    const o = latest.current.options;
    const parsed = o.parse(new URLSearchParams(search));
    if (!o.equal(parsed, o.state)) o.setState(parsed);
  }, [search]);
}

/**
 * Прибрати один параметр із адреси, лишивши решту (`replace`). Повертає
 * `false`, коли роутера чи параметра немає: тоді викликач користується власним способом.
 */
export function useRemoveUrlParam(): (name: string) => boolean {
  const router = useOptionalRouter();
  const location = router?.location ?? null;
  const navigate = router?.navigate ?? null;
  const latest = useRef({ location, navigate });
  useLayoutEffect(() => {
    latest.current = { location, navigate };
  });
  return useCallback((name: string) => {
    const { location: loc, navigate: nav } = latest.current;
    if (!loc || !nav) return false;
    const params = new URLSearchParams(loc.search);
    // Параметра немає в адресі — прибирати нічого, нехай діє колбек власника.
    if (!params.has(name)) return false;
    params.delete(name);
    const str = params.toString();
    void nav(
      {
        pathname: loc.pathname,
        search: str ? `?${str}` : "",
        hash: loc.hash,
      },
      { replace: true },
    );
    return true;
  }, []);
}
