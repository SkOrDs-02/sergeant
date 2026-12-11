/**
 * Last validated: 2026-12-11
 * Status: Active
 *
 * Хук рівнів 2 і 3 категоризації комори
 * (`docs/work/specs/pantry-categorization-ai.md` § Фаза Б).
 *
 * Повертає синхронний пошук рішення кешу для `groupItemsByCategory` (рівень 2:
 * локальний стор) і, ПІСЛЯ першого рендера, у фоні віддає назви на
 * дозапитування (рівень 3). Мережа ніколи не на шляху рендера: перший кадр
 * малюється детермінованою категорією, а відповідь лише додає рішення в стор,
 * і позиція мовчки переїжджає (§8).
 *
 * Анонім (немає `auth.user`) і офлайн нічого не шлють. До готовності сховища
 * (`useStorageReady`) теж нічого: стор рішень і журнал питань ще порожні, і
 * вже вирішені назви пішли б на сервер повторно. Відсутній провайдер
 * автентифікації (ізольовані юніт-тести) теж вважається «без сесії».
 */
import { useEffect, useRef } from "react";
import { useAuthOptional } from "../../../core/auth/AuthContext";
import { useOnlineStatus } from "@shared/hooks/useOnlineStatus";
import { useStorageReady } from "../../../core/db/storageReady";
import { useCategoryDecisionLookup } from "../lib/pantryCategoryDecisions";
import type { PantryCategoryRefiner } from "../lib/pantryCategoryRefiner";

type IdleHandle = { cancel: () => void };

function whenIdle(fn: () => void): IdleHandle {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: 2_000 });
    return { cancel: () => window.cancelIdleCallback(id) };
  }
  const id = window.setTimeout(fn, 200);
  return { cancel: () => window.clearTimeout(id) };
}

export function usePantryCategoryRefine(names: readonly string[]) {
  const lookup = useCategoryDecisionLookup();
  const auth = useAuthOptional();
  const online = useOnlineStatus();
  const storageReady = useStorageReady();
  const hasSession = Boolean(auth?.user);
  const sessionRef = useRef(hasSession);
  const onlineRef = useRef(online);
  const refinerRef = useRef<PantryCategoryRefiner | null>(null);

  // Ключ списку назв: ефект не перезапускається на кожен новий масив-обгортку.
  const namesKey = names.join("\u0001");

  useEffect(() => {
    sessionRef.current = hasSession;
    onlineRef.current = online;
  }, [hasSession, online]);

  useEffect(() => {
    if (!storageReady || !hasSession || !online || names.length === 0) return;
    let cancelled = false;
    const handle = whenIdle(() => {
      void import("../lib/pantryCategoryRefiner")
        .then(async (mod) => {
          if (cancelled) return;
          if (!refinerRef.current) {
            const { nutritionApi } = await import("@shared/api");
            if (cancelled) return;
            refinerRef.current = mod.createPantryCategoryRefiner({
              resolve: (body) => nutritionApi.resolveCategoryCache(body),
              isOnline: () => onlineRef.current,
              hasSession: () => sessionRef.current,
            });
          }
          refinerRef.current.enqueue(names);
        })
        .catch(() => {
          // Чанк не завантажився: лишаємось на детермінованій категорії.
        });
    });
    return () => {
      cancelled = true;
      handle.cancel();
    };
    // `names` відстежується через `namesKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namesKey, hasSession, online, storageReady]);

  useEffect(
    () => () => {
      refinerRef.current?.dispose();
      refinerRef.current = null;
    },
    [],
  );

  return lookup;
}
