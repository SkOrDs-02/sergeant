import { useEffect, useState } from "react";
import {
  normalizeWeeklyTargetHistory,
  validateHabitDraft,
  resolveHabitGlyph,
  routineUid,
  nextWeekStartKey,
  weeklyTargetForDate,
} from "@sergeant/routine-domain";
import { useToast } from "@shared/hooks/useToast";
import { useLockDraft } from "@shared/hooks/useLockDraft";
import { FORM_DRAFT_IDS } from "@shared/lib/storage/formDrafts";
import { hapticSuccess } from "@shared/lib/adapters/haptic";
import { cn } from "@shared/lib/ui/cn";
import { Sheet } from "@shared/components/ui/Sheet";
import {
  classifyDateBound,
  DATE_INVALID_MESSAGE,
} from "@shared/lib/time/dateBounds";
import {
  createHabit,
  loadRoutineState,
  updateHabit,
} from "../lib/routineStorage";
import {
  emptyHabitDraft,
  habitDraftToPatch,
  normalizeReminderTimes,
  routineTodayDate,
} from "../lib/routineDraftUtils";
import { dateKeyFromDate } from "../lib/hubCalendarAggregate";
import { changedHabitFields } from "../lib/habitEditPatch";
import { Button } from "@shared/components/ui/Button";
import { HabitForm, type HabitFormErrors } from "./settings/HabitForm";
import type { Habit, HabitDraft, RoutineState } from "../lib/types";
import type { Dispatch, SetStateAction } from "react";
import { messages } from "@shared/i18n/uk";

export interface HabitQuickCreateDialogProps {
  open: boolean;
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  onClose: () => void;
  /**
   * When set, the dialog is in edit mode for the given habit:
   * the draft is seeded from the habit, the title switches to
   * "Редагувати звичку", and save calls `updateHabit`.
   */
  editingId?: string | null;
  /**
   * Bumped by the parent every time the dialog is opened via an external
   * trigger (central FAB, PWA `add_habit` action, FTUX hero CTA, etc.)
   * so the habit form re-focuses its name input even if the user
   * reopens the dialog after closing it.
   */
  focusTick?: number;
  /**
   * Куди повернути фокус після закриття, якщо тригер зник (кнопка порожнього
   * стану після створення першої звички). Без цього фокус падає на `<body>`.
   */
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
}

function habitToDraft(habit: Habit): HabitDraft {
  return {
    name: habit.name || "",
    emoji: resolveHabitGlyph(habit.emoji),
    tagIds: habit.tagIds || [],
    categoryId: habit.categoryId || null,
    recurrence: habit.recurrence || "daily",
    startDate: habit.startDate || dateKeyFromDate(routineTodayDate()),
    endDate: habit.endDate || "",
    timeOfDay: habit.timeOfDay || "",
    reminderTimes: normalizeReminderTimes(habit),
    weekdays:
      Array.isArray(habit.weekdays) && habit.weekdays.length
        ? habit.weekdays
        : [0, 1, 2, 3, 4, 5, 6],
    paused: habit.paused === true,
    // Ціль, що діятиме з наступного понеділка: відкладену зміну не губимо
    // при редагуванні інших полів (рішення власника 2026-11-29).
    weeklyTarget: weeklyTargetForDate(
      habit,
      nextWeekStartKey(dateKeyFromDate(routineTodayDate())),
    ),
    weeklyTargetHistory: normalizeWeeklyTargetHistory(
      habit.weeklyTargetHistory,
    ),
    countTarget: habit.countTarget ?? null,
    countUnit: habit.countUnit ?? "",
    autoMarkSource: habit.autoMarkSource ?? null,
  };
}

/**
 * Bottom-sheet dialog for creating or editing a habit. Rendered on top
 * of the current view so that adding / editing a habit never yanks the
 * user into a different tab. Uses the same rich `HabitForm` as the
 * settings surface, so fields and validation stay in sync.
 */
export function HabitQuickCreateDialog({
  open,
  routine,
  setRoutine,
  onClose,
  editingId,
  focusTick,
  returnFocusFallback,
}: HabitQuickCreateDialogProps) {
  const toast = useToast();
  const [draft, setDraft] = useState<HabitDraft>(() => emptyHabitDraft());
  const [internalFocusTick, setInternalFocusTick] = useState(0);
  const [errors, setErrors] = useState<HabitFormErrors>({});
  const [monthDayInvalid, setMonthDayInvalid] = useState(false);

  const [draftId, setDraftId] = useState("");
  // Значення, з якими форма редагування відкрилась: на сабміті пишемо лише
  // поля, що відрізняються від них (data-61).
  const [baseDraft, setBaseDraft] = useState<HabitDraft | null>(null);

  const [prevOpenKey, setPrevOpenKey] = useState("");
  const openKey = `${open}:${editingId ?? ""}:${focusTick ?? 0}`;
  // AI-DANGER: закриття мусить СКИДАТИ ключ, інакше повторне відкриття
  // того самого аркуша для тієї самої звички не переcіює чернетку.
  // `focusTick` тут не рятує: `HabitDetailSheet` його не передає (завжди
  // 0), тож для пари (та сама звичка, той самий тік) ключ після закриття
  // лишався рівним попередньому, умова нижче не спрацьовувала — і форма
  // показувала СТАРУ чернетку замість поточних полів звички. Зміна дати,
  // зроблена деінде (або в попередньому відкритті), у формі не бачилась
  // до перезавантаження сторінки, а «Зберегти зміни» могло записати назад
  // застарілі значення.
  if (!open && prevOpenKey !== "") {
    setPrevOpenKey("");
  }
  if (open && openKey !== prevOpenKey) {
    setPrevOpenKey(openKey);
    setDraftId(routineUid("hab"));
    if (editingId) {
      const habit = routine.habits.find((h) => h.id === editingId);
      const seeded = habit ? habitToDraft(habit) : emptyHabitDraft();
      const cue = routine.prefs[`habitCue:${editingId}`];
      if (typeof cue === "string") seeded.cue = cue;
      setDraft(seeded);
      setBaseDraft(habit ? seeded : null);
    } else {
      setDraft(emptyHabitDraft());
      setBaseDraft(null);
    }
    setErrors({});
    setInternalFocusTick((t) => t + 1);
  }

  if (errors.name && draft.name.trim()) {
    setErrors((e) => ({ ...e, name: undefined }));
  }
  if (
    errors.weekdays &&
    Array.isArray(draft.weekdays) &&
    draft.weekdays.length > 0
  ) {
    setErrors((e) => ({ ...e, weekdays: undefined }));
  }

  // Нова звичка з введеною назвою переживає замок застосунку (sec-13): аркуш
  // розмонтовується під замком, чернетку лишає `useLockDraft`.
  const lockDraft = useLockDraft<HabitDraft>(
    FORM_DRAFT_IDS.routineHabit,
    open && !editingId && draft.name.trim() !== "" ? draft : null,
  );
  const takeLockDraft = lockDraft.take;
  useEffect(() => {
    if (!open || editingId) return;
    const restored = takeLockDraft();
    if (!restored) return;
    // Ініціалізація аркуша йде в рендері; відновлення — мікротаском після неї.
    void Promise.resolve().then(() => setDraft(restored));
  }, [open, editingId, takeLockDraft]);

  if (!open) return null;

  const handleSave = () => {
    const patch = habitDraftToPatch(draft, { editing: Boolean(editingId) });
    // Правила чернетки живуть в одному місці: домен (`validateHabitDraft`).
    // Тут лише те, що знає тільки веб: межі дат (`classifyDateBound`) і
    // стан поля «Число місяця».
    const domainErrors = validateHabitDraft(draft);
    const nextErrors: HabitFormErrors = {
      name: domainErrors.name,
      weekdays: domainErrors.weekdays,
      countTarget: domainErrors.countTarget,
      endDate: domainErrors.endDate,
    };
    if (domainErrors.weeklyTarget) {
      // Ціль обирається з готових варіантів, тож сюди не дійти з UI; блокуємо
      // збереження, а не пишемо сміття.
      nextErrors.weeklyTarget = domainErrors.weeklyTarget;
    }
    if (patch.recurrence === "monthly" && monthDayInvalid) {
      nextErrors.monthDay = "Вкажи число від 1 до 31.";
    }
    if (draft.startDate && classifyDateBound(draft.startDate) === "invalid") {
      nextErrors.startDate = DATE_INVALID_MESSAGE;
    }
    if (draft.endDate && classifyDateBound(draft.endDate) === "invalid") {
      nextErrors.endDate = DATE_INVALID_MESSAGE;
    }
    if (Object.values(nextErrors).some(Boolean)) {
      setErrors(nextErrors);
      // Порожня назва — найчастіший фейл сабміту, і повідомлення про нього
      // легко лишається поза полем зору (форма скролиться, кнопка «Додати»
      // внизу). Тик повертає фокус і скрол на поле назви — те саме, що
      // робить відкриття аркуша (browser QA 2026-08-05, F-011).
      if (nextErrors.name) setInternalFocusTick((t) => t + 1);
      return;
    }
    setErrors({});
    if (editingId) {
      // Лише змінені поля поверх свіжого стану: правки з іншого пристрою,
      // що приїхали pull-ом, поки форма була відкрита, не відкочуються.
      const changed = baseDraft
        ? changedHabitFields(
            habitDraftToPatch(baseDraft, { editing: true }),
            patch,
          )
        : patch;
      // Звичку могли видалити на іншому пристрої чи вкладці, поки форма була
      // відкрита: `updateHabit` тоді no-op, а тост «оновлено» збрехав би.
      // Звіряємо з тим самим станом сховища, у який пише `updateHabit`, а не з
      // React-станом: видалення могло дійти в кеш раніше, ніж перерендерилась форма.
      const fresh = loadRoutineState();
      if (!fresh.habits.some((h) => h.id === editingId)) {
        toast.warning("Цю звичку вже видалено, зміни не збережено.");
        onClose();
        return;
      }
      // Рахуємо поза updater-ом: `updateHabit` пише у сховище й емітить подію,
      // а побічний ефект в updater-і викликає setState слухача посеред рендеру.
      setRoutine(
        updateHabit(
          fresh,
          editingId,
          changed,
          draft.cue === baseDraft?.cue ? undefined : draft.cue,
        ),
      );
      hapticSuccess();
      toast.success("Звичку оновлено.");
    } else {
      // id фіксується на відкриття аркуша — подвійний тап приходить у
      // `applyCreateHabit` з тим самим id і відкидається як дубль.
      setRoutine(
        createHabit(loadRoutineState(), { ...patch, id: draftId }, draft.cue),
      );
      hapticSuccess();
      toast.success("Звичку створено.");
    }
    onClose();
  };

  const title = editingId ? "Редагувати звичку" : "Нова звичка";

  // Sticky footer keeps the primary CTA in the viewport regardless of how
  // long the form scrolls. Without it, a habit with the advanced disclosure
  // open pushes "Додати звичку" below the fold and forces a scroll-hunt on
  // every save. Rendered via the Sheet footer slot (outside the scroll area).
  const footer = (
    <div className={cn("flex gap-2", editingId ? "flex-wrap" : "flex-col")}>
      {editingId && (
        <Button
          tone="neutral"
          type="button"
          variant="outline"
          className="shrink-0"
          onClick={onClose}
        >
          {messages.actions.cancel}
        </Button>
      )}
      <Button
        type="button"
        variant="solid"
        tone="neutral"
        className={editingId ? "flex-auto" : "w-full"}
        onClick={handleSave}
      >
        {editingId ? "Зберегти зміни" : "Додати звичку"}
      </Button>
    </div>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      zIndex={200}
      panelClassName="max-w-md"
      footer={footer}
      returnFocusFallback={returnFocusFallback}
    >
      <HabitForm
        routine={routine}
        habitDraft={draft}
        setHabitDraft={setDraft}
        editingId={editingId ?? null}
        focusTick={internalFocusTick}
        errors={errors}
        onMonthDayInvalidChange={setMonthDayInvalid}
      />
    </Sheet>
  );
}
