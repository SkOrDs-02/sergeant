import { useState, type ReactNode } from "react";
import { Input } from "@shared/components/ui/Input";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n/uk";
import { NavRow } from "./NavRow";

interface CollectionManagerProps {
  title: string;
  count: number;
  /** Стеля записів: видно у шторці, поруч з описом. */
  limit?: number;
  description: ReactNode;
  children: (query: string) => ReactNode;
}

/** Рядок у налаштуваннях з кількістю; опис, пошук і список у шторці. */
export function CollectionManager({
  title,
  count,
  limit,
  description,
  children,
}: CollectionManagerProps) {
  const copy = messages.collection;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  return (
    <>
      <NavRow
        title={title}
        value={count}
        className="border-b border-line"
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        zIndex={120}
      >
        <div className="space-y-4">
          <p className="text-style-body text-muted leading-snug">
            {description}
            {limit !== undefined &&
              ` ${copy.limitHint.replace("{limit}", String(limit))}`}
          </p>
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={`${copy.search}: ${title}`}
            placeholder={copy.searchPlaceholder}
          />
          {children(query.trim().toLocaleLowerCase("uk-UA"))}
        </div>
      </Sheet>
    </>
  );
}
