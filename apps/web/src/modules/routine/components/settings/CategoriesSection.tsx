/**
 * Last validated: 2026-08-03
 * Status: Active
 */
import { useState, type Dispatch, type SetStateAction } from "react";
import { pluralUa } from "@sergeant/shared";
import { cn } from "@shared/lib/ui/cn";
import { CollectionManager } from "@shared/components/ui/CollectionManager";
import { Button } from "@shared/components/ui/Button";
import { IconButton } from "@shared/components/ui/IconButton";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  createCategory,
  updateCategory,
  deleteCategory,
  loadRoutineState,
  restoreCategory,
} from "../../lib/routineStorage";
import { HabitGlyphPicker } from "../HabitGlyphPicker";
import type { CategoryDraft, RoutineState } from "../../lib/types";

export interface CategoriesSectionProps {
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  catDraft: CategoryDraft;
  setCatDraft: Dispatch<SetStateAction<CategoryDraft>>;
}

/** Скільки звичок у категорії — з правильним UA-відмінком. */
const HABIT_FORMS = { one: "звичка", few: "звички", many: "звичок" };
function habitCountLabel(count: number): string {
  return pluralUa(count, HABIT_FORMS);
}

export function CategoriesSection({
  routine,
  setRoutine,
  catDraft,
  setCatDraft,
}: CategoriesSectionProps) {
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  /**
   * Помилка валідації назви живе ПІД полем, а не в тості.
   *
   * До 2026-08-05 «Введи назву» / «Така категорія вже є» летіли
   * `toast.warning` у протилежний кут екрана: користувач мусив
   * відірватись від поля, знайти повідомлення внизу і повернутись назад.
   * Це помилка конкретного поля — за галузевою практикою (і за
   * tone-таблицею toast-policy, де warning — це деградація сервісу, а не
   * валідація) вона належить полю. Toast лишається для наслідків дій.
   */
  const [nameError, setNameError] = useState<string | null>(null);
  const toast = useToast();

  const resetDraft = () => {
    setCatDraft({ name: "", emoji: "" });
    setNameError(null);
  };

  return (
    <CollectionManager
      title="Категорії"
      count={routine.categories.length}
      description={messages.collection.routineCategoriesDescription}
    >
      {(query) => {
        const visibleItems = routine.categories.filter((item) =>
          item.name.toLocaleLowerCase("uk-UA").includes(query),
        );
        return (
          <>
            <p className="text-style-caption text-muted" role="status">
              {messages.collection.foundLabel}: {visibleItems.length}
            </p>
            {editingCatId && (
              <h3 className="text-style-label font-semibold">
                {messages.collection.categoryEditTitle}
              </h3>
            )}
            <div className="flex flex-wrap items-stretch gap-2">
              {/*
          До 2026-08-03 тут стояв `<Input placeholder="🏠" className="w-16">`:
          вільне текстове поле, в яке лізло будь-що (включно з реченням, що
          ламало рядок), а результат залежав від системного emoji-шрифту.
          Тепер — закритий набір іконок дизайн-системи.
        */}
              <HabitGlyphPicker
                value={catDraft.emoji}
                onChange={(glyph) =>
                  setCatDraft((d) => ({ ...d, emoji: glyph }))
                }
                label="Обрати іконку категорії"
                optional
              />
              <Input
                className="routine-touch-field min-w-0 flex-1 basis-[min(100%,14rem)]"
                placeholder="Назва категорії"
                aria-label="Назва категорії"
                value={catDraft.name}
                error={!!nameError}
                helperText={nameError ?? undefined}
                onChange={(e) => {
                  setCatDraft((d) => ({ ...d, name: e.target.value }));
                  // Користувач уже виправляє — не тримай червоне до наступного
                  // натискання «Зберегти».
                  if (nameError) setNameError(null);
                }}
              />
              {editingCatId ? (
                <>
                  {/* «Зберегти» — головна дія форми, тож `solid`; пара
                      «Скасувати» лишається `outline` (04-components.md
                      § Button, контракт `Button.saveRole.test.ts`). */}
                  <Button
                    tone="neutral"
                    type="button"
                    variant="solid"
                    className="min-h-[44px] min-w-0 sm:min-w-28"
                    onClick={() => {
                      // PR-058 (web): пара до reducer-level dedupe в
                      // `applyUpdateCategory`. Перевіряємо conflict в UI
                      // (свіжий `routine`), тримаємо edit-mode активним
                      // і показуємо toast — без цього save був би silent
                      // no-op з побічним рефрешем входу.
                      const trimmed = catDraft.name.trim();
                      if (trimmed) {
                        const conflict = routine.categories.some(
                          (c) =>
                            c.id !== editingCatId &&
                            c.name.trim().toLocaleLowerCase() ===
                              trimmed.toLocaleLowerCase(),
                        );
                        if (conflict) {
                          setNameError(
                            messages.validation.categoryNameDuplicate,
                          );
                          return;
                        }
                      }
                      setRoutine(
                        updateCategory(loadRoutineState(), editingCatId, {
                          name: catDraft.name,
                          emoji: catDraft.emoji,
                        }),
                      );
                      setEditingCatId(null);
                      resetDraft();
                    }}
                  >
                    Зберегти
                  </Button>
                  <Button
                    tone="neutral"
                    type="button"
                    variant="outline"
                    className="min-h-[44px] min-w-0"
                    onClick={() => {
                      setEditingCatId(null);
                      resetDraft();
                    }}
                  >
                    Скасувати
                  </Button>
                </>
              ) : (
                <Button
                  tone="neutral"
                  type="button"
                  variant="outline"
                  className="min-h-[44px] w-full min-w-0 sm:w-auto sm:min-w-28"
                  onClick={() => {
                    // PR-058 (web): дзеркало TagsSection. Reducer-level dedupe
                    // у `applyCreateCategory` повертає same state при
                    // дублікаті — ловимо це в UI і показуємо toast,
                    // щоб користувач розумів, чому «Додати» не працює.
                    const trimmed = catDraft.name.trim();
                    if (!trimmed) {
                      setNameError(messages.validation.categoryNameRequired);
                      return;
                    }
                    const isDuplicate = routine.categories.some(
                      (c) =>
                        c.name.trim().toLocaleLowerCase() ===
                        trimmed.toLocaleLowerCase(),
                    );
                    if (isDuplicate) {
                      setNameError(messages.validation.categoryNameDuplicate);
                      return;
                    }
                    setRoutine(
                      createCategory(
                        loadRoutineState(),
                        trimmed,
                        catDraft.emoji,
                      ),
                    );
                    resetDraft();
                  }}
                >
                  Додати
                </Button>
              )}
            </div>
            {visibleItems.length === 0 ? (
              <p className="text-style-body text-subtle leading-snug">
                {query
                  ? messages.collection.categoryEmptySearch
                  : messages.routine.emptyCategories}
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {visibleItems.map((c) => {
                  const habitCount = routine.habits.filter(
                    (h) => h.categoryId === c.id,
                  ).length;
                  return (
                    <li
                      key={c.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 border-b border-line py-2",
                        editingCatId === c.id &&
                          "outline outline-1 outline-line",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="text-style-label-lg font-semibold break-words">
                          {c.name}
                        </span>
                        <span className="shrink-0 text-style-label text-muted tabular-nums">
                          {habitCount} {habitCountLabel(habitCount)}
                        </span>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <IconButton
                          size="xs"
                          variant="ghost"
                          className="rounded-lg text-subtle hover:text-text"
                          onClick={() => {
                            setEditingCatId(c.id);
                            setCatDraft({ name: c.name, emoji: c.emoji || "" });
                          }}
                          aria-label={`Змінити ${c.name}`}
                        >
                          <Icon name="edit" size="sm" aria-hidden />
                        </IconButton>
                        <IconButton
                          size="xs"
                          variant="ghost"
                          className="rounded-lg text-subtle hover:text-danger"
                          onClick={() => {
                            // Знімок для undo і сама зміна беруться з ОДНОГО base;
                            // рахуємо поза updater-ом (`deleteCategory` пише у сховище).
                            const base = loadRoutineState();
                            const habitIds = base.habits
                              .filter((habit) => habit.categoryId === c.id)
                              .map((habit) => habit.id);
                            const index = base.categories.findIndex(
                              (category) => category.id === c.id,
                            );
                            const wasEditing = editingCatId === c.id;
                            setRoutine(deleteCategory(base, c.id));
                            if (wasEditing) {
                              setEditingCatId(null);
                              resetDraft();
                            }
                            const detail =
                              habitCount > 0
                                ? ` (${habitCount} ${habitCountLabel(habitCount)} без категорії)`
                                : "";
                            showUndoToast(toast, {
                              msg: `Видалено категорію «${c.name}»${detail}`,
                              onUndo: () =>
                                setRoutine(
                                  restoreCategory(
                                    loadRoutineState(),
                                    c,
                                    habitIds,
                                    index,
                                  ),
                                ),
                            });
                          }}
                          aria-label={`Видалити ${c.name}`}
                        >
                          <Icon name="close" size="sm" aria-hidden />
                        </IconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        );
      }}
    </CollectionManager>
  );
}
