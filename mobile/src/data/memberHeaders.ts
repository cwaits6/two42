import { READS_CANCELLED_EVENTS } from "@/shared/cancelledEventsHeader";

/**
 * What every call to the web app carries for the signed-in member. The web app passes on to the database
 * only what the phone says it can show, so a call without the second header never sees a cancelled event.
 */
export const memberHeaders = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  ...READS_CANCELLED_EVENTS,
});
