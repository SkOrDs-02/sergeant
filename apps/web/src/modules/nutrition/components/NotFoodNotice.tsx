/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import type { NutritionNotFoodKind } from "@sergeant/api-client";

/**
 * Відмова аналізу: на фото немає їжі.
 *
 * AI-CONTEXT: до цієї гілки картка рендерила КБЖВ, «Зберегти в журнал» і блок
 * «Уточнення порції» щойно результат був не-null — тож фото кота давало нулі,
 * «Впевненість: 100%» і питання «Чи є на фото щось інше, окрім кота?», а
 * кнопка збереження писала це в денний журнал як `macroSource: photoAI`.
 * Найдорожчою була саме кнопка, а не назва: вигадані нулі потрапляли в
 * `estimatedKcalShare` і в підсумок дня.
 */
const NOT_FOOD_COPY: Record<
  NutritionNotFoodKind,
  { title: string; unnamed: string; action: string }
> = {
  animal: {
    title: "Це тваринка",
    unnamed: "На фото тваринка.",
    action: "Погладь її, а для журналу зроби фото їжі.",
  },
  person: {
    title: "Це людина",
    unnamed: "На фото людина.",
    action: "Наведи камеру на тарілку або додай прийом вручну.",
  },
  receipt: {
    title: "Це чек, а не їжа",
    unnamed: "Це схоже на чек, а не на їжу.",
    action: "Чеки розбирає Фінік. Для журналу зроби фото страви.",
  },
  other: {
    title: "Не бачу тут страви",
    unnamed: "На фото немає їжі, для якої можна порахувати КБЖВ.",
    action: "Обери інше фото вище або додай прийом вручну.",
  },
};

export function NotFoodNotice({
  dishName,
  kind,
}: {
  dishName?: string | null | undefined;
  kind?: NutritionNotFoodKind | null | undefined;
}) {
  const what = (dishName || "").trim();
  const copy = NOT_FOOD_COPY[kind ?? "other"];
  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="text-style-body font-semibold text-text">
        {copy.title}
      </div>
      <p className="mt-1 text-style-body text-muted">
        {what
          ? `На фото схоже на «${what}», порахувати КБЖВ немає з чого.`
          : copy.unnamed}{" "}
        {copy.action}
      </p>
    </div>
  );
}
