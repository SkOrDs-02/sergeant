/**
 * Розклад майбутніх надходжень від активів: купони й погашення ОВДП та
 * закінчення депозиту. Форма елементів сумісна з `FinykFlow`
 * (`domain/flowSchedule.ts`, напрям "+"), тож UI може показати їх поруч із
 * «Мені винні».
 *
 * AI-CONTEXT: це ОКРЕМА функція, і в `buildFinykFlowSchedule` вона не
 * входить. Питання «чи враховувати очікувані надходження в денній нормі
 * "Можна сьогодні"» за власником (рішення ще немає): доки його немає,
 * `selectPlannedOutflows` і денна норма цих потоків не бачать.
 *
 * День - за годинником пристрою (ADR-0078), як і решта логіки активів.
 */
import type { FinykFlow } from "../flowSchedule.js";
import type { ManualAsset } from "./types.js";
import {
  assetKindOf,
  dayNumber,
  depositValueMinor,
  isAssetClosed,
  localTodayKey,
  ovdpLots,
  ovdpUpcomingCoupons,
  toUahMinor,
} from "./valuation.js";

export type AssetInflowKind = "ovdp_coupon" | "ovdp_principal" | "deposit_end";

export interface AssetInflowFlow extends FinykFlow {
  sign: "+";
  /** Гривні (`FinykFlow.amount`), після конвертації за курсом активу. */
  amount: number;
  kind: AssetInflowKind;
  assetId: string;
  /** Валюта самого активу (сума в ній: `sourceAmountMinor`). */
  sourceCurrency: string;
  sourceAmountMinor: number;
}

function localDateOf(dayKey: string): Date {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/**
 * Майбутні надходження активів, за датою. Враховано:
 * - ОВДП: купон кожної майбутньої купонної дати (кількість облігацій на
 *   сьогодні × номінал × ставка / купонів на рік × (1 - податок)) і окремим
 *   потоком повернення номіналу в день погашення;
 * - депозит із `endDate`: вартість на кінець строку (тіло + відсотки за
 *   вирахуванням податку; для `payout` лише тіло, відсотки приходять подіями).
 *
 * Закриті активи, активи без дат і негривневі без курсу пропускаються
 * (останні в капітал теж не входять). Продажі облігацій після сьогодні невідомі
 * й не враховуються.
 */
export function buildAssetInflowSchedule(
  assets: readonly ManualAsset[] | null | undefined,
  now: Date = new Date(),
): AssetInflowFlow[] {
  const today = localTodayKey(now);
  const todayDay = dayNumber(today) as number;
  const out: AssetInflowFlow[] = [];

  const push = (
    asset: ManualAsset,
    kind: AssetInflowKind,
    dayKey: string,
    minor: number,
  ) => {
    const uah = toUahMinor(asset, minor);
    const day = dayNumber(dayKey);
    if (
      uah === null ||
      !Number.isFinite(uah) ||
      day === null ||
      day <= todayDay ||
      minor <= 0
    )
      return;
    out.push({
      id: `asset-${asset.id}-${kind}-${dayKey}`,
      name: asset.name || null,
      amount: uah / 100,
      sign: "+",
      currency: "₴",
      daysLeft: day - todayDay,
      dueDate: localDateOf(dayKey),
      dueDayKey: dayKey,
      kind,
      assetId: asset.id,
      sourceCurrency: asset.currency,
      sourceAmountMinor: minor,
    });
  };

  for (const asset of assets ?? []) {
    if (!asset || isAssetClosed(asset)) continue;
    const kind = assetKindOf(asset);
    if (kind === "ovdp" && asset.ovdp) {
      const params = asset.ovdp;
      const held = ovdpLots(asset, today).reduce((n, l) => n + l.count, 0);
      if (held <= 0) continue;
      const perYear = Number(params.couponsPerYear) || 2;
      const net = 1 - (Number(params.taxPct) || 0) / 100;
      const coupon = Math.round(
        (held *
          (Number(params.nominalMinor) || 0) *
          (Number(params.couponRatePct) / 100) *
          net) /
          perYear,
      );
      for (const dayKey of ovdpUpcomingCoupons(params, today)) {
        push(asset, "ovdp_coupon", dayKey, coupon);
      }
      push(
        asset,
        "ovdp_principal",
        params.maturityDate,
        held * (Number(params.nominalMinor) || 0),
      );
    } else if (kind === "deposit" && asset.deposit?.endDate) {
      const end = asset.deposit.endDate;
      push(asset, "deposit_end", end, depositValueMinor(asset, end));
    }
  }

  return out.sort(
    (a, b) =>
      a.dueDayKey.localeCompare(b.dueDayKey) || a.id.localeCompare(b.id),
  );
}
