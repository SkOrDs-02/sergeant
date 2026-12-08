import { Suspense, useEffect } from "react";
import { coreMessages } from "@shared/i18n/uk.core";
import { lazyImport } from "../lib/lazyImport";
import type { AppLockProps } from "./AppLock";

// AI-CONTEXT (2026-12-08): легка eager-оболонка замка. Сам екран PIN
// (`AppLock.tsx`: пін-пад, потоки встановлення/зміни, `uk.privacy`) важить
// ~4 kB brotli і раніше стояв на критичному шляху в кожного, хоча PIN
// увімкнений у меншості. Тепер він лінивий, а оболонка тримає те, що мусить
// спрацювати до першого кадру: непрозору завісу на `checking`.
//
// AI-DANGER: поки чанк екрана PIN вантажиться, на його місці стоїть та сама
// непрозора завіса `z-300`, тож дані не блимають і в цьому вікні. Приватний
// контент під замком окремо прибирає `isPrivateContentHidden` у
// `RootLayout`, тож навіть відхилений чанк не відкриває даних.
const LazyAppLock = lazyImport(() => import("./AppLock"), "AppLock");

function LockCurtain() {
  return (
    <div
      className="fixed inset-0 z-300 bg-bg"
      role="status"
      aria-busy="true"
      data-testid="app-lock-checking"
    >
      <span className="sr-only">{coreMessages.appLock.checking}</span>
    </div>
  );
}

export function AppLockGate(props: AppLockProps) {
  const { state } = props;

  // Холодний старт із PIN: поки креденшел перевіряється, гріємо чанк екрана
  // PIN, щоб після `checking` він уже був у памʼяті.
  useEffect(() => {
    if (state === "checking") LazyAppLock.preload();
  }, [state]);

  if (state === "idle") return null;
  if (state === "checking") return <LockCurtain />;

  return (
    <Suspense fallback={<LockCurtain />}>
      <LazyAppLock {...props} />
    </Suspense>
  );
}
