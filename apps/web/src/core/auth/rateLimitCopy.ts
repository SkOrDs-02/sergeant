// AI-DANGER: лише `uk.core`. Файл підключає `AuthContext`, тобто критичний
// шлях: імпорт повного каталогу `@shared/i18n/uk` повертає ~30 kB brotli в
// eager-бандл (так сталось у #1745, eager виріс з 258 до 288 kB).
import { coreMessages } from "@shared/i18n/uk.core";

/**
 * Текст для 429 на формах входу. Сервер каже українською, скільки саме
 * чекати («Спробуй через 891 секунду») — тоді показуємо його слова, бо
 * клієнтська «хвилина» брехала б при вікні в 15 хв. Без числа чи без
 * кирилиці лишається клієнтський текст.
 */
export function rateLimitCopy(serverMessage: string): string {
  return /[а-яіїєґ]/i.test(serverMessage) && /\d/.test(serverMessage)
    ? serverMessage
    : coreMessages.auth.rateLimited;
}
