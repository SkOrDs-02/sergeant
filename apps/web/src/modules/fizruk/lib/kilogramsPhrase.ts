import { pluralUa } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";

/** «кілограм» у потрібному відмінку для aria-підпису кроку ваги. */
export function kilogramsPhrase(value: number): string {
  const s = messages.fizruk.sessionExtra.steppers;
  const label = String(value).replace(".", ",");
  if (!Number.isInteger(value)) return `${label} ${s.kilogramFraction}`;
  const word = pluralUa(value, {
    one: s.kilogramOne,
    few: s.kilogramFew,
    many: s.kilogramMany,
  });
  return `${label} ${word}`;
}
