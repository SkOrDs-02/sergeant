/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import {
  render as renderBase,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import { ToastProvider } from "@shared/hooks/useToast";
import type { RoutineState, Tag } from "../../lib/types";
import { ToastContainer } from "@shared/components/ui/Toast";
import { TagsSection } from "./TagsSection";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
} from "../../lib/sqliteReader";

// `routineStorage` writes to localStorage on every mutation; the test
// harness here cares only about the post-update `RoutineState` shape, so
// we silence persistence to keep tests deterministic across runs.
vi.mock("@shared/lib/storage/storage", async () => {
  const actual = await vi.importActual<
    typeof import("@shared/lib/storage/storage")
  >("@shared/lib/storage/storage");
  return {
    ...actual,
    safeWriteLS: () => true,
    safeReadLS: () => null,
    safeReadStringLS: () => null,
  };
});

function render(...args: Parameters<typeof renderBase>) {
  const result = renderBase(...args);
  fireEvent.click(screen.getByRole("button", { name: "Керувати: Теги" }));
  return result;
}

function makeRoutineWithTags(tags: Tag[]): RoutineState {
  return { ...defaultRoutineState(), tags };
}

function Harness({ initial }: { initial: RoutineState }) {
  // Обробники читають живе сховище (кеш), а не пропс: засіваємо його.
  const [routine, setRoutine] = useState(() => {
    __setRoutineSqliteStateCacheForTests(
      initial as Parameters<typeof __setRoutineSqliteStateCacheForTests>[0],
    );
    return initial;
  });
  const [tagDraft, setTagDraft] = useState("");
  return (
    <ToastProvider>
      <TagsSection
        routine={routine}
        setRoutine={setRoutine}
        tagDraft={tagDraft}
        setTagDraft={setTagDraft}
      />
      <ToastContainer />
    </ToastProvider>
  );
}

describe("TagsSection — useApiForm inline rename (Item #8 round-12)", () => {
  beforeEach(() => {
    // Reset localStorage between tests so persisted routine fragments
    // from one case don't bleed into the next.
    window.localStorage.clear();
  });

  afterEach(() => {
    // RTL автоматично НЕ викликає cleanup для vitest без `globals: true`
    // в config-і — без цього кілька рендерів накопичуються у спільному
    // DOM-tree і `findByLabelText` бачить дублікати з попередніх кейсів.
    cleanup();
    clearSqliteRoutineStateCache();
  });

  it("commits rename on Enter (form submit) and closes the inline edit", async () => {
    const initial = makeRoutineWithTags([
      { id: "tag-1", name: "морк" },
      { id: "tag-2", name: "хобі" },
    ]);
    render(<Harness initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: "Змінити морк" }));

    const input = await screen.findByLabelText("Назва тега морк");
    fireEvent.change(input, { target: { value: "ранок" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      expect(screen.getByText("ранок")).toBeInTheDocument();
    });
    expect(screen.queryByLabelText("Назва тега морк")).not.toBeInTheDocument();
  });

  it("commits rename on blur and closes the inline edit", async () => {
    const initial = makeRoutineWithTags([{ id: "tag-1", name: "морк" }]);
    render(<Harness initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: "Змінити морк" }));
    const input = await screen.findByLabelText("Назва тега морк");

    fireEvent.change(input, { target: { value: "обід" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(screen.getByText("обід")).toBeInTheDocument();
    });
  });

  it("zod schema rejects empty name → edit stays open with aria-invalid", async () => {
    const initial = makeRoutineWithTags([{ id: "tag-1", name: "морк" }]);
    render(<Harness initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: "Змінити морк" }));
    const input = await screen.findByLabelText("Назва тега морк");

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);

    // Edit-mode залишається відкритим, бо `.trim().min(1)` валить submit
    // (input усе ще in-DOM з поточним value), а тег не перейменовано —
    // `Змінити морк` button не зʼявляється, бо ми ще в edit-mode для нього.
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
    });
    expect(input).toBeInTheDocument();
    // Aria-label усе ще використовує оригінальну назву "морк"; тобто routine
    // state не отримав updateTag-виклик з порожнім імʼям.
    expect(screen.getByLabelText("Назва тега морк")).toBe(input);
  });

  it("Escape cancels inline edit without persisting changes", async () => {
    const initial = makeRoutineWithTags([{ id: "tag-1", name: "морк" }]);
    render(<Harness initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: "Змінити морк" }));
    const input = await screen.findByLabelText("Назва тега морк");

    fireEvent.change(input, { target: { value: "ВЕЧЕРЯ" } });
    fireEvent.keyDown(input, { key: "Escape" });

    // Cancel закриває редагування — оригінальна назва зберігається.
    await waitFor(() => {
      expect(
        screen.queryByLabelText("Назва тега морк"),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("морк")).toBeInTheDocument();
    expect(screen.queryByText("ВЕЧЕРЯ")).not.toBeInTheDocument();
  });

  it("trims surrounding whitespace before persisting", async () => {
    const initial = makeRoutineWithTags([{ id: "tag-1", name: "морк" }]);
    render(<Harness initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: "Змінити морк" }));
    const input = await screen.findByLabelText("Назва тега морк");

    fireEvent.change(input, { target: { value: " обід " } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      // Тег рендериться з обрізаним імʼям — не " обід ", а саме "обід";
      // `getByText` за замовчуванням нормалізує whitespace, тому
      // exact-match через `{ exact: true, normalizer }` не застосовуємо —
      // достатньо, що button-aria-label не містить навколишніх пробілів.
      expect(screen.getByText("обід")).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: "Змінити обід" }),
    ).toBeInTheDocument();
  });

  it("updates the draft input and creates a new tag", async () => {
    render(<Harness initial={makeRoutineWithTags([])} />);

    fireEvent.change(screen.getByPlaceholderText("Новий тег"), {
      target: { value: " вечір " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Додати тег" }));

    await waitFor(() => {
      expect(screen.getByText("вечір")).toBeInTheDocument();
    });
    expect(screen.getByPlaceholderText("Новий тег")).toHaveValue("");
  });

  it("ignores empty add attempts without creating a tag", () => {
    render(<Harness initial={makeRoutineWithTags([])} />);

    fireEvent.change(screen.getByPlaceholderText("Новий тег"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Додати тег" }));

    expect(screen.queryByRole("button", { name: /Змінити/ })).toBeNull();
  });

  it("shows duplicate feedback when adding an existing tag", async () => {
    const initial = makeRoutineWithTags([{ id: "tag-1", name: "Ранок" }]);
    render(<Harness initial={initial} />);

    fireEvent.change(screen.getByPlaceholderText("Новий тег"), {
      target: { value: " ранок " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Додати тег" }));

    expect(
      await screen.findByText("Тег з такою назвою вже існує"),
    ).toBeInTheDocument();
  });

  it("soft-deletes a tag with usage count and restores it via undo", async () => {
    const initial: RoutineState = {
      ...makeRoutineWithTags([{ id: "tag-1", name: "ранок" }]),
      habits: [
        {
          id: "habit-1",
          name: "Вода",
          emoji: "💧",
          tagIds: ["tag-1"],
          archived: false,
          recurrence: "daily",
          timeOfDay: "morning",
          reminderTimes: [],
        },
      ],
    };
    render(<Harness initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: "Видалити ранок" }));

    await waitFor(() => {
      expect(screen.queryByText("ранок")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByText("Видалено тег «ранок» (відʼєднано від 1)"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Повернути" }));
    expect(await screen.findByText("ранок")).toBeInTheDocument();
  });
});
