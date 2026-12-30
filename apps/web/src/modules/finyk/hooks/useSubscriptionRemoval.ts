// Status: Active. Сповіщення живе довше за екран Плану.
import { useLayoutEffect, useRef } from "react";
import { notifyFinykRoutineCalendarSync } from "../hubRoutineSync";
import { getCachedFinykSqliteState } from "../lib/sqliteReader";
import { blobsFromArray, stateWithSlice } from "../lib/sqliteWriter/extract.js";
import {
  afterFinykWrites,
  getFinykDualWriteRuntime,
  triggerFinykDualWrite,
} from "../lib/sqliteWriter/index.js";
import type { FinykStorageSlots } from "./useFinykStorageSlots";
import type { Subscription } from "./useStorage.types";

export function useSubscriptionRemoval(
  setSubscriptions: FinykStorageSlots["setSubscriptions"],
) {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return (removed: Subscription, index: number) => {
    const owner = getFinykDualWriteRuntime()?.userId;
    setSubscriptions((rows) => rows.filter((row) => row.id !== removed.id));
    notifyFinykRoutineCalendarSync();

    return () => {
      if (owner !== getFinykDualWriteRuntime()?.userId) return;
      if (mounted.current) {
        setSubscriptions((rows) => {
          if (rows.some((row) => row.id === removed.id)) return rows;
          const next = [...rows];
          next.splice(index, 0, removed);
          return next;
        });
        notifyFinykRoutineCalendarSync();
        return;
      }

      // Після виходу React уже не запустить запис. Дочекаймося видалення
      // і відновімо лише цей рядок, якщо його ще не повернув інший пристрій.
      void afterFinykWrites(() => {
        if (!owner || owner !== getFinykDualWriteRuntime()?.userId) return;
        if (
          getCachedFinykSqliteState().subscriptions.some(
            (row) => row.id === removed.id,
          )
        )
          return;
        triggerFinykDualWrite(
          stateWithSlice("subscriptions", []),
          stateWithSlice("subscriptions", blobsFromArray([removed])),
        );
        void afterFinykWrites(notifyFinykRoutineCalendarSync);
      });
    };
  };
}
