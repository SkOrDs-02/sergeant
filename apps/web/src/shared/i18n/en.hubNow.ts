import type { messages as ukMessages, MessageGroupShape } from "./uk";

// Структурне дзеркало uk-групи `hub.nowPile`; винесено з `en.ts`, бо той
// упирається в `max-lines` 600.
export const nowPileEn: MessageGroupShape<
  (typeof ukMessages)["hub"]["nowPile"]
> = {
  habitHistory: "Habit history",
  firstSteps: {
    finyk: "First steps in Finyk",
    fizruk: "First steps in Fizruk",
    nutrition: "First steps in Nutrition",
    routine: "First steps in Routine",
  },
  tips: "Worth knowing",
  whatsNew: "What's new",
  heading: "Now",
  empty: "Nothing to do today.",
  habitsClosed: "All habits for today are closed.",
  more: "More",
  open: "Open",
  openWeekReport: "Open the week report",
  hide: "Hide until tomorrow",
  hidePause: "Hide until the next workout",
  hiddenPause: "Reminder hidden until the next workout",
  hidden: "Reminder hidden until tomorrow",
  checkHabit: "Mark habit done",
  habitsMore: "{count} more {unit} for today",
  dueToday: "“{title}” is charged today",
  dueTomorrow: "“{title}” is charged tomorrow",
  dueAmountUnknown: "Amount not known yet",
  dueMore: "{count} more {unit}",
  paymentOne: "payment",
  paymentFew: "payments",
  paymentMany: "payments",
};
