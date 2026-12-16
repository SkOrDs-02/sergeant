/**
 * Status: Active
 *
 * Подія `finyk_model_category_reviewed`: людина прийняла підказку моделі,
 * відхилила її («Не те») або змінила категорію, яку модель поставила сама (спека
 * `docs/work/specs/finyk-smart-categorization.md`, ризик 3). Контракт
 * payload описано в `analyticsEvents.valueLoops.ts` §4.
 */
import type { MerchantModelVerdict } from "@sergeant/finyk-domain/lib/merchantModelCategory";
import {
  ANALYTICS_EVENTS,
  trackEvent,
} from "../../../core/observability/analytics";
import { MANUAL_INCOME_TAXONOMY } from "@sergeant/finyk-domain/lib/manualTaxonomy";
import { MCC_CATEGORIES, INCOME_CATEGORIES } from "../constants";

// Вибір категорії надходження пише id з `MANUAL_INCOME_TAXONOMY` («salary»),
// тож і вони вбудовані, а не кастомні (надходження в моделі з 2026-12-16).
const BUILTIN_IDS: ReadonlySet<string> = new Set([
  ...MCC_CATEGORIES.map((c) => c.id),
  ...INCOME_CATEGORIES.map((c) => c.id),
  ...MANUAL_INCOME_TAXONOMY.map((c) => c.id),
]);

export type ModelCategoryReviewPayload = {
  mode: "auto" | "suggestion";
  outcome: "accepted" | "corrected" | "dismissed";
  model_category: string;
  chosen_kind: "builtin" | "custom" | "cleared" | "none";
  chosen_category: string | null;
  confidence_bucket: "lt50" | "50_80" | "gte80";
};

function confidenceBucket(
  f: number,
): ModelCategoryReviewPayload["confidence_bucket"] {
  if (f >= 0.8) return "gte80";
  if (f >= 0.5) return "50_80";
  return "lt50";
}

/**
 * Payload для зміни категорії операції, на якій є рішення моделі, або
 * `null`, коли подію слати не треба: підказку не приймали, а «авто» лишили
 * як було.
 */
export function modelCategoryReviewPayload(
  verdict: MerchantModelVerdict,
  chosen: string | null,
  via: "hint" | "picker" | "dismiss",
): ModelCategoryReviewPayload | null {
  if (via === "dismiss") {
    // Хрестик є лише на невпевненій підказці; категорію він не міняє.
    if (verdict.auto) return null;
    return {
      mode: "suggestion",
      outcome: "dismissed",
      model_category: verdict.categoryId,
      chosen_kind: "none",
      chosen_category: null,
      confidence_bucket: confidenceBucket(verdict.confidence),
    };
  }
  let outcome: ModelCategoryReviewPayload["outcome"];
  if (via === "hint") {
    if (chosen !== verdict.categoryId) return null;
    outcome = "accepted";
  } else {
    // Вибір у списку при підказці не є відповіддю на неї; при «авто» той
    // самий вибір лише закріплює категорію моделі.
    if (!verdict.auto || chosen === verdict.categoryId) return null;
    outcome = "corrected";
  }
  const builtin = chosen !== null && BUILTIN_IDS.has(chosen);
  return {
    mode: verdict.auto ? "auto" : "suggestion",
    outcome,
    model_category: verdict.categoryId,
    chosen_kind: chosen === null ? "cleared" : builtin ? "builtin" : "custom",
    chosen_category: builtin ? chosen : null,
    confidence_bucket: confidenceBucket(verdict.confidence),
  };
}

export function trackModelCategoryReviewed(
  verdict: MerchantModelVerdict | null,
  chosen: string | null,
  via: "hint" | "picker" | "dismiss",
): void {
  if (!verdict) return;
  const payload = modelCategoryReviewPayload(verdict, chosen, via);
  if (payload) {
    trackEvent(ANALYTICS_EVENTS.FINYK_MODEL_CATEGORY_REVIEWED, payload);
  }
}
