// Recipient filters for the serving notices. Someone moved back to pending
// keeps their serving_signup_attendees and team_members rows but has lost the
// team, so the filters drop them. The emails answer to the one Settings
// switch, profiles.email_announcements; the pushes to
// notification_choices.push_serving.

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

/** Whether the open dates may go to their address. */
export function takesOpenDatesEmail<P extends ServingProfile>(p: P): p is P & { email: string } {
  return isServingReminderRecipient(p);
}

/**
 * Whether the open dates may go to their phones: an account, and the serving
 * Push choice on. `pushServing` is undefined for a person with no saved
 * choices, who has the starting value, on.
 */
export function takesOpenDatesPush(
  p: Pick<ServingProfile, "role"> & { has_login: boolean | null },
  pushServing: boolean | undefined,
): boolean {
  return p.role !== "pending" && p.has_login === true && pushServing !== false;
}

/** Open dates: a team member who is not pending and has an address or an account. */
export function isOpenDatesRecipient<P extends ServingProfile & { has_login: boolean | null }>(
  p: P | null | undefined,
): p is P {
  return !!p && p.role !== "pending" && (!!p.email || p.has_login === true);
}
