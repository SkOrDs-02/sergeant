import { ls, lsSet } from "../../hubChatUtils";
import { formatDateNumeric } from "@shared/lib/time/formatDate";
import type {
  ChatActionResult,
  DeleteNoteAction,
  ListNotesAction,
  SaveNoteAction,
} from "../types";

export function saveNote(action: SaveNoteAction): ChatActionResult {
  const { text, tag } = (action as SaveNoteAction).input;
  const trimmed = (text || "").trim();
  if (!trimmed) return "Потрібен текст нотатки.";
  const notes = ls<
    Array<{ id: string; text: string; tag: string; createdAt: string }>
  >("hub_notes_v1", []);
  const note = {
    id: `note_${Date.now().toString(36)}_${crypto.randomUUID()}`,
    text: trimmed.slice(0, 1000),
    tag: (tag || "other").trim().toLowerCase(),
    createdAt: new Date().toISOString(),
  };
  notes.unshift(note);
  lsSet("hub_notes_v1", notes);
  const noteId = note.id;
  return {
    result: `Нотатку збережено: "${trimmed.slice(0, 50)}${trimmed.length > 50 ? "\u2026" : ""}" [${note.tag}] (id:${noteId})`,
    undo: () => {
      const cur = ls<
        Array<{
          id: string;
          text: string;
          tag: string;
          createdAt: string;
        }>
      >("hub_notes_v1", []);
      const next = cur.filter((n) => n.id !== noteId);
      if (next.length !== cur.length) lsSet("hub_notes_v1", next);
    },
  };
}

export function listNotes(action: ListNotesAction): string {
  const { tag, limit } = (action as ListNotesAction).input || {};
  // Стеля 50: без неї `limit: 9999` виливав би весь список у контекст.
  const max = Math.min(Math.max(Math.floor(Number(limit)) || 10, 1), 50);
  const notes = ls<
    Array<{ id: string; text: string; tag: string; createdAt: string }>
  >("hub_notes_v1", []);
  if (notes.length === 0) return "Нотаток немає.";
  const filtered = tag
    ? notes.filter((n) => n.tag === tag.toLowerCase().trim())
    : notes;
  if (filtered.length === 0) return `Нотаток з тегом "${tag}" немає.`;
  const shown = filtered.slice(0, max);
  const parts: string[] = [`Нотатки (${filtered.length} всього):`];
  for (const n of shown) {
    const d = formatDateNumeric(new Date(n.createdAt));
    parts.push(
      `  [${n.tag}] ${n.text.slice(0, 80)}${n.text.length > 80 ? "\u2026" : ""} (${d}, id:${n.id})`,
    );
  }
  if (filtered.length > max) {
    parts.push(`  \u2026і ще ${filtered.length - max}`);
  }
  return parts.join("\n");
}

export function deleteNote(action: DeleteNoteAction): ChatActionResult {
  const raw = String(action.input?.note_id ?? "").trim();
  const noteId = raw.replace(/^id:\s*/i, "").trim();
  if (!noteId) return "Потрібен note_id (id з list_notes).";
  const notes = ls<
    Array<{ id: string; text: string; tag: string; createdAt: string }>
  >("hub_notes_v1", []);
  const idx = notes.findIndex((n) => n.id === noteId);
  const removed = notes[idx];
  if (idx < 0 || !removed) return `Нотатку не знайдено (id:${noteId}).`;
  lsSet(
    "hub_notes_v1",
    notes.filter((n) => n.id !== noteId),
  );
  return {
    result: `Нотатку видалено: "${removed.text.slice(0, 50)}${removed.text.length > 50 ? "\u2026" : ""}" (id:${noteId})`,
    undo: () => {
      const cur = ls<
        Array<{ id: string; text: string; tag: string; createdAt: string }>
      >("hub_notes_v1", []);
      if (cur.some((n) => n.id === noteId)) return;
      // Повертаємо на колишню позицію (нотатки йдуть від нових до старих).
      const next = cur.slice();
      next.splice(Math.min(idx, next.length), 0, removed);
      lsSet("hub_notes_v1", next);
    },
  };
}
