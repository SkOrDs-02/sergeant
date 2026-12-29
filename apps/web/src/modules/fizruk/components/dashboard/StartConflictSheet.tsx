/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Аркуш «Уже є активне тренування» на Огляді. Текст береться з каталогу
 * (`messages.fizruk.activeWorkoutConflict`) — той самий, що в `FizrukApp` і
 * на «Тренуванні», без власної копії поруч.
 */
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n/uk";

export interface StartConflictSheetProps {
  readonly open: boolean;
  readonly applying?: boolean;
  readonly onClose: () => void;
  readonly onResolve: (resolution: "finish" | "discard") => void;
}

export function StartConflictSheet({
  open,
  applying,
  onClose,
  onResolve,
}: StartConflictSheetProps) {
  const copy = messages.fizruk.activeWorkoutConflict;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={copy.title}
      description={copy.description}
      panelClassName="fizruk-sheet max-w-md"
      zIndex={110}
      footer={
        <div className="flex flex-col gap-2">
          <Button
            variant="solid"
            tone="neutral"
            className="w-full h-12"
            disabled={applying}
            onClick={() => onResolve("finish")}
          >
            {copy.finish}
          </Button>
          <Button
            variant="solid"
            tone="danger"
            className="w-full h-12"
            disabled={applying}
            onClick={() => onResolve("discard")}
          >
            {copy.discard}
          </Button>
          <Button variant="outline" className="w-full h-12" onClick={onClose}>
            {messages.actions.cancel}
          </Button>
        </div>
      }
    />
  );
}
