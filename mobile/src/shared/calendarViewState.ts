// Copied from components/events/calendarViewState.ts in the web app; keep the two in step.
// The calendar's views, in the switch's order and words.

export type CalendarView = "month" | "week" | "list";

export const CALENDAR_VIEWS: { value: CalendarView; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "list", label: "List" },
];
