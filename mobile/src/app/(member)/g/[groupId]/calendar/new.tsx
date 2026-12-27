import { useLocalSearchParams } from "expo-router";

import { EventFormScreen } from "@/screens/calendar/EventForm";

/** Add event; `in` names the group it goes to when the calendar shows all groups, and `copy` the event it starts from, as `occurrence` has it. */
export default function NewEvent() {
  const { groupId, in: target, date, copy, occurrence } = useLocalSearchParams<{
    groupId: string;
    in?: string;
    date?: string;
    copy?: string;
    occurrence?: string;
  }>();
  return <EventFormScreen groupId={target ?? groupId} date={date ?? null} copyOf={copy} occurrence={occurrence ?? null} />;
}
