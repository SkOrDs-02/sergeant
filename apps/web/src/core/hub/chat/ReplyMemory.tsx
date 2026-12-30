/** Status: Active */
import { useEffect, useState } from "react";
import { messages } from "@shared/i18n/uk";
import { meApi } from "@shared/api";
import { Button } from "@shared/components/ui/Button";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { isStateMutatingTool } from "@sergeant/shared";
import type { ChatActionCard } from "../../lib/hubChatActionCards";
import { PROFILE_SECTION_HASHES } from "../../profile/profileSectionNavigation";
import { viewMemoryRecord } from "./replyMemoryRecord";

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

function MemoryRecord({ content }: { content: string }) {
  const [open, setOpen] = useState(false);
  const view = viewMemoryRecord(content);
  if (view.kind === "short")
    return <p className="py-3 text-text break-words">{view.text}</p>;
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="focus-ring flex min-h-[44px] cursor-pointer list-none items-center gap-2 rounded-lg text-text [&::-webkit-details-marker]:hidden">
        <span
          className={
            open ? "min-w-0 flex-1 break-words py-3" : "min-w-0 flex-1 truncate"
          }
        >
          {view.title}
        </span>
        <MorphChevron open={open} className="text-subtle" />
      </summary>
      {view.sections.length > 0 && (
        <div className="space-y-2 pb-3 break-words">
          {view.sections.map((section, i) => (
            <p key={i}>
              {section.label && (
                <span className="font-semibold text-text">
                  {section.label}.{" "}
                </span>
              )}
              {section.text}
            </p>
          ))}
        </div>
      )}
    </details>
  );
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
      <ul className="divide-y divide-line border-y border-line">
        {rows.map((row, i) =>
          row !== null ? (
            <li key={ids[i]}>
              <MemoryRecord content={row} />
            </li>
          ) : null,
        )}
      </ul>
      {rows.includes(null) && <p>{copy.missing}</p>}
      <p>{copy.explanation}</p>
    </>
  );
}

/**
 * Хід, де Сержант лише записав щось у модуль (травму, воду, витрату): звіти з
 * памʼяті там нічого не пояснюють, тому блок не показуємо (рішення власника
 * 2026-12-30). Картки `hub` лишають блок: `remember` змінює саму памʼять.
 */
export function isRecordOnlyReply(cards: ChatActionCard[] | undefined) {
  return (
    Array.isArray(cards) &&
    cards.length > 0 &&
    cards.every(
      (card) => card.module !== "hub" && isStateMutatingTool(card.toolName),
    )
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
