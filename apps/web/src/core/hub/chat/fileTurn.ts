import { withAttachmentContext } from "./turnRefs";

/**
 * Чи несе історія, яку отримає модель, вміст прикладених файлів. Те саме
 * вікно, що `historyForServer` (останні 10 непорожніх реплік): поки опис
 * файлу в ньому, інструкція з файлу може спрацювати й на пізнішому ході,
 * тож гейт згоди на запис (`requiresConfirmationOnFileTurn`) діє на кожному
 * такому ході, а не лише на тому, де файл приклали.
 */
export function historyHasFileContent(
  messages: ReadonlyArray<{
    role: string;
    text: string;
    attachmentContext?: unknown;
  }>,
): boolean {
  return messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      content: withAttachmentContext(m),
      file:
        typeof m.attachmentContext === "string" && m.attachmentContext !== "",
    }))
    .filter((m) => m.content.trim() !== "")
    .slice(-10)
    .some((m) => m.file);
}

/** Хід, на якому модель бачить вміст файлу: щойно прикладеного чи ще в історії. */
export function isFileTurn(
  newFiles: number,
  messages: Parameters<typeof historyHasFileContent>[0],
): boolean {
  return newFiles > 0 || historyHasFileContent(messages);
}
