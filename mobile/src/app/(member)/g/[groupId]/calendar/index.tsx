import { Stack } from "expo-router";

import { GroupChip } from "@/screens/GroupChip";
import { CalendarList } from "@/screens/calendar/CalendarList";
import { PeriodView } from "@/screens/calendar/PeriodView";
import { calendarViewChoice } from "@/screens/calendar/savedView";
import { CALENDAR_VIEWS, useCalendarView } from "@/screens/calendar/viewChoice";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Loading } from "@/ui/States";

export default function Calendar() {
  const [view, setView] = useCalendarView(calendarViewChoice);
  const viewSwitch = view ? <Segmented options={CALENDAR_VIEWS} value={view} onChange={setView} /> : null;
  return (
    <>
      <Stack.Screen options={{ title: "Calendar", headerTitle: () => <GroupChip /> }} />
      {view === null ? (
        <Screen>
          <Loading label="Loading the calendar" />
        </Screen>
      ) : view === "list" ? (
        <CalendarList viewSwitch={viewSwitch} />
      ) : (
        <PeriodView key={view} unit={view} viewSwitch={viewSwitch} />
      )}
    </>
  );
}
