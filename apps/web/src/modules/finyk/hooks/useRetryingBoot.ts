/**
 * Бут кешу Фініка, який повторює невдалу спробу, коли людина повертається
 * на вкладку (`focus` / `visibilitychange`).
 *
 * AI-CONTEXT: раніше кожен бут робив одну спробу на весь час життя
 * компонента: `didBoot` ставився до результату, а збій лише логувався.
 * `FinykBootCluster` монтується один раз у `RootLayout`, тож після збою
 * (на iPhone база у воркері буває зайнята або воркер гине у фоні) кеш на
 * хабі лишався холодним до перезапуску, а `useFinykQuickStatsBoot`
 * мовчки не переписував знімок: «на головній застаріле число», поки
 * людина не відкриє Фінік, де ті самі хуки монтуються наново (фідбек
 * власника 2026-12-14).
 *
 * `boot` повертає `true`, лише коли саме цей виклик активував кеш. Якщо
 * кеш уже активував інший екземпляр, `boot` швидко повертає `false`, тож
 * повтор на фокусі нічого не коштує. `boot` і `onActivated` мають бути
 * стабільними (модульні функції): вони в залежностях ефекту.
 *
 * Last validated: 2026-12-14
 * Status: Active
 */
import { useEffect, useRef } from "react";

export function useRetryingBoot(
  userId: string | null,
  boot: (userId: string) => Promise<boolean>,
  onActivated: () => void,
): void {
  const done = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const attempt = () => {
      if (done.current || inFlight.current) return;
      inFlight.current = true;
      void boot(userId).then(
        (activated) => {
          inFlight.current = false;
          if (!activated) return;
          // Активацію сповіщаємо завжди: `boot` уже поставив свій прапорець,
          // і наступні спроби повернуть `false`, тож іншого шансу не буде.
          if (alive) done.current = true;
          onActivated();
        },
        () => {
          inFlight.current = false;
        },
      );
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") attempt();
    };

    attempt();
    window.addEventListener("focus", attempt);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.removeEventListener("focus", attempt);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, boot, onActivated]);
}
