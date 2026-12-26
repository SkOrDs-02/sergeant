/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Як промпти коуча й тижневого звіту говорять про калорії.
 *
 * Канон nutrition §5.2: журнал їжі може бути неповним, і Sergeant цього не
 * бачить. Тому модель отримує факт про записане й різницю з ціллю, а не
 * вердикт «дефіцит» (рішення власника 2026-12-26 «Уся рекомендація»). Раніше
 * вердикт давали дні з трьома типами прийомів: 600 ккал трьома записами
 * проходили як повний день, а два прийоми на день не проходили ніколи.
 */
import { pluralDays } from "@sergeant/shared";

/** Менша різниця з ціллю нічого не каже про тиждень. */
const NEAR_TARGET_KCAL = 50;

export function recordedKcalFact(input: {
  avgKcal?: number | null | undefined;
  targetKcal?: number | null | undefined;
  daysLogged?: number | null | undefined;
}): string {
  const avg = Math.round(input.avgKcal ?? 0);
  const target = Math.round(input.targetKcal ?? 0);
  const days = input.daysLogged ?? 0;
  const recorded = `записано в середньому ${avg} ккал за ${days} ${pluralDays(days)}`;
  if (target <= 0) return `${recorded}, ціль невідома`;
  const diff = avg - target;
  if (Math.abs(diff) <= NEAR_TARGET_KCAL) {
    return `${recorded}, близько до цілі ${target} ккал`;
  }
  return `${recorded}, на ${Math.abs(diff)} ${diff < 0 ? "менше" : "більше"} за ціль ${target} ккал`;
}

export const RECORDED_FOOD_RULE = `ХАРЧУВАННЯ: ТИ БАЧИШ ЗАПИСАНЕ, А НЕ ЗʼЇДЕНЕ.
- Журнал може бути неповним, і скільки людина справді зʼїла, ти не знаєш. Кажи «записано», а не «ти їв» чи «ти їла».
- Не пиши «дефіцит», «профіцит», «недоїв» чи «переїв», зокрема за словами з памʼяті.
- Різниця записаного з ціллю не підстава радити їсти більше чи менше і не пояснення втоми, ваги чи тренувань.`;
