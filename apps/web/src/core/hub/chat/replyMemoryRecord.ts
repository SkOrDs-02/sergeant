/** Status: Active */
import { MODULE_LABELS } from "@shared/lib/modules/moduleLabels";
import { messages } from "@shared/i18n/uk";

const copy = messages.sergeant.replyMemory;

/** Запис до цієї довжини видно одразу, довший відкривається тапом. */
const SHORT_RECORD_CHARS = 80;

interface MemorySection {
  label: string | null;
  text: string;
}

type MemoryRecordView =
  | { kind: "short"; text: string }
  | { kind: "long"; title: string; sections: MemorySection[] };

const SECTION_LABELS: Record<string, string> = {
  ...MODULE_LABELS,
  overall: copy.overall,
};

// Формат пише `buildDigestMemoryContent` на сервері:
// «Тижневий звіт <період>. finyk: … | routine: … | overall: …». Період сам
// може містити крапки («3 серп. — 9 серп.»), тому межа шапки: перша секція.
const SECTION_KEY = "(?:finyk|fizruk|nutrition|routine|overall): ";
const DIGEST_HEAD_RE = new RegExp(
  `^Тижневий звіт ?(.*?)\\. (?=${SECTION_KEY})`,
  "s",
);
const SECTION_SPLIT_RE = new RegExp(` \\| (?=${SECTION_KEY})`);

export function viewMemoryRecord(content: string): MemoryRecordView {
  const text = content.trim();
  const head = DIGEST_HEAD_RE.exec(text);
  if (head) {
    const period = head[1];
    return {
      kind: "long",
      title: period ? `${copy.digest}, ${period}` : copy.digest,
      sections: text
        .slice(head[0].length)
        .split(SECTION_SPLIT_RE)
        .map((part) => {
          const at = part.indexOf(": ");
          return {
            label: SECTION_LABELS[part.slice(0, at)] ?? null,
            text: part.slice(at + 2),
          };
        }),
    };
  }
  if (text.length <= SHORT_RECORD_CHARS) return { kind: "short", text };
  // Рядок обрізаний, поки закритий; відкритий показує той самий текст цілим.
  return { kind: "long", title: text, sections: [] };
}
