import type { Event } from "./types";

/** An event's own choice of what calendar subscriptions carry; null follows the group. */
export type SharingColumns = {
  calendar_meeting_details: boolean | null;
  calendar_event_notes: boolean | null;
  calendar_event_location: boolean | null;
};

/** The group's own choice, defaults filled in. */
export type GroupSharingColumns = {
  calendar_meeting_details: boolean;
  calendar_event_notes: boolean;
  calendar_event_location: boolean;
};

/** An event row as Edit event reads it: the calendar's columns and what subscriptions carry. */
export type EditableEvent = Event & SharingColumns;
