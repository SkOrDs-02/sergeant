/** Whisper ставить крапку в кінці, наче це речення. Для поля це шум. */
export function cleanDictatedText(text: string): string {
  return text
    .trim()
    .replace(/[.!?…]+$/u, "")
    .trim();
}
