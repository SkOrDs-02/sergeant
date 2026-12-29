/** Статус — Active. */
import { messages } from "@shared/i18n/uk";

// Текст моделі може містити скорочені суми, валюту перед числом або суму
// словами. За грошовим маркером ховаємо весь фрагмент, щоб не залишити частину
// числа.
export function hideMoneyText(text: string, hidden: boolean): string {
  return hidden &&
    /[₴$€£₽¥]|грн|грив|долар|євро|(?:^|[^a-z])(?:uah|usd|eur)(?![a-z])/iu.test(
      text,
    )
    ? messages.hub.digestHidden
    : text;
}
