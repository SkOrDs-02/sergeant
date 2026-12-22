import { useCallback, useEffect, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Button } from "@shared/components/ui/Button";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { messages } from "@shared/i18n/uk";
import { JournalEntryCard } from "./JournalEntryCard";
import {
  JOURNAL_OPEN_STORAGE_KEY,
  readPersistedOpen,
  writePersistedOpen,
} from "./storage";
import type { JournalEntry } from "./storage";

const t = fizrukPagesMessages.body;

/**
 * Entries rendered before the «Показати ще» affordance kicks in
 * (defect #1 — the header badge used to claim the full count while the
 * body silently truncated to a fixed page with no way to reach the rest;
 * see `Exercise.tsx`'s `HISTORY_PAGE_SIZE` for the same pattern).
 */
const PAGE_SIZE = 15;

export function JournalSection({
  entries,
  onDelete,
}: {
  /**
   * Full journal, newest first. NOT pre-sliced by the caller — pagination
   * lives inside this component so the header count and the rendered list
   * can never disagree (defect #1).
   */
  entries: readonly JournalEntry[];
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState<boolean>(() =>
    readPersistedOpen(JOURNAL_OPEN_STORAGE_KEY, false),
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const totalCount = entries.length;
  const visibleEntries = entries.slice(0, visibleCount);

  // Sync open-state across tabs via the `storage` event so both tabs
  // reflect the same collapsed/expanded state without a page reload.
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key !== JOURNAL_OPEN_STORAGE_KEY) return;
      setOpen(e.newValue === "1");
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      writePersistedOpen(JOURNAL_OPEN_STORAGE_KEY, next);
      return next;
    });
  }, []);

  return (
    <section aria-label={messages.fizruk.journal.sectionAriaLabel}>
      <DisclosureRow
        title={messages.fizruk.journal.title}
        caption={`${totalCount} ${pluralUa(totalCount, {
          one: t.entryOne,
          few: t.entryFew,
          many: t.entryMany,
        })}`}
        open={open}
        onToggle={toggle}
      >
        {open && (
          <>
            <div className="space-y-2">
              {visibleEntries.map((entry) => (
                <JournalEntryCard
                  key={entry.id}
                  entry={entry}
                  onDelete={onDelete}
                />
              ))}
            </div>
            {totalCount > visibleCount && (
              <div className="flex flex-col items-center gap-2 pt-3">
                <p className="text-style-caption text-muted">
                  {messages.fizruk.journal.shownPrefix} {visibleCount}{" "}
                  {messages.fizruk.journal.shownOfWord} {totalCount}
                </p>
                <Button
                  variant="outline"
                  tone="neutral"
                  size="sm"
                  onClick={() =>
                    setVisibleCount((c) => Math.min(c + PAGE_SIZE, totalCount))
                  }
                >
                  {messages.fizruk.journal.showMore}
                </Button>
              </div>
            )}
          </>
        )}
      </DisclosureRow>
    </section>
  );
}
