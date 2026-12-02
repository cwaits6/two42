import { useEffect, useState } from "react";

import type { KeyValueStorage } from "@/groups/activeGroup";
import { logWarn } from "@/log";

export type CalendarView = "month" | "week" | "list";

/** The web calendar's switch, in its order and words. */
export const CALENDAR_VIEWS: { value: CalendarView; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "list", label: "List" },
];

const KEY = "two42.calendarView";
/** A phone's first view, as on the web. */
const DEFAULT_VIEW: CalendarView = "list";

const isView = (value: string | null): value is CalendarView => CALENDAR_VIEWS.some((v) => v.value === value);

export type CalendarViewChoice = {
  /** The last view picked on this phone, or List. */
  load(): Promise<CalendarView>;
  save(view: CalendarView): Promise<void>;
};

/** The last view kept across launches; one read per launch, then held in memory. */
export function createCalendarViewChoice(storage: KeyValueStorage): CalendarViewChoice {
  let held: CalendarView | null = null;
  return {
    async load() {
      if (held) return held;
      let read: CalendarView = DEFAULT_VIEW;
      try {
        const saved = await storage.getItem(KEY);
        if (isView(saved)) read = saved;
      } catch (error) {
        logWarn("Calendar view could not be read", error, { route: "/g/[groupId]/calendar" });
      }
      // A pick saved while this read was pending is newer than what it returned.
      held ??= read;
      return held;
    },
    async save(view) {
      held = view;
      try {
        await storage.setItem(KEY, view);
      } catch (error) {
        // The choice still holds until the app is closed.
        logWarn("Calendar view could not be saved", error, { route: "/g/[groupId]/calendar" });
      }
    },
  };
}

/** The view on screen, null until the saved one is read. */
export function useCalendarView(choice: CalendarViewChoice): [CalendarView | null, (view: CalendarView) => void] {
  const [view, setView] = useState<CalendarView | null>(null);
  useEffect(() => {
    let live = true;
    void choice.load().then((saved) => {
      if (live) setView((shown) => shown ?? saved);
    });
    return () => {
      live = false;
    };
  }, [choice]);
  return [
    view,
    (next) => {
      setView(next);
      void choice.save(next);
    },
  ];
}
