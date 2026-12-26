/** Status: Active */
import {
  safeReadLSDurable,
  safeWriteLSDurable,
} from "@shared/lib/storage/storage";

type Selection = Record<number, boolean>;
export type Draft = {
  checked: Selection;
  full: Selection;
  /** Id пунктів списку покупок, які людина лишила відкритими. */
  keepOpen: string[];
};
export type Result = {
  added: string[];
  crossedOut: string[];
  shoppingFailed: boolean;
};
type Entry = { purchasedAt: string; draft?: Draft; result?: Result };
const KEY = "nutrition_receipt_review_v1";

function history(): Record<string, Entry> {
  const data = safeReadLSDurable<Record<string, Entry>>(KEY);
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}
function read(id: number, at: string) {
  const entry = history()[id];
  return entry?.purchasedAt === at ? entry : null;
}
function write(id: number, entry: Entry) {
  const next: Record<string, Entry> = { ...history(), [id]: entry };
  const ids = Object.keys(next).sort((a, b) =>
    String(next[b]?.purchasedAt).localeCompare(String(next[a]?.purchasedAt)),
  );
  for (const k of ids.slice(200)) delete next[k];
  safeWriteLSDurable(KEY, next);
}
function selection(data: unknown): Selection {
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  return Object.fromEntries(
    Object.entries(data).filter(
      ([id, v]) => /^\d+$/.test(id) && typeof v === "boolean",
    ),
  );
}
export function getReceiptDraft(id: number, at: string): Draft {
  const saved = read(id, at)?.draft;
  return {
    checked: selection(saved?.checked),
    full: selection(saved?.full),
    keepOpen: Array.isArray(saved?.keepOpen)
      ? saved.keepOpen.filter((x) => typeof x === "string")
      : [],
  };
}
export function saveReceiptDraft(
  id: number,
  purchasedAt: string,
  draft: Draft,
) {
  if (!read(id, purchasedAt)?.result) write(id, { purchasedAt, draft });
}
export function getReceiptResult(id: number, at: string) {
  const saved = read(id, at)?.result;
  return saved &&
    [saved.added, saved.crossedOut].every(
      (xs) => Array.isArray(xs) && xs.every((x) => typeof x === "string"),
    )
    ? saved
    : null;
}
export function saveReceiptResult(
  id: number,
  purchasedAt: string,
  result: Result,
) {
  write(id, { purchasedAt, result });
}
