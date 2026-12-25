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

/** Who made the event, and whether "Hosted by" names them; a moved date's own are never read. */
export type MakerColumns = { created_by: string | null; show_maker_as_host: boolean };

/** An event row as Edit event reads it: the calendar's columns, what subscriptions carry and who made it. */
export type EditableEvent = Event & SharingColumns & MakerColumns;
