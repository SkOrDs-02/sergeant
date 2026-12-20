/** Status: Active */
import { useEffect, useState } from "react";
import { messages } from "@shared/i18n/uk";
import { meApi } from "@shared/api";
import { Button } from "@shared/components/ui/Button";
import { PROFILE_SECTION_HASHES } from "../../profile/profileSectionNavigation";

const copy = messages.sergeant.replyMemory;

// Список відсортовано за спаданням id, cursor виключний. Після видалення
// сервер поверне попередній запис. Показувати його як джерело не можна.
async function readRecords(ids: number[], signal: AbortSignal) {
  const matched = new Map<number, string>();
  let below = Infinity;
  for (const id of [...ids].sort((a, b) => b - a)) {
    if (id >= below) continue;
    if (signal.aborted) break;
    const { items, nextCursor } = await meApi.listAiMemory(
      { limit: 20, cursor: id + 1 },
      { signal },
    );
    for (const item of items) {
      if (ids.includes(item.id)) matched.set(item.id, item.content);
    }
    if (nextCursor == null) break;
    // До наступного потрібного id можна перейти, пропускаючи проміжні сторінки.
    below = nextCursor;
  }
  return ids.map((id) => matched.get(id) ?? null);
}

function CurrentRecords({ ids }: { ids: number[] }) {
  const [rows, setRows] = useState<(string | null)[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readRecords(ids, signal).then(
      (result) => {
        if (!signal.aborted) setRows(result);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [ids]);
  if (failed) return <p role="alert">{copy.error}</p>;
  if (!rows) return <p role="status">{copy.loading}</p>;
  return (
    <>
      <p>{copy.source}</p>
      <ul className="list-disc pl-5 break-words">
        {rows.map((row, i) =>
          row !== null ? <li key={ids[i]}>{row}</li> : null,
        )}
      </ul>
      {rows.includes(null) && <p>{copy.missing}</p>}
      <p>{copy.explanation}</p>
    </>
  );
}

interface Props {
  ids: number[] | undefined;
  question: string;
  prepareQuestion: ((text: string) => void) | undefined;
}

export function ReplyMemory({ ids, question, prepareQuestion }: Props) {
  const [open, setOpen] = useState(false);
  const manage = (
    <a
      className="focus-ring inline-flex items-center min-h-11 underline text-style-caption text-muted"
      href={`/profile${PROFILE_SECTION_HASHES.memory}`}
    >
      {copy.manage}
    </a>
  );
  // Відновлена історія може прийти з імпортованої копії.
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 32 ||
    !ids.every(
      (id) =>
        Number.isSafeInteger(id) && id > 0 && id < Number.MAX_SAFE_INTEGER,
    )
  )
    return manage;
  return (
    <div
      className="ph-no-capture text-style-caption text-muted"
      data-sentry-block
    >
      <button
        type="button"
        className="focus-ring min-h-11 underline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {copy.toggle}
      </button>
      {open && (
        <div className="space-y-2">
          <CurrentRecords ids={ids} />
          {manage}
          {typeof question === "string" && question.trim() && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!prepareQuestion}
                onClick={() => prepareQuestion?.(question)}
              >
                {copy.prepare}
              </Button>
              <p>{prepareQuestion ? copy.check : copy.wait}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
