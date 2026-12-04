// Recipient filters for the serving reminder emails. Someone moved back to
// pending keeps their serving_signup_attendees and team_members rows but has
// lost the team, so the filter drops them. Both emails answer to the one
// Settings switch, profiles.email_announcements.

export interface ServingProfile {
  email: string | null;
  role: string;
  email_announcements: boolean;
}

/** Next-Sunday reminder: an attendee with an email, not pending, switch on. */
export function isServingReminderRecipient<P extends ServingProfile>(
  p: P | null | undefined,
): p is P & { email: string } {
  return !!p?.email && p.role !== "pending" && p.email_announcements !== false;
}

/** Open-dates broadcast: a team member under the same rule. */
export const isOpenDatesRecipient = isServingReminderRecipient;
