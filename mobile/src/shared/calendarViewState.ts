// Copied from components/events/calendarViewState.ts in the web app; keep the two in step.
// The calendar's views, in the switch's order and words, and its "Showing" filter.

export type CalendarView = "month" | "week" | "list";

export const CALENDAR_VIEWS: { value: CalendarView; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "list", label: "List" },
];

export type CalendarViewState = {
  /** The view the member picked; null until they pick one, so the width decides. */
  chosenView: CalendarView | null;
  groupIds: readonly string[];
  visibleGroupIds: ReadonlySet<string>;
};

export type CalendarViewAction =
  | { type: "setView"; view: CalendarView }
  | { type: "toggleGroup"; id: string }
  | { type: "showAll" };

export function initialCalendarViewState(groupIds: readonly string[]): CalendarViewState {
  return { chosenView: null, groupIds, visibleGroupIds: new Set(groupIds) };
}

export function calendarViewReducer(
  state: CalendarViewState,
  action: CalendarViewAction
): CalendarViewState {
  switch (action.type) {
    case "setView":
      return { ...state, chosenView: action.view };
    case "toggleGroup": {
      const next = new Set(state.visibleGroupIds);
      if (next.has(action.id)) next.delete(action.id);
      else next.add(action.id);
      return { ...state, visibleGroupIds: next };
    }
    case "showAll":
      return { ...state, visibleGroupIds: new Set(state.groupIds) };
  }
}
