import type { messages as ukMessages, MessageGroupShape } from "./uk";

// Структурні дзеркала нових ключів uk-групи `hub` (С-4 і пошук хаба, спека
// `hub-newcomer-card-and-insights.md`); винесено з `en.ts`, бо той
// упирається в `max-lines` 600, і вливаються туди одним spread-ом.
const newcomerTimelineEn: MessageGroupShape<
  (typeof ukMessages)["hub"]["newcomerTimeline"]
> = {
  title: "What will appear and when",
  bankFactsWhat: "Three facts from your bank history",
  bankFactsWhen: "Right after you connect Monobank",
  weekReportWhat: "Weekly report",
  weekReportWhen: "When the week ends and you first open the home screen",
  linksWhat: "Links between areas",
  linksWhen:
    "First comparisons after two weeks of entries in two areas, most often after a month",
  linksProgress: "{value} of {max} {unit}",
  linksReached: "{days} {unit} recorded, no notable link yet",
};

const bankFactsEn: MessageGroupShape<(typeof ukMessages)["hub"]["bankFacts"]> =
  {
    title: "What your bank history shows",
    topCategory: "Top category: {category}, {amount} ({pct} of all spending)",
    recurring: "Recurring payments: {count}, the largest {name}, {amount}",
    weekday: "Most expensive weekday: {weekday}, {amount} on average",
    largest: "Largest single payment: {amount}, {description}, {date}",
    largestNoDescription: "Largest single payment: {amount}, {date}",
    ok: "Got it",
    dismiss: "Close bank history facts",
  };

type HubShape = MessageGroupShape<(typeof ukMessages)["hub"]>;

export const hubNewcomerEn: Pick<
  HubShape,
  | "searchClear"
  | "searchHabitWeeklyTarget"
  | "firstLocalResult"
  | "welcomeLinkExamplePhrase"
  | "welcomeLinkExample"
  | "newcomerTimeline"
  | "bankFacts"
> = {
  searchClear: "Clear search",
  searchHabitWeeklyTarget: "{count} {unit} a week",
  firstLocalResult: {
    finyk: "Log a purchase to see today's spending.",
    fizruk: "Log a workout to see it in your history.",
    routine: "Create a habit and check it off in the calendar.",
    nutrition: "Log a meal with calories to see your daily total.",
  },
  welcomeLinkExamplePhrase: "on workout days you spend less",
  welcomeLinkExample: "For example, Sergeant will check whether {phrase}.",
  newcomerTimeline: newcomerTimelineEn,
  bankFacts: bankFactsEn,
};
