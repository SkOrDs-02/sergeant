/** Статус — Active. */
import { messages } from "@shared/i18n/uk";

// Текст моделі може містити скорочені суми, валюту перед числом або суму
// словами. За грошовим маркером ховаємо весь фрагмент, щоб не залишити частину
// числа. Валюти ті самі, що у Фініку (`CURRENCY_SYMBOL`). Число без знака
// валюти впізнати не можна, тож фінансовий блок звіту ховаємо цілком.
const MONEY =
  /[₴$€£₽¥]|zł|Kč|грн|грив|долар|євро|злот|фунт|(?<!\p{L})(?:франк|крон)\p{L}{0,3}(?!\p{L})|(?<![a-z])(?:uah|usd|eur|gbp|pln|czk|chf)(?![a-z])/iu;

export function hideMoneyText(text: string, hidden: boolean): string {
  return hidden && MONEY.test(text) ? messages.hub.digestHidden : text;
}
