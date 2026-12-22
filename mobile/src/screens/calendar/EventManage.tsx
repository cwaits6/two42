import { Stack, useLocalSearchParams, useNavigation, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { Alert, Pressable, StyleSheet } from "react-native";

import { ReadError, type WriteResult } from "@/data/backend";
import type { EventAccess } from "@/data/eventHosts";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { everyDateText } from "@/shared/deleteEventCopy";
import { failureMessage } from "@/shared/errorCopy";
import { countUpcomingOccurrences } from "@/shared/recurrence";
import { formatEventDate } from "@/shared/zone";
import { colors, MIN_TARGET } from "@/theme/tokens";

import { canManageCalendar } from "./canManageCalendar";
import { publishEventChange } from "./eventChanges";
import { cancelledDateRow, isSeries } from "./eventFormRows";

/** Where Edit event opens: a date of a series carries its date, any other row opens on its own. */
export function editHref(routeGroupId: string, event: Pick<Event, "id" | "group_id" | "start_time" | "recurrence_frequency" | "series_id">, occurrence: string | null): Href {
  const date = isSeries(event) && occurrence ? occurrence : null;
  return {
    pathname: "/g/[groupId]/calendar/edit/[eventId]",
    params: { groupId: routeGroupId, eventId: event.id, in: event.group_id, ...(date ? { occurrence: date } : {}) },
  } as Href;
}

const ask = (title: string, message: string, action: string, onConfirm: () => void) =>
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: onConfirm },
  ]);

/**
 * Delete event's questions, as the web's: one date of a series first asks which dates, every
 * date of one is confirmed with how many are still to come, and a one-off is confirmed once.
 */
export async function confirmDelete(
  viewer: Viewer,
  group: GroupMembership,
  shown: Event,
  occurrence: string | null,
  done: (result: WriteResult) => void,
): Promise<void> {
  let row: Event | null;
  try {
    row = await backend.eventForEdit(viewer, group.groupId, shown.id);
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;
    done({ ok: false, message: failureMessage("delete the event") });
    return;
  }
  if (!row) {
    done({ ok: false, message: "This event isn’t on the calendar any more." });
    return;
  }
  const series = row;
  const deleteAll = () =>
    ask("Delete every date?", everyDateText(countUpcomingOccurrences(series, viewer.timeZone)), "Delete all dates", () =>
      void backend.deleteEvent(viewer, group.groupId, series.id).then(done),
    );
  if (series.series_id && !series.recurrence_frequency) {
    // Deleting the row would bring the series' own date back, so it is cancelled instead.
    ask("Delete this event?", "This can’t be undone.", "Delete event", () =>
      void backend.cancelMovedDate(viewer, group.groupId, series.id).then(done),
    );
    return;
  }
  if (!isSeries(series)) {
    ask("Delete this event?", "This can’t be undone.", "Delete event", () =>
      void backend.deleteEvent(viewer, group.groupId, series.id).then(done),
    );
    return;
  }
  const date = isSeries(shown) ? occurrence : null;
  if (!date) {
    deleteAll();
    return;
  }
  showActionSheet(
    {
      title: "Delete which dates?",
      message: `This event repeats. Delete only the ${formatEventDate(date, viewer.timeZone)} date, or every date?`,
      options: ["This date only", "All dates", "Cancel"],
      destructiveButtonIndex: 0,
      cancelButtonIndex: 2,
    },
    (index) => {
      if (index === 0) void backend.cancelEventDate(viewer, cancelledDateRow(series, date)).then(done);
      else if (index === 1) deleteAll();
    },
  );
}

/**
 * Edit event and Delete event for whoever can manage the group's calendar or made this event, and
 * Edit event alone for a co-host: a `…` menu in the header on the event's own page, or a `…`
 * button beside the event shown next to the calendar.
 */
export function EventManage({
  event,
  occurrence,
  access,
  placement,
}: {
  event: Event;
  occurrence: string | null;
  access: EventAccess;
  placement: "header" | "inline";
}) {
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const navigation = useNavigation();
  const { groupId: routeGroupId } = useLocalSearchParams<{ groupId: string }>();
  const manages = canManageCalendar(group);
  const canDelete = manages || access.canDelete;
  if (!canDelete && !access.canEdit) return null;

  const edit = () => router.push(editHref(routeGroupId ?? group.groupId, event, occurrence));
  const remove = () => {
    void confirmDelete(viewer, group, event, occurrence, (result) => {
      if (!result.ok) {
        Alert.alert("Not deleted", result.message);
        return;
      }
      publishEventChange("deleted");
      // The leader may have left the page while the delete was in flight; back would close the next one.
      if (placement === "header" && navigation.isFocused()) router.back();
    });
  };

  if (placement === "header") {
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="Event actions">
          <Stack.Toolbar.MenuAction icon={toolbarIcon("edit")} onPress={edit}>
            Edit event
          </Stack.Toolbar.MenuAction>
          {canDelete ? (
            <Stack.Toolbar.MenuAction icon={toolbarIcon("delete")} destructive onPress={remove}>
              Delete event
            </Stack.Toolbar.MenuAction>
          ) : null}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Event actions"
      onPress={() =>
        showActionSheet(
          canDelete
            ? { options: ["Edit event", "Delete event", "Cancel"], destructiveButtonIndex: 1, cancelButtonIndex: 2 }
            : { options: ["Edit event", "Cancel"], cancelButtonIndex: 1 },
          (index) => {
            if (index === 0) edit();
            else if (index === 1 && canDelete) remove();
          },
        )
      }
      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
      testID="event-actions"
    >
      <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
