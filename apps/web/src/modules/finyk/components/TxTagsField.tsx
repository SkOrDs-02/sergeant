import { useEffect, useId, useState } from "react";
import {
  addTxTag,
  MAX_TAGS_PER_TX,
  TAG_MAX_LEN,
  type TagSummary,
} from "@sergeant/finyk-domain/domain/tags";
import { Button } from "@shared/components/ui/Button";
import { FIELD_LABEL, Input } from "@shared/components/ui/Input";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";

const t = messages.finyk.tags;

/**
 * Поле тегів операції (Р6.1/Р6.2): чипи з кнопкою «прибрати» і рядок
 * вводу. Автодоповнення дає нативний `<datalist>` з уже вжитих тегів;
 * написання першого вжитку підставляє `addTxTag` (Р6.5).
 */
export function TxTagsField({
  tags,
  known,
  onChange,
  flush = false,
  onPendingTextChange,
}: {
  tags: readonly string[];
  known: readonly TagSummary[];
  onChange: (tags: readonly string[]) => void;
  /**
   * Підпис як у звичайного поля форми (`FIELD_LABEL`, без бічного відступу):
   * у формі ручного запису «Теги» стоять над «Рахунок» і мусять з ним
   * збігатися. Без прапорця — картковий вигляд аркуша деталей.
   */
  flush?: boolean;
  /**
   * Повідомляє батька про набраний, але не доданий текст тегу: форма при
   * збереженні додає його як тег, а не губить.
   */
  onPendingTextChange?: (text: string) => void;
}) {
  const listId = useId();
  const labelId = useId();
  const [draft, setDraft] = useState("");
  const full = tags.length >= MAX_TAGS_PER_TX;

  useEffect(() => {
    onPendingTextChange?.(draft);
  }, [draft, onPendingTextChange]);
  // Розмонтування (закрили аркуш, змінили ключ) не лишає в батька привидного тексту.
  useEffect(
    () => () => {
      onPendingTextChange?.("");
    },
    [onPendingTextChange],
  );

  const submit = () => {
    const next = addTxTag(tags, draft, known);
    if (next !== tags) onChange(next);
    setDraft("");
  };

  return (
    <section aria-labelledby={labelId} className="space-y-2">
      <h3
        id={labelId}
        className={
          flush ? cn(FIELD_LABEL, "mb-1") : "px-2 text-style-label text-text"
        }
      >
        {t.fieldLabel}
      </h3>
      {tags.length > 0 && (
        <ul className="flex flex-wrap gap-2" data-testid="tx-tags-chips">
          {tags.map((tag) => (
            <li key={tag}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t.removeAria.replace("{tag}", tag)}
                onClick={() => onChange(tags.filter((x) => x !== tag))}
              >
                {tag} ×
              </Button>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="px-2 text-style-caption text-muted" role="status">
          {t.limitReached.replace("{max}", String(MAX_TAGS_PER_TX))}
        </p>
      ) : (
        <div className="flex gap-2">
          <Input
            type="text"
            value={draft}
            list={listId}
            maxLength={TAG_MAX_LEN}
            aria-label={t.inputLabel}
            placeholder={t.inputPlaceholder}
            className="flex-1 min-w-0"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
          />
          <datalist id={listId}>
            {known.map((tag) => (
              <option key={tag.key} value={tag.label} />
            ))}
          </datalist>
          {/* Лише коли є що додати: вимкнена «Додати» на порожній формі
              була другою кнопкою «Додати» поруч із головною дією аркуша
              (redesign v3.2, PR2). */}
          {draft.trim() !== "" && (
            <Button
              type="button"
              variant="outline"
              className="shrink-0 h-11"
              onClick={submit}
            >
              {t.add}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
