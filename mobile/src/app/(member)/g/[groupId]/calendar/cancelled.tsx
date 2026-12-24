import { useLocalSearchParams } from "expo-router";

import { CancelledEvents } from "@/screens/calendar/CancelledEvents";

/** Cancelled events; `scope=all` lists those of every group of the member's. */
export default function CancelledEventsSheet() {
  const { scope } = useLocalSearchParams<{ scope?: string }>();
  return <CancelledEvents all={scope === "all"} />;
}
