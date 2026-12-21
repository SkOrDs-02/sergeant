/**
 * Добір курсу внескам і поверненням валютних активів, які його ще не мають
 * (спека `docs/work/specs/finyk-saved-fx-at-contribution.md`): ручні записи
 * журналу, перший внесок нового активу і все, що створено до цієї спеки.
 *
 * Привʼязана подія бере фактичний курс своєї операції, решта питає в сервера
 * курс НБУ на дату події. Курс лягає в запис події і синкається разом з
 * активом. Будь-який збій запиту (офлайн, НБУ недоступний, старий API без
 * цього читання) лишає подію без курсу до наступного відкриття Фініка: у
 * «Відкладено за місяць» вона тим часом не входить і названа рядком.
 */
import { useEffect, useMemo, useRef } from "react";
import type { AssetFxRate } from "@sergeant/finyk-domain/domain/assets";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { useOnlineStatus } from "@shared/hooks/useOnlineStatus";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { useAuthOptional } from "../../../core/auth/AuthContext";
import { useStorageReady } from "../../../core/db/storageReady";
import { fromDomainAsset, toDomainAsset } from "../lib/manualAssetAdapter";
import { txEventFxRate } from "../pages/transactions/useAssetLinks";
import type { ManualAsset } from "./useStorage";
import { useFinykMirrorTransactions } from "./useFinykStatTransactions";

/** Валюти, для яких сервер віддає курс НБУ (`NBU_RATE_CURRENCY_CODES`). */
const NBU_CODE_BY_CURRENCY: Readonly<Record<string, 840 | 978>> = {
  USD: 840,
  EUR: 978,
};
/** Стеля різних дат на запит (`NBU_RATES_MAX_DATES` у `@sergeant/shared`). */
const MAX_DATES_PER_REQUEST = 14;

export interface NbuRatePair {
  currencyCode: 840 | 978;
  date: string;
}

export interface NbuRateRow {
  currencyCode: number;
  date: string;
  uahPerUnit: number;
  sourceDate: string;
}

export interface EventRateNeeds {
  /** Курс уже відомий з привʼязаної операції: id події → курс. */
  fromTx: Map<string, AssetFxRate>;
  /** Події, яким потрібен курс НБУ: id події → пара для запиту. */
  fromNbu: Map<string, NbuRatePair>;
}

function hasRate(rate: AssetFxRate | undefined): boolean {
  const n = Number(rate?.uahPerUnit);
  return Number.isFinite(n) && n > 0;
}

/**
 * Внески й повернення негривневих активів без курсу. Подія з датою, пізнішою
 * за сьогодні за Києвом, чекає: курсу на неї ще немає.
 */
export function collectEventRateNeeds(
  assets: readonly ManualAsset[],
  transactions: readonly Transaction[],
  kyivToday: string,
): EventRateNeeds {
  const txById = new Map(transactions.map((tx) => [tx.id, tx]));
  const needs: EventRateNeeds = { fromTx: new Map(), fromNbu: new Map() };
  for (const raw of assets) {
    const asset = toDomainAsset(raw);
    if (asset.currency === "UAH") continue;
    for (const e of asset.events ?? []) {
      if (e.type !== "contribution" && e.type !== "withdrawal") continue;
      if (hasRate(e.fxRate)) continue;
      const tx = e.txId ? txById.get(e.txId) : undefined;
      const rate = tx
        ? txEventFxRate(tx, asset.currency, e.amountMinor, e.date)
        : null;
      if (rate) {
        needs.fromTx.set(e.id, rate);
        continue;
      }
      const currencyCode = NBU_CODE_BY_CURRENCY[asset.currency];
      if (currencyCode && e.date <= kyivToday) {
        needs.fromNbu.set(e.id, { currencyCode, date: e.date });
      }
    }
  }
  return needs;
}

/**
 * Кладе курс у події, які його ще не мають. Подію з курсом не чіпає, тож
 * повторний прогін нічого не переписує: без змін повертається той самий
 * масив, і запис у сховище не будиться.
 */
export function applyEventRates(
  assets: ManualAsset[],
  rates: ReadonlyMap<string, AssetFxRate>,
): ManualAsset[] {
  let anyChanged = false;
  const next = assets.map((raw) => {
    const asset = toDomainAsset(raw);
    let changed = false;
    const events = (asset.events ?? []).map((e) => {
      const rate = rates.get(e.id);
      if (!rate || hasRate(e.fxRate)) return e;
      changed = true;
      return { ...e, fxRate: rate };
    });
    if (!changed) return raw;
    anyChanged = true;
    return fromDomainAsset({ ...asset, events }, raw);
  });
  return anyChanged ? next : assets;
}

function pairKey(pair: NbuRatePair): string {
  return `${pair.currencyCode}:${pair.date}`;
}

/** Унікальні пари порціями, у кожній не більше 14 різних дат. */
export function chunkRatePairs(pairs: Iterable<NbuRatePair>): NbuRatePair[][] {
  const unique = new Map<string, NbuRatePair>();
  for (const p of pairs) unique.set(`${p.currencyCode}:${p.date}`, p);
  const byDate = new Map<string, NbuRatePair[]>();
  for (const p of unique.values()) {
    byDate.set(p.date, [...(byDate.get(p.date) ?? []), p]);
  }
  const dates = [...byDate.keys()].sort();
  const chunks: NbuRatePair[][] = [];
  for (let i = 0; i < dates.length; i += MAX_DATES_PER_REQUEST) {
    chunks.push(
      dates
        .slice(i, i + MAX_DATES_PER_REQUEST)
        .flatMap((d) => byDate.get(d) ?? []),
    );
  }
  return chunks;
}

/**
 * Курси НБУ для подій. Порція, запит якої впав, просто не дає курсів:
 * виняток назовні не йде.
 */
export async function fetchEventRates(
  fromNbu: ReadonlyMap<string, NbuRatePair>,
  getNbuRates: (body: {
    pairs: NbuRatePair[];
  }) => Promise<{ rates: readonly NbuRateRow[] }>,
): Promise<Map<string, AssetFxRate>> {
  const byPair = new Map<string, AssetFxRate>();
  for (const pairs of chunkRatePairs(fromNbu.values())) {
    try {
      const { rates } = await getNbuRates({ pairs });
      for (const r of rates) {
        byPair.set(`${r.currencyCode}:${r.date}`, {
          uahPerUnit: r.uahPerUnit,
          asOf: r.sourceDate,
        });
      }
    } catch {
      // Курсу поки немає: спробуємо при наступному відкритті Фініка.
    }
  }
  const out = new Map<string, AssetFxRate>();
  for (const [eventId, p] of fromNbu) {
    const rate = byPair.get(`${p.currencyCode}:${p.date}`);
    if (rate) out.set(eventId, rate);
  }
  return out;
}

export function useAssetEventRates({
  manualAssets,
  setManualAssets,
}: {
  manualAssets: readonly ManualAsset[] | undefined;
  setManualAssets: (updater: (assets: ManualAsset[]) => ManualAsset[]) => void;
}): void {
  const auth = useAuthOptional();
  const online = useOnlineStatus();
  const storageReady = useStorageReady();
  const hasSession = Boolean(auth?.user);
  const transactions = useFinykMirrorTransactions();
  // Пари, про які сервер уже питали в цьому відкритті: без курсу у відповіді
  // вони чекають наступного відкриття, а не крутять запит по колу.
  const askedRef = useRef(new Set<string>());
  // Курси, які сервер уже віддав: новий внесок на ту саму дату бере курс
  // звідси, без другого запиту.
  const knownRef = useRef(new Map<string, AssetFxRate>());
  const needsRef = useRef<EventRateNeeds | null>(null);

  const needs = useMemo(
    () =>
      collectEventRateNeeds(manualAssets ?? [], transactions, getKyivDayKey()),
    [manualAssets, transactions],
  );
  const needsKey = [...needs.fromTx.keys(), "|", ...needs.fromNbu.keys()].join(
    "\u0001",
  );

  useEffect(() => {
    if (!storageReady) return;
    needsRef.current = needs;
    // Читає потреби на момент виклику, а не запиту: відповідь, що прийшла
    // після зміни активів, однаково лягає в події, яким вона потрібна.
    const applyKnown = () => {
      const current = needsRef.current;
      if (!current) return;
      const rates = new Map(current.fromTx);
      for (const [eventId, pair] of current.fromNbu) {
        const rate = knownRef.current.get(pairKey(pair));
        if (rate) rates.set(eventId, rate);
      }
      if (rates.size > 0) {
        setManualAssets((list) => applyEventRates(list, rates));
      }
    };
    applyKnown();
    if (!hasSession || !online) return;
    const fresh = new Map(
      [...needs.fromNbu].filter(([, p]) => !askedRef.current.has(pairKey(p))),
    );
    if (fresh.size === 0) return;
    for (const p of fresh.values()) askedRef.current.add(pairKey(p));
    void import("@shared/api")
      .then(({ apiClient }) =>
        fetchEventRates(fresh, (body) => apiClient.finyk.getNbuRates(body)),
      )
      .then((rates) => {
        for (const [eventId, pair] of fresh) {
          const rate = rates.get(eventId);
          if (rate) knownRef.current.set(pairKey(pair), rate);
        }
        applyKnown();
      })
      .catch(() => {
        // Чанк клієнта не завантажився: події лишаються без курсу.
      });
    // `needs` відстежується через `needsKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsKey, hasSession, online, storageReady, setManualAssets]);
}
