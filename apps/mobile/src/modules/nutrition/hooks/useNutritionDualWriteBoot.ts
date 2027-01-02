/**
 * React hook that installs the mobile Nutrition dual-write context.
 *
 * Stage 4 PR #032 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Mirrors
 * `useFizrukDualWriteBoot` — see that file for rationale.
 *
 * Stage 8 PR #056n dropped the `feature.nutrition.sqlite_v2.dual_write`
 * flag — registration is now `userId`-gated only.
 */

import { useEffect } from "react";

import { useUser } from "@sergeant/api-client/react";

import { bootNutritionDualWrite } from "../lib/dualWriteBoot";

// Hub і вкладка можуть бути змонтовані одночасно. Для одного акаунта
// вони тримають один writer, доки його використовує хоча б один екран.
let activeBoot: {
  userId: string;
  mounts: number;
  teardown: () => void;
} | null = null;

export function useNutritionDualWriteBoot(): void {
  const { data: user } = useUser({
    retry: false,
    refetchOnWindowFocus: false,
  });
  const userId = user?.user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    if (activeBoot?.userId !== userId) {
      activeBoot = {
        userId,
        mounts: 0,
        teardown: bootNutritionDualWrite({ getUserId: () => userId }),
      };
    }
    const boot = activeBoot;
    boot.mounts += 1;
    return () => {
      boot.mounts -= 1;
      if (boot.mounts > 0) return;
      boot.teardown();
      if (activeBoot === boot) activeBoot = null;
    };
  }, [userId]);
}
