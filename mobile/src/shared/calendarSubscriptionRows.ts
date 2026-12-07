// Copied from app/g/[groupId]/settings/details/CalendarSubscriptionCard.tsx in the web app; keep the two in step.
import type { CalendarSetting } from "./detailsChanges";

/** Calendar subscriptions' switches, in the web's order and words. */
export const ROWS: { key: CalendarSetting; label: string; description: string }[] = [
  {
    key: "calendar_meeting_details",
    label: "Join details",
    description: "The meeting link, ID and passcode of online events.",
  },
  {
    key: "calendar_event_notes",
    label: "Notes",
    description: "Each event's description.",
  },
  {
    key: "calendar_event_location",
    label: "Location",
    description: "Where each event is.",
  },
];
