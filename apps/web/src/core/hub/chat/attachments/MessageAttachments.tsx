/**
 * Status: Active
 *
 * Вкладення в бульбашках чату: мініатюри в повідомленні людини і картки
 * розпізнаного в репліці Сержанта.
 */
import { AttachmentDraftCard } from "./AttachmentDraftCard";
import {
  readAttachmentCards,
  readAttachmentThumbs,
  type AttachmentCardPatch,
} from "./attachmentTypes";

export type AttachmentCardChangeHandler = (
  messageId: string,
  recordId: string,
  patch: AttachmentCardPatch,
) => void;

export function MessageThumbs({ value }: { value: unknown }) {
  const thumbs = readAttachmentThumbs(value);
  if (thumbs.length === 0) return null;
  return (
    <ul
      className="mb-1.5 flex flex-wrap gap-1.5"
      aria-label={`Файлів: ${thumbs.length}`}
    >
      {thumbs.map((src, i) => (
        <li key={i}>
          {src ? (
            <img
              src={src}
              alt=""
              className="h-16 max-w-[96px] rounded-lg border border-line object-cover"
            />
          ) : (
            <div className="size-16 rounded-lg border border-line bg-panel" />
          )}
        </li>
      ))}
    </ul>
  );
}

export function MessageAttachmentCards({
  messageId,
  value,
  onChange,
}: {
  messageId: string;
  value: unknown;
  onChange?: AttachmentCardChangeHandler | undefined;
}) {
  const cards = readAttachmentCards(value);
  if (cards.length === 0) return null;
  return (
    <>
      {cards.map((card) => (
        <AttachmentDraftCard
          key={card.record.id}
          card={card}
          onChange={(patch) => onChange?.(messageId, card.record.id, patch)}
        />
      ))}
    </>
  );
}

/** Оновлює стан однієї картки в історії бесіди. */
export function patchAttachmentCard<
  M extends { id: string; attachmentCards?: unknown },
>(
  messages: M[],
  messageId: string,
  recordId: string,
  patch: AttachmentCardPatch,
): M[] {
  return messages.map((m) => {
    if (m.id !== messageId) return m;
    const cards = readAttachmentCards(m.attachmentCards).map((c) =>
      c.record.id === recordId ? { ...c, ...patch } : c,
    );
    return { ...m, attachmentCards: cards };
  });
}
