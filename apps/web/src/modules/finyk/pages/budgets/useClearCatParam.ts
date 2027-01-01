/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Прибирає одноразові параметри плану після вибору картки або форми.
 * Зберігає сторонні параметри.
 *
 * `replace: true` — службова навігація, нового запису в історії не буде.
 * Поза `<Router>` (ізольовані тести сторінки) хук нічого не робить: вибір
 * реалізації стабільний на весь час життя компонента, тож порядок хуків
 * не змінюється.
 */
import { useCallback } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";

function useClearCatParamRouted(): () => void {
  const location = useLocation();
  const navigate = useNavigate();
  return useCallback(() => {
    const params = new URLSearchParams(location.search);
    const keys = ["cat", "newLimit", "goal", "limit"];
    if (!keys.some((key) => params.has(key))) return;
    if (params.has("limit")) params.delete("period");
    for (const key of keys) params.delete(key);
    const search = params.toString();
    void navigate(
      { pathname: location.pathname, search: search ? `?${search}` : "" },
      { replace: true },
    );
  }, [location.pathname, location.search, navigate]);
}

const noop = () => {};
function useClearCatParamNoop(): () => void {
  return noop;
}

export function useClearCatParam(): () => void {
  const inRouter = useInRouterContext();
  const useImpl = inRouter ? useClearCatParamRouted : useClearCatParamNoop;
  return useImpl();
}
