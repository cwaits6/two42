// Copied from lib/supabase/cancelledEventsHeader.ts in the web app; keep the two in step.
/**
 * Sent with every read by a client that shows a cancelled event as cancelled. Without it the database
 * leaves cancelled events out, because older app versions would show them as on. It is not an access rule.
 */
export const CANCELLED_EVENTS_HEADER = "x-two42-cancelled-events";

export const READS_CANCELLED_EVENTS = { [CANCELLED_EVENTS_HEADER]: "1" };
