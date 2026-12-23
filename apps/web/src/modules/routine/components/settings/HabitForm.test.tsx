/** @vitest-environment jsdom */
/**
 * Coverage-oriented tests for HabitForm.
 *
 * HabitForm.focus.test.tsx already covers the input-focus stability
 * and emoji-picker-Escape path. This file adds the remaining uncovered
 * branches: editing mode, advanced-options disclosure, field errors,
 * recurrence variants, tags/categories select, and action-button
 * visibility guards.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { emptyHabitDraft } from "../../lib/routineDraftUtils";
import type { HabitDraft, RoutineState } from "../../lib/types";
import { HabitForm } from "./HabitForm";

vi.mock("@shared/components/ui/VoiceMicButton", () => ({
  VoiceMicButton: () => null,
}));
vi.mock("./ReminderPresets", () => ({
  ReminderPresets: () => null,
}));
vi.mock("./WeekdayPicker", () => ({
  WeekdayPicker: ({ onChange }: { onChange: (days: number[]) => void }) => (
    <button type="button" onClick={() => onChange([1, 2, 3])}>
      WeekdayPicker
    </button>
  ),
}));

afterEach(cleanup);

const emptyRoutine = {
  habits: [],
  tags: [],
  categories: [],
  completions: {},
  completionNotes: {},
  prefs: {},
} as unknown as RoutineState;

function routineWithTagsAndCategories(): RoutineState {
  return {
    ...emptyRoutine,
    tags: [{ id: "t1", name: "Ранок" }],
    categories: [{ id: "c1", name: "Здоровʼя", emoji: "💚" }],
  } as unknown as RoutineState;
}

function Harness({
  editingId = null,
  errors,
  initialDraft,
  routine = emptyRoutine,
  onMonthDayInvalidChange,
}: {
  onMonthDayInvalidChange?: (invalid: boolean) => void;
  editingId?: string | null;
  errors?: { name?: string; weekdays?: string };
  initialDraft?: Partial<HabitDraft>;
  routine?: RoutineState;
}) {
  const [draft, setDraft] = useState<HabitDraft>(() => ({
    ...emptyHabitDraft(),
    ...initialDraft,
  }));
  // exactOptionalPropertyTypes: only spread errors into props when defined.
  const errorsProps = errors !== undefined ? { errors } : {};
  return (
    <HabitForm
      routine={routine}
      habitDraft={draft}
      setHabitDraft={setDraft}
      editingId={editingId}
      {...errorsProps}
      {...(onMonthDayInvalidChange ? { onMonthDayInvalidChange } : {})}
    />
  );
}

// Заголовок, кнопки дії та Card-обгортка тут БІЛЬШЕ НЕ ПЕРЕВІРЯЮТЬСЯ, і це
// не прогалина: форма їх не рендерить узагалі. Їх дає єдиний хост,
// `HabitQuickCreateDialog` (`title` аркуша + sticky-футер), і перевіряє
// `HabitQuickCreateDialog.test.tsx`. Доти сім тестів тут пінили гілки під
// `hideHeading`/`hideActions`, які хост завжди вмикав — тобто зелень
// описувала UI, недосяжний жодному користувачеві (знахідка PR-R12).
describe("HabitForm – editing mode", () => {
  it("opens the advanced section automatically in editing mode", () => {
    render(<Harness editingId="h1" />);
    // Advanced section is open → date inputs are visible
    expect(screen.getByLabelText(/Початок/)).toBeInTheDocument();
  });
});

describe("HabitForm – зміна тижневої цілі діє з наступного понеділка", () => {
  afterEach(() => vi.useRealTimers());
  const flexDraft = (target: number): Partial<HabitDraft> => ({
    recurrence: "flexible",
    startDate: "2026-01-05",
    weeklyTarget: target,
    weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
  });

  it("при редагуванні зі зміною цілі показує підпис з датою понеділка", () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-11-25T12:00:00Z"),
    });
    render(<Harness editingId="h1" initialDraft={flexDraft(5)} />);
    expect(
      screen.getByText(
        "Нова ціль діятиме з понеділка, 30 лис. Цей тиждень дораховую за старою.",
      ),
    ).toBeInTheDocument();
  });

  it("без зміни цілі підпису немає", () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-11-25T12:00:00Z"),
    });
    render(<Harness editingId="h1" initialDraft={flexDraft(3)} />);
    expect(screen.queryByText(/Нова ціль діятиме/)).toBeNull();
  });

  it("щойно створена звичка (старт цього тижня): підпису немає, це виправлення", () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-11-25T12:00:00Z"),
    });
    render(
      <Harness
        editingId="h1"
        initialDraft={{
          ...flexDraft(2),
          startDate: "2026-11-24",
          weeklyTargetHistory: [{ from: "2026-11-24", target: 3 }],
        }}
      />,
    );
    expect(screen.queryByText(/Нова ціль діятиме/)).toBeNull();
  });

  it("при створенні звички підпису немає", () => {
    render(
      <Harness initialDraft={{ recurrence: "flexible", weeklyTarget: 5 }} />,
    );
    expect(screen.queryByText(/Нова ціль діятиме/)).toBeNull();
  });
});

describe("HabitForm – advanced options disclosure", () => {
  it("shows 'Більше опцій' toggle and expands the advanced section on click", () => {
    render(<Harness />);
    const toggle = screen.getByRole("button", { name: /Більше опцій/ });
    expect(toggle).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByLabelText(/Початок/)).toBeInTheDocument();
  });

  it("opens advanced section while editing and lets the user collapse it", () => {
    render(<Harness editingId="h1" />);
    const toggle = screen.getByRole("button", { name: /Більше опцій/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    // Collapsing is allowed; user can re-expand without losing the draft.
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText(/Початок/)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByLabelText(/Початок/)).toBeInTheDocument();
  });

  it("shows explanatory text for 'once' recurrence in advanced section", () => {
    render(<Harness editingId="h1" initialDraft={{ recurrence: "once" }} />);
    expect(screen.getByText(/Подія лише в день/)).toBeInTheDocument();
  });

  it("рідкісні розклади за «Інший розклад», обраний лишається видимим", () => {
    render(<Harness />);
    expect(screen.queryByRole("radio", { name: "Щомісяця" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Інший розклад" }));
    fireEvent.click(screen.getByRole("radio", { name: "Щомісяця" }));
    expect(screen.getByRole("radio", { name: "Щодня" })).not.toBeChecked();
    // Згорнути не можна, поки цей розклад діє: інакше не видно, що обрано.
    fireEvent.click(screen.getByRole("button", { name: "Інший розклад" }));
    expect(screen.getByRole("radio", { name: "Щомісяця" })).toBeChecked();
  });

  it("підказка «Коли це зручно» живе в «Більше опцій»", () => {
    render(<Harness />);
    expect(screen.queryByLabelText(/Коли це зручно/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Більше опцій/ }));
    expect(screen.getByLabelText(/Коли це зручно/)).toBeInTheDocument();
  });

  it("shows explanatory text for 'monthly' recurrence in advanced section", () => {
    render(<Harness editingId="h1" initialDraft={{ recurrence: "monthly" }} />);
    expect(screen.getByText(/День місяця з «Початок»/)).toBeInTheDocument();
  });

  it("«Щомісяця» показує поле «Число місяця» і підказку з числом", () => {
    render(
      <Harness
        initialDraft={{ recurrence: "monthly", startDate: "2026-03-17" }}
      />,
    );
    expect(screen.getByLabelText("Число місяця")).toHaveValue(17);
    expect(
      screen.getByText("Щомісяця 17 числа (у коротші місяці в останній день)"),
    ).toBeInTheDocument();
  });

  it("зміна числа в наявній звичці не зсуває дату початку назад і чесно попереджає", () => {
    render(
      <Harness
        editingId="h1"
        routine={
          {
            ...emptyRoutine,
            habits: [
              {
                id: "h1",
                name: "x",
                recurrence: "monthly",
                startDate: "2026-03-17",
              },
            ],
          } as unknown as RoutineState
        }
        initialDraft={{ recurrence: "monthly", startDate: "2026-03-17" }}
      />,
    );
    const field = screen.getByLabelText("Число місяця");
    fireEvent.change(field, { target: { value: "5" } });
    expect(
      screen.getByText(/Зміна числа діє від нової дати: попередні відмітки/),
    ).toBeInTheDocument();
    // Дата початку не раніше за 2026-03-17: найближче 5 число це 2026-04-05.
    expect(screen.getByText(/Щомісяця 5 числа/)).toBeInTheDocument();
  });

  it("невалідне число: помилка, закрита дією, і введене не скидається на blur", () => {
    const onInvalid = vi.fn();
    render(
      <Harness
        initialDraft={{ recurrence: "monthly", startDate: "2026-03-17" }}
        onMonthDayInvalidChange={onInvalid}
      />,
    );
    const field = screen.getByLabelText("Число місяця");
    fireEvent.change(field, { target: { value: "32" } });
    expect(screen.getByText("Вкажи число від 1 до 31.")).toBeInTheDocument();
    expect(onInvalid).toHaveBeenLastCalledWith(true);
    fireEvent.blur(field);
    expect(field).toHaveValue(32);
  });

  it("поле назви: maxLength 80 без лічильника; наявна довша назва не блокує набір", () => {
    render(<Harness />);
    const input = screen.getByPlaceholderText("Назва звички");
    expect(input).toHaveAttribute("maxlength", "80");
    expect(screen.queryByText(/\/\s*80/)).toBeNull();
  });

  it("наявна назва 120 символів: maxLength не менший за її довжину", () => {
    render(
      <Harness
        editingId="h1"
        routine={
          {
            ...emptyRoutine,
            habits: [{ id: "h1", name: "я".repeat(120) }],
          } as unknown as RoutineState
        }
        initialDraft={{ name: "я".repeat(120) }}
      />,
    );
    expect(screen.getByPlaceholderText("Назва звички")).toHaveAttribute(
      "maxlength",
      "120",
    );
  });

  it("renders multi-select tag chips when routine has tags (in advanced section)", () => {
    render(<Harness editingId="h1" routine={routineWithTagsAndCategories()} />);
    const group = screen.getByRole("group", { name: "Теги" });
    expect(group).toBeInTheDocument();
    expect(
      within(group).getByRole("checkbox", { name: "Ранок" }),
    ).toBeInTheDocument();
  });

  it("toggles several tags on at once (tagIds is a real array)", () => {
    render(<Harness editingId="h1" routine={routineWithTagsAndCategories()} />);
    const group = screen.getByRole("group", { name: "Теги" });
    const chips = within(group).getAllByRole("checkbox");

    fireEvent.click(chips[0]!);
    expect(chips[0]).toHaveAttribute("aria-checked", "true");

    if (chips[1]) {
      fireEvent.click(chips[1]);
      expect(chips[0]).toHaveAttribute("aria-checked", "true");
      expect(chips[1]).toHaveAttribute("aria-checked", "true");
    }

    // Second tap on the same chip clears it again.
    fireEvent.click(chips[0]!);
    expect(chips[0]).toHaveAttribute("aria-checked", "false");
  });

  it("renders the category select when routine has categories (in advanced section)", () => {
    render(<Harness editingId="h1" routine={routineWithTagsAndCategories()} />);
    const catSelect = screen.getByRole("combobox", { name: /Категорія/ });
    expect(catSelect).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /Здоровʼя/ }),
    ).toBeInTheDocument();
  });

  it("updates dates, tag, and category from advanced controls", () => {
    render(<Harness editingId="h1" routine={routineWithTagsAndCategories()} />);

    const start = screen.getByLabelText(/Початок/) as HTMLInputElement;
    const end = screen.getByLabelText(/Кінець/) as HTMLInputElement;
    const tagGroup = screen.getByRole("group", { name: "Теги" });
    const tagChip = within(tagGroup).getByRole("checkbox", { name: "Ранок" });
    const category = screen.getByRole("combobox", { name: /Категорія/ });

    fireEvent.change(start, { target: { value: "2026-06-01" } });
    fireEvent.change(end, { target: { value: "2026-06-30" } });
    fireEvent.click(tagChip);
    fireEvent.change(category, { target: { value: "c1" } });

    expect(start).toHaveValue("2026-06-01");
    expect(end).toHaveValue("2026-06-30");
    expect(tagChip).toHaveAttribute("aria-checked", "true");
    expect(category).toHaveValue("c1");
  });

  it("contains native date controls to the same inline width as other fields", () => {
    render(<Harness editingId="h1" />);

    for (const input of [
      screen.getByLabelText(/Початок/),
      screen.getByLabelText(/Кінець/),
    ]) {
      expect(input).toHaveClass("min-w-0", "max-w-full");
      expect(input).toHaveClass("[min-inline-size:0]", "[inline-size:100%]");
    }
  });
});

describe("HabitForm – recurrence", () => {
  it("shows the weekday picker when «Дні тижня» is selected", () => {
    render(<Harness />);
    // Click the «Дні тижня» chip
    fireEvent.click(screen.getByRole("radio", { name: "Дні тижня" }));
    expect(screen.getByText("WeekdayPicker")).toBeInTheDocument();
  });

  it("does NOT show the weekday picker for 'daily' recurrence", () => {
    render(<Harness />);
    expect(screen.queryByText("WeekdayPicker")).not.toBeInTheDocument();
  });

  it("selecting each recurrence chip marks only that one as checked", () => {
    render(<Harness />);
    const dailyChip = screen.getByRole("radio", { name: "Щодня" });
    const weekdaysChip = screen.getByRole("radio", { name: "Будні" });
    expect(dailyChip).toBeChecked();
    fireEvent.click(weekdaysChip);
    expect(weekdaysChip).toBeChecked();
    expect(dailyChip).not.toBeChecked();
  });
});

describe("HabitForm – field errors", () => {
  it("shows the name error message and applies aria-invalid on the input", () => {
    render(<Harness errors={{ name: "Назва обовʼязкова" }} />);
    expect(screen.getByText("Назва обовʼязкова")).toBeInTheDocument();
    const input = screen.getByLabelText("Назва звички");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("shows the weekdays error when «Дні тижня» is active and weekdays error is set", () => {
    render(
      <Harness
        initialDraft={{ recurrence: "weekly" }}
        errors={{ weekdays: "Обери хоч один день" }}
      />,
    );
    expect(screen.getByText("Обери хоч один день")).toBeInTheDocument();
  });
});

describe("HabitForm – name input interaction", () => {
  it("updates the draft name when the user types in the input", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Назва звички");
    fireEvent.change(input, { target: { value: "Бігати вранці" } });
    expect(input).toHaveValue("Бігати вранці");
  });
});

describe("HabitForm – emoji picker interaction", () => {
  it("keeps the icon picker behind «Більше опцій», not next to the name", () => {
    render(<Harness />);
    expect(
      screen.queryByRole("button", { name: "Обрати іконку звички" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Більше опцій/ }));
    expect(
      screen.getByRole("button", { name: "Обрати іконку звички" }),
    ).toBeInTheDocument();
  });

  it("opens the icon picker when the toggle button is clicked", () => {
    render(<Harness editingId="h1" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Обрати іконку звички" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Обрати іконку звички" }),
    ).toBeInTheDocument();
  });

  it("selects an icon and closes the picker", () => {
    render(<Harness editingId="h1" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Обрати іконку звички" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Вода" }));
    expect(
      screen.queryByRole("dialog", { name: "Обрати іконку звички" }),
    ).not.toBeInTheDocument();
  });
});
