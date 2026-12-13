import type { TranscribeModule } from "@sergeant/shared";
import { VoiceMicButton } from "../VoiceMicButton";
import { cleanDictatedText } from "./cleanDictatedText";

export interface DictateButtonProps {
  module: TranscribeModule;
  /** Доступна назва кнопки: що саме диктують. */
  label: string;
  promptHint?: string;
  disabled?: boolean | undefined;
  onText: (text: string) => void;
  onError?: (message: string) => void;
}

/**
 * Мікрофон для поля з вільним текстом: розпізнане кладеться в поле, де
 * його видно й можна поправити до збереження. Тому без чипа підтвердження,
 * який потрібен там, де голос розбирається в кілька полів одразу.
 */
export function DictateButton({
  module,
  label,
  promptHint,
  disabled = false,
  onText,
  onError,
}: DictateButtonProps) {
  return (
    <VoiceMicButton
      module={module}
      size="md"
      label={label}
      disabled={disabled}
      confirmBeforeCommit={false}
      {...(promptHint ? { promptHint } : {})}
      {...(onError ? { onError } : {})}
      onResult={(transcript) => {
        const text = cleanDictatedText(transcript);
        if (text) onText(text);
      }}
    />
  );
}
