import {
  FEATURES,
  type Access,
  type FeatureId,
  type FeatureSpec,
} from "@sergeant/shared";
import type { useLocale } from "@shared/i18n/useLocale";

type PricingMessages = ReturnType<typeof useLocale>["messages"]["pricing"];
type FeatureLabelKey = Exclude<
  keyof PricingMessages["features"],
  "includedSr" | "excludedSr"
>;

export interface Feature {
  readonly label: string;
  /** Підпис ліміту під рядком (тижнева квота Free або «без ліміту»). */
  readonly limit?: string;
  /** `false`: рядок стилізується як «недоступно». */
  readonly included?: boolean;
}

export interface Tier {
  readonly id: "free" | "premium";
  readonly name: string;
  readonly price: string;
  readonly cadence: string;
  readonly tagline: string;
  readonly features: ReadonlyArray<Feature>;
  readonly highlight: boolean;
}

/**
 * Рядки таблиці `/pricing` і їхні підписи. Доступ і ліміти кожного рядка
 * читаються з реєстру `@sergeant/shared` `FEATURES` (спека
 * `docs/work/specs/access-tiers.md`), тож тут лише порядок і текст. Рядки
 * «без AI = ядро» стоять явно, щоб Free не виглядав урізаним.
 */
export const PRICING_ROWS: ReadonlyArray<
  readonly [FeatureId, FeatureLabelKey]
> = [
  ["tracking.manual", "manualTracking"],
  ["ai.actions", "aiActions"],
  ["ai.photo", "aiPhotoFoodShort"],
  ["ai.finykVision", "finykVision"],
  ["ai.attachments", "attachments"],
  ["bank.monoSync", "monoAutoSync"],
  ["sync.cloud", "cloudSync"],
  ["export.csv", "csvExport"],
  ["ai.voice", "voice"],
  ["ai.memoryRecall", "memoryRecall"],
  ["export.pdf", "pdfExport"],
  ["nutrition.weekPlan", "weekPlan"],
];

function freeCell(
  label: string,
  spec: FeatureSpec,
  t: PricingMessages,
): Feature {
  const access: Access = spec.free;
  // Урізана Free-форма закритої фічі (памʼять у чаті, sec-32): рядок
  // входить, підпис каже стелю.
  if (access === false && spec.freeItems !== undefined) {
    return {
      label,
      limit: `${t.limits.upTo}${spec.freeItems}${t.limits.memoryItems}`,
    };
  }
  if (typeof access === "object") {
    return { label, limit: `${access.perWeek}${t.limits.perWeek}` };
  }
  return access ? { label } : { label, included: false };
}

/**
 * Free-колонка показує всі рядки; Premium лише те, що він додає: квотні
 * рядки як «без ліміту», урізані на Free як повну форму і закриті на Free
 * фічі.
 */
export function buildTiers(t: PricingMessages): ReadonlyArray<Tier> {
  const free = PRICING_ROWS.map(([id, key]) =>
    freeCell(t.features[key], FEATURES[id], t),
  );
  const premium = premiumAdditions(t);
  return [
    {
      id: "free",
      name: t.tiers.freeName,
      price: t.tiers.freePrice,
      cadence: t.tiers.freeCadence,
      tagline: t.tiers.freeTagline,
      highlight: false,
      features: free,
    },
    {
      id: "premium",
      name: t.tiers.premiumName,
      price: t.tiers.premiumPrice,
      cadence: t.tiers.premiumCadence,
      tagline: t.tiers.premiumTagline,
      highlight: true,
      features: premium,
    },
  ];
}

/**
 * Що Premium додає до Free: квотні рядки як «без ліміту» і закриті на Free
 * фічі. Те саме, що Premium-колонка `/pricing`; Налаштування (PlanSection)
 * беруть список звідси, а не пишуть його вручну (ux-30: текст обіцяв у
 * Premium CloudSync, авто-Mono і CSV, які реєстр дає й Free).
 */
export function premiumAdditions(t: PricingMessages): ReadonlyArray<Feature> {
  const premium: Feature[] = [];
  for (const [id, key] of PRICING_ROWS) {
    const label = t.features[key];
    const spec: FeatureSpec = FEATURES[id];
    const access: Access = spec.free;
    if (typeof access === "object") {
      premium.push({ label, limit: t.limits.unlimited });
    } else if (access === false && spec.freeItems !== undefined) {
      premium.push({ label, limit: t.limits.fullMemory });
    } else if (access === false) {
      premium.push({ label });
    }
  }
  return premium;
}
