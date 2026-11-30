/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import type {
  NutritionNotFoodHint,
  NutritionNotFoodKind,
} from "@sergeant/api-client";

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
  other: {
    title: "Не бачу тут страви",
    unnamed: "На фото немає їжі, для якої можна порахувати КБЖВ.",
    action: "Обери інше фото вище або додай прийом вручну.",
  },
};

/**
 * Чек і меню (D5): окрема відповідь поверх `notFoodKind: "other"`. Це опційне
 * поле, а не значення енума, щоб старі клієнти не падали на невідомому ключі.
 */
const NOT_FOOD_HINT_COPY: Record<
  NutritionNotFoodHint,
  { title: string; unnamed: string; action: string }
> = {
  receipt: {
    title: "Це чек, а не їжа",
    unnamed: "Це схоже на чек, а не на їжу.",
    action: "Чеки розбирає Фінік. Для журналу зроби фото страви.",
  },
  menu: {
    title: "Це меню, а не їжа",
    unnamed: "Це схоже на меню, а не на їжу.",
    action: "Для журналу сфотографуй страву, яку ти їси.",
  },
};

export function NotFoodNotice({
  dishName,
  kind,
  hint,
}: {
  dishName?: string | null | undefined;
  kind?: NutritionNotFoodKind | null | undefined;
  hint?: NutritionNotFoodHint | null | undefined;
}) {
  const what = (dishName || "").trim();
  const hinted = hint ? NOT_FOOD_HINT_COPY[hint] : undefined;
  // Запасний варіант на майбутнє: невідоме `kind` від новішого сервера не
  // має ронятись на `undefined.title`.
  const copy = hinted ?? NOT_FOOD_COPY[kind ?? "other"] ?? NOT_FOOD_COPY.other;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="text-style-body font-semibold text-text">
        {copy.title}
      </div>
      <p className="mt-1 text-style-body text-muted">
        {what && !hinted
          ? `На фото схоже на «${what}», порахувати КБЖВ немає з чого.`
          : copy.unnamed}{" "}
        {copy.action}
      </p>
    </div>
  );
}
