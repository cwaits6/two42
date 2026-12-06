import { useRouter, type Href } from "expo-router";
import { useReducer } from "react";
import { ActionSheetIOS } from "react-native";

import type { GroupMembership } from "@/data/types";
import { offersAllGroups } from "@/groups/activeGroup";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { TabHeader } from "@/screens/TabHeader";
import { canManageCalendar } from "@/screens/calendar/canManageCalendar";
import { CalendarList } from "@/screens/calendar/CalendarList";
import { PeriodView } from "@/screens/calendar/PeriodView";
import { calendarViewChoice } from "@/screens/calendar/savedView";
import { ShowingFilter } from "@/screens/calendar/ShowingFilter";
import { CALENDAR_VIEWS, useCalendarView } from "@/screens/calendar/viewChoice";
import { activeGroup } from "@/services";
import { calendarViewReducer, initialCalendarViewState } from "@/shared/calendarViewState";
import { useStore } from "@/shared/store";
import { Button } from "@/ui/Button";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Loading } from "@/ui/States";

export default function Calendar() {
  const { group } = useGroup();
  const { groups } = useMember();
  const all = useStore(activeGroup.allGroups) && offersAllGroups(groups);
  const shown = all ? groups : [group];
  // A group joined or left starts the Showing row over, with every group on.
  return <CalendarViews key={shown.map((g) => g.groupId).join(",")} groups={shown} all={all} />;
}

function CalendarViews({ groups, all }: { groups: readonly GroupMembership[]; all: boolean }) {
  const router = useRouter();
  const { group: routeGroup } = useGroup();
  const addable = groups.filter(canManageCalendar);
  const addTo = (target: GroupMembership) =>
    router.push({ pathname: "/g/[groupId]/calendar/new", params: { groupId: routeGroup.groupId, in: target.groupId } } as Href);
  const add =
    addable.length === 0
      ? undefined
      : {
          label: "Add event",
          onPress: () => {
            if (addable.length === 1) return addTo(addable[0]);
            ActionSheetIOS.showActionSheetWithOptions(
              { title: "Add to", options: [...addable.map((g) => g.name), "Cancel"], cancelButtonIndex: addable.length },
              (index) => {
                if (index < addable.length) addTo(addable[index]);
              },
            );
          },
        };
  const [view, setView] = useCalendarView(calendarViewChoice);
  // Held above the views, so switching between them never changes which groups show.
  const [showing, dispatch] = useReducer(calendarViewReducer, groups.map((g) => g.groupId), initialCalendarViewState);
  const top = (
    <>
      {view ? <Segmented options={CALENDAR_VIEWS} value={view} onChange={setView} /> : null}
      {all ? (
        <ShowingFilter
          groups={groups}
          visibleGroupIds={showing.visibleGroupIds}
          onToggle={(id) => dispatch({ type: "toggleGroup", id })}
          onShowAll={() => dispatch({ type: "showAll" })}
        />
      ) : null}
      <Button kind="secondary" label="Subscribe" testID="calendar-subscribe" onPress={() => router.push("/subscribe-calendar" as Href)} />
    </>
  );
  const shared = { top, groups, visibleGroupIds: showing.visibleGroupIds, showGroupName: all };
  return (
    <>
      <TabHeader title="Calendar" all={all} add={add} />
      {view === null ? (
        <Screen>
          <Loading label="Loading the calendar" />
        </Screen>
      ) : view === "list" ? (
        <CalendarList {...shared} />
      ) : (
        <PeriodView key={view} unit={view} {...shared} />
      )}
    </>
  );
}
