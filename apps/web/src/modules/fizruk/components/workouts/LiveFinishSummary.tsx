/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядок підсумку в діалозі «Завершити зараз?», що тікає, поки діалог
 * відкритий: тривалість у ньому рахується від «зараз», і знімок на момент
 * відкриття застарівав би (аудит 2026-11-29). `compute` викликається щосекунди.
 */
import { useEffect, useState } from "react";

export function LiveFinishSummary({ compute }: { compute: () => string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return <>{compute()}</>;
}
