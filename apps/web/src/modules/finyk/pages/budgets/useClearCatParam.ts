/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Прибирає одноразовий `?cat=…` з URL після того, як сторінка Планування його
 * опрацювала (розгорнула «Ліміти» і підсвітила картку). Без цього параметр
 * лишається в адресі й ефект розгортання спрацьовує знову на кожну зміну
 * `limitsOpen`, тож секцію неможливо згорнути.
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
    if (!params.has("cat") && !params.has("newLimit")) return;
    params.delete("newLimit");
    params.delete("cat");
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
