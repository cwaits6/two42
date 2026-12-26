import { useLocalSearchParams } from "expo-router";

import { ItemForm } from "@/screens/calendar/ItemForm";

/** Add or change an item on an event's list, sign up for one or change a note, above every tab as Send a message is. */
export default function EventItemScreen() {
  const { eventId, date, form, itemId, signUpId } = useLocalSearchParams<{
    eventId: string;
    date: string;
    form?: string;
    itemId?: string;
    signUpId?: string;
  }>();
  return <ItemForm eventId={eventId} date={date} ask={{ form: form === "signUp" ? "signUp" : "item", itemId: itemId ?? null, signUpId: signUpId ?? null }} />;
}
