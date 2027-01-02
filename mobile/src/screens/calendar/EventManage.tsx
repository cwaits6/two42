import { Stack, useLocalSearchParams, useNavigation, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { showDialog } from "@/ui/dialog";
import { Icon, useToolbarIcon, type ToolbarIconName } from "@/ui/Icon";
import { Platform, Pressable, StyleSheet } from "react-native";

import { ReadError, type WriteResult } from "@/data/backend";
import type { EventAccess } from "@/data/eventHosts";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { cancelLabel } from "@/shared/cancelled";
import { MAKE_A_COPY } from "@/shared/copyEvent";
import { everyDateText } from "@/shared/deleteEventCopy";
import { failureMessage } from "@/shared/errorCopy";
import { countUpcomingOccurrences } from "@/shared/recurrence";
import { DONE_NOT_ALL_TOLD, type TellQuestion } from "@/shared/tell";
import { dayKey, formatEventDate } from "@/shared/zone";
import { MIN_TARGET } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useMenuColors } from "@/ui/toolbarColors";

import { canManageCalendar } from "./canManageCalendar";
import { cancelOptions, cancelSubject } from "./cancelOptions";
import { curly } from "./curly";
import { publishEventChange } from "./eventChanges";
import { cancelledDateRow, isSeries } from "./eventFormRows";
import { useTellSheet, type TellStep } from "./TellSheet";
import type { CancelAsk } from "./useCancelAction";

/** Where Edit event opens: a date of a series carries its date, any other row opens on its own. */
export function editHref(routeGroupId: string, event: Pick<Event, "id" | "group_id" | "start_time" | "recurrence_frequency" | "series_id">, occurrence: string | null): Href {
  const date = isSeries(event) && occurrence ? occurrence : null;
  return {
    pathname: "/g/[groupId]/calendar/edit/[eventId]",
    params: { groupId: routeGroupId, eventId: event.id, in: event.group_id, ...(date ? { occurrence: date } : {}) },
  } as Href;
}

/** Where Make a copy opens: a date of a series carries the date shown, any other row is copied on its own. */
export function copyHref(routeGroupId: string, event: Pick<Event, "id" | "group_id" | "start_time" | "recurrence_frequency" | "series_id">): Href {
  return {
    pathname: "/g/[groupId]/calendar/new",
    params: { groupId: routeGroupId, in: event.group_id, copy: event.id, ...(isSeries(event) ? { occurrence: event.start_time } : {}) },
  } as Href;
}

/**
 * Delete event's questions, as the web's: one date of a series first asks which dates, every
 * date of one is confirmed with how many are still to come, and a one-off is confirmed once.
 * `row` is the event as stored, and `done` runs once it is deleted and the sheet has closed.
 */
export function deleteStep(
  viewer: Viewer,
  group: GroupMembership,
  row: Event,
  shown: Event,
  occurrence: string | null,
  done: (missed: boolean) => void,
): TellStep {
  const step = (thing: string, date: string | null, silently: () => Promise<WriteResult>): Pick<TellStep, "question" | "running" | "destructive" | "keep" | "run"> => {
    const question: TellQuestion = { action: "delete", eventId: row.id, date };
    return {
      question,
      running: "Deleting…",
      destructive: true,
      keep: "Cancel",
      async run(tell) {
        const result = tell ? await backend.actAndTell(viewer, question, tell, failureMessage(`delete ${thing}`)) : await silently();
        if (!result.ok) return { failure: result.message };
        const missed = "missed" in result && !!result.missed;
        return { after: () => done(missed) };
      },
    };
  };
  if (!isSeries(row)) {
    return {
      title: "Delete this event?",
      text: "This can’t be undone.",
      confirm: "Delete event",
      // Deleting a date's own row would bring the series' own date back, so it is cancelled instead.
      ...(row.series_id
        ? step("this date", null, () => backend.cancelMovedDate(viewer, group.groupId, row.id))
        : step("the event", null, () => backend.deleteEvent(viewer, group.groupId, row.id))),
    };
  }
  const every: TellStep = {
    title: "Delete every date?",
    text: everyDateText(countUpcomingOccurrences(row, viewer.timeZone)),
    confirm: "Delete all dates",
    ...step("the event", null, () => backend.deleteEvent(viewer, group.groupId, row.id)),
  };
  const date = isSeries(shown) ? occurrence : null;
  if (!date) return every;
  return {
    title: "Delete which dates?",
    text: `This event repeats. Delete only the ${formatEventDate(date, viewer.timeZone)} date, or every date?`,
    confirm: "This date only",
    other: { label: "All dates", step: every },
    ...step("this date", dayKey(date, viewer.timeZone), () => backend.cancelEventDate(viewer, cancelledDateRow(row, date))),
  };
}

/**
 * Edit event, the cancel actions and Delete event for whoever can manage the group's calendar or made
 * this event, and all but Delete event for a co-host, each while it can be done; nothing when none can.
 * Make a copy is only for whoever can add events to the group.
 * A `…` menu in the header on the event's own page, or a `…`
 * button beside the event shown next to the calendar.
 */
export function EventManage({
  event,
  occurrence,
  access,
  hasDateToCome,
  isDateGone = false,
  onCancel,
  placement,
}: {
  event: Event;
  occurrence: string | null;
  access: EventAccess;
  /** The event has a date that hasn't started, so all of it can be cancelled. */
  hasDateToCome: boolean;
  /** The date shown was deleted, so there is nothing to copy. */
  isDateGone?: boolean;
  /** Asks for the cancel; left out while another is being saved. */
  onCancel?: CancelAsk;
  placement: "header" | "inline";
}) {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const menuColors = useMenuColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const navigation = useNavigation();
  const { groupId: routeGroupId } = useLocalSearchParams<{ groupId: string }>();
  const tellSheet = useTellSheet(viewer);
  const manages = canManageCalendar(group);
  const canDelete = manages || access.canDelete;
  if (!canDelete && !access.canEdit) return null;
  const { editable, cancels } = cancelOptions(event, hasDateToCome, occurrence, new Date());

  const edit = () => router.push(editHref(routeGroupId ?? group.groupId, event, occurrence));
  const deleted = (missed: boolean) => {
    const leave = () => {
      publishEventChange("deleted");
      // The leader may have left the page while the delete was in flight; back would close the next one.
      if (placement === "header" && navigation.isFocused()) router.back();
    };
    if (missed) showDialog(curly(DONE_NOT_ALL_TOLD), undefined, [{ text: "OK", onPress: leave }], { cancelable: false });
    else leave();
  };
  const remove = async () => {
    const row = await backend.eventForEdit(viewer, group.groupId, event.id).catch((error: unknown) => {
      if (error instanceof ReadError) return "unread" as const;
      throw error;
    });
    if (row && row !== "unread") tellSheet.ask(deleteStep(viewer, group, row, event, occurrence, deleted));
    else showDialog("Not deleted", row ? failureMessage("delete the event") : "This event isn’t on the calendar any more.");
  };

  const actions: { label: string; icon: ToolbarIconName; destructive?: boolean; run: () => void }[] = [
    ...(editable ? [{ label: "Edit event", icon: "edit" as const, run: edit }] : []),
    ...(manages && !isDateGone
      ? [{ label: MAKE_A_COPY, icon: "copy" as const, run: () => router.push(copyHref(routeGroupId ?? group.groupId, event)) }]
      : []),
    ...(onCancel
      ? cancels.map((target) => ({
          label: cancelLabel(target),
          icon: "calendarSkipped" as const,
          // Red beside Delete event on Android; the iPhone's menu keeps red for a delete.
          destructive: Platform.OS === "android" || undefined,
          run: () => onCancel("cancel", cancelSubject(event, target, viewer.timeZone), formatEventDate(event.start_time, viewer.timeZone)),
        }))
      : []),
    ...(canDelete ? [{ label: "Delete event", icon: "delete" as const, destructive: true, run: () => void remove() }] : []),
  ];
  if (actions.length === 0) return tellSheet.sheet;

  if (placement === "header") {
    return (
      <>
        <Stack.Toolbar placement="right" {...menuColors}>
          <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="Event actions">
            {actions.map((action) => (
              <Stack.Toolbar.MenuAction key={action.label} icon={toolbarIcon(action.icon)} destructive={action.destructive} onPress={action.run}>
                {action.label}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
        {tellSheet.sheet}
      </>
    );
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Event actions"
        onPress={() => {
          const destructive = actions.flatMap((action, index) => (action.destructive ? [index] : []));
          showActionSheet(
            {
              // "Close" beside "Cancel event", so the two can't be mistaken for each other.
              options: [...actions.map((action) => action.label), onCancel && cancels.length > 0 ? "Close" : "Cancel"],
              ...(destructive.length > 0 ? { destructiveButtonIndex: destructive.length > 1 ? destructive : destructive[0] } : {}),
              cancelButtonIndex: actions.length,
            },
            (index) => actions[index]?.run(),
          );
        }}
        style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        testID="event-actions"
      >
        <Icon name="moreCircle" size={24} tintColor={colors.clayText} />
      </Pressable>
      {tellSheet.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
