/**
 * Server-side serving helpers shared by the in-app signup API and the
 * signed email-link API. Callers wrap these in try/catch — email failures
 * must never undo a successful signup or cancel.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { greetingName } from "@/supabase/functions/_shared/email-html";
import { generateServingICS } from "@/lib/calendar/ics";
import { getServingLinkMode } from "@/lib/serving/config";
import { signupDisplayName } from "@/lib/serving/display";
import { createServingToken } from "@/lib/serving/links";
import { servingUnsubscribe } from "@/lib/serving/unsubscribe";
import {
  sendServingAssignedEmail,
  sendServingCancelNoticeEmail,
  sendServingConfirmationEmail,
} from "@/lib/email/serving";
import { resolveEmailBranding } from "@/lib/email/identity";
import { siteConfig } from "@/lib/config";
import { logError } from "@/lib/log";

export interface NamedProfile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
}

export interface SpouseProfile extends NamedProfile {
  email: string | null;
}

/** The two household roles that make a couple; nobody else is offered a spouse choice. */
export const COUPLE_RELATIONSHIPS = ["primary", "spouse"] as const;

export function isCoupleMember(p: { family_id: string | null; relationship: string | null }): p is {
  family_id: string;
  relationship: "primary" | "spouse";
} {
  return p.family_id !== null && (COUPLE_RELATIONSHIPS as readonly string[]).includes(p.relationship ?? "");
}

/**
 * The viewer's spouse as someone who can serve with them: the other primary
 * or spouse in their household, only when the viewer is one of those two
 * themself, and only while the spouse is on the team — being on the team is
 * the one rule for who can be put on a date. Non-fatal by contract:
 * everywhere the spouse appears it is an opt-in extra, so a failed read logs
 * and degrades to null rather than throwing.
 */
export async function findSpouse(
  supabase: SupabaseClient,
  viewer: { id: string; family_id: string | null; relationship: string | null },
  orgId: string,
  teamId: string
): Promise<SpouseProfile | null> {
  if (!isCoupleMember(viewer)) return null;
  // org_id filter is required: on a service-role client a key-only read
  // matches rows from every org the moment a second org exists. The profile
  // embed is org-safe by the composite FK from the org-filtered roster row.
  const { data: member, error } = await supabase
    .from("team_members")
    .select("profiles!inner(id, first_name, last_name, preferred_name, suffix, email)")
    .eq("team_id", teamId)
    .eq("org_id", orgId)
    .eq("profiles.family_id", viewer.family_id)
    .in("profiles.relationship", [...COUPLE_RELATIONSHIPS])
    .neq("profiles.id", viewer.id)
    .limit(1)
    .maybeSingle();
  if (error) {
    logError("Serving spouse lookup failed for family", error, { ids: { family: viewer.family_id } });
  }
  return (member?.profiles as SpouseProfile | null | undefined) ?? null;
}

/**
 * The link an email's "Cancel my turn" opens: one tap in signed mode, the
 * team's schedule otherwise. Always on the canonical host.
 */
async function cancelTurnUrl(
  supabase: SupabaseClient,
  opts: { orgId: string; groupId: string; teamId: string; serviceDate: string; profileId: string }
): Promise<string> {
  return (await cancelTurnLink(supabase, opts)).url;
}

const DAY_MS = 86_400_000;

/**
 * A team's dates can be further out than a link's usual 60 days, and a person
 * who cannot sign in has no other way to cancel, so the link lasts through the
 * date.
 */
function cancelLinkDays(serviceDate: string): number {
  const untilDate = Math.ceil((Date.parse(`${serviceDate}T00:00:00Z`) - Date.now()) / DAY_MS);
  return Math.max(60, untilDate + 2);
}

/** The same link, and whether opening it needs a sign-in. */
async function cancelTurnLink(
  supabase: SupabaseClient,
  opts: { orgId: string; groupId: string; teamId: string; serviceDate: string; profileId: string }
): Promise<{ url: string; needsSignIn: boolean }> {
  const baseUrl = siteConfig.url;
  const linkMode = await getServingLinkMode(supabase, opts.orgId, opts.groupId);
  return linkMode === "signed"
    ? {
        url: `${baseUrl}/serving/go?token=${createServingToken(
          { a: "cancel", g: opts.teamId, d: opts.serviceDate, p: opts.profileId },
          cancelLinkDays(opts.serviceDate)
        )}`,
        needsSignIn: false,
      }
    : { url: `${baseUrl}/g/${opts.groupId}/serving/${opts.teamId}`, needsSignIn: true };
}

export async function sendSignupConfirmation(
  supabase: SupabaseClient,
  opts: {
    signupId: string;
    orgId: string;
    /** The team's group: resolves the link mode and the page the links open. */
    groupId: string;
    teamId: string;
    teamName: string;
    serviceDate: string;
    attendees: NamedProfile[];
    recipient: { id: string; email: string; name: string | null };
  }
) {
  const attendeesLabel = signupDisplayName(opts.attendees);

  // resolveEmailBranding never throws — it degrades to platform defaults —
  // so this needs no guard of its own.
  const branding = await resolveEmailBranding(opts.orgId);
  const cancelUrl = await cancelTurnUrl(supabase, { ...opts, profileId: opts.recipient.id });

  await sendServingConfirmationEmail({
    to: opts.recipient.email,
    name: opts.recipient.name,
    teamName: opts.teamName,
    serviceDate: opts.serviceDate,
    attendeesLabel,
    cancelUrl,
    icsContent: generateServingICS({
      signupId: opts.signupId,
      serviceDate: opts.serviceDate,
      teamName: opts.teamName,
    }),
    branding,
  });
}

/** Whether a serving email a leader caused may go to this person. */
export function takesServingEmail(p: {
  email: string | null;
  role: string | null;
  email_announcements: boolean | null;
}): p is { email: string; role: string; email_announcements: boolean | null } {
  return !!p.email && p.role !== null && p.role !== "pending" && p.email_announcements !== false;
}

/**
 * Tells someone a leader or team lead put them on a date, with the same
 * cancel link the confirmation carries. A member without an account gets the
 * link only when it is signed: the team page would send them to sign in. Sent only to a person with an
 * address who is not pending and has serving email on; a member without an
 * account has no address until a leader enters one. Never throws: an email
 * failure must not undo a date that is already filled.
 */
export async function notifyAssigned(
  supabase: SupabaseClient,
  opts: {
    signupId: string;
    orgId: string;
    groupId: string;
    teamId: string;
    teamName: string;
    serviceDate: string;
    /** The leader or team lead who filled the date; null when their name could not be read. */
    assignedByName: string | null;
    recipient: NamedProfile & {
      email: string | null;
      role: string | null;
      email_announcements: boolean | null;
      has_login?: boolean | null;
    };
  }
): Promise<boolean> {
  const { recipient } = opts;
  if (!takesServingEmail(recipient)) return false;
  try {
    const branding = await resolveEmailBranding(opts.orgId);
    const link = await cancelTurnLink(supabase, { ...opts, profileId: recipient.id });
    const cancelUrl = link.needsSignIn && recipient.has_login === false ? null : link.url;
    await sendServingAssignedEmail({
      to: recipient.email,
      name: greetingName(recipient.preferred_name, recipient.first_name),
      teamName: opts.teamName,
      serviceDate: opts.serviceDate,
      assignedByName: opts.assignedByName,
      cancelUrl,
      unsubscribe: await servingUnsubscribe(recipient, opts.orgId),
      icsContent: generateServingICS({
        signupId: opts.signupId,
        serviceDate: opts.serviceDate,
        teamName: opts.teamName,
      }),
      branding,
    });
    return true;
  } catch (err) {
    // A provider's message can echo the address.
    logError("Serving assigned email failed", err, { ids: { attendee: recipient.id } });
    return false;
  }
}

/**
 * Takes one person off a date other people stay on, leaving the sign-up and
 * everyone else as they are. On the service client: the attendee delete
 * policy admits only whoever made the sign-up, and the person leaving may not
 * be them. The caller has already established that `profileId` is the
 * requester and that `orgId` is the sign-up's own. A write that matches no
 * row answers "gone", never "done". Two people leaving at once can each see
 * the other still on the date, so the sign-up is read again after the
 * removal: whichever removal lands last finds nobody left and takes the
 * sign-up with it, answering "emptied" so the caller treats the date as open.
 */
export async function removeOwnPart(
  service: SupabaseClient,
  opts: { signupId: string; orgId: string; profileId: string }
): Promise<"done" | "emptied" | "gone" | "failed"> {
  // The household label first: the people left are not one household, so a
  // cleared label is right whether or not the delete below lands.
  const { data: relabelled, error: labelError } = await service
    .from("serving_signups")
    .update({ family_id: null })
    .eq("id", opts.signupId)
    .eq("org_id", opts.orgId)
    .select("id");
  if (labelError) {
    logError("Serving own-part label update failed", labelError, { ids: { signup: opts.signupId } });
    return "failed";
  }
  if (!relabelled || relabelled.length === 0) return "gone";

  const { data: removed, error } = await service
    .from("serving_signup_attendees")
    .delete()
    .eq("signup_id", opts.signupId)
    .eq("profile_id", opts.profileId)
    .eq("org_id", opts.orgId)
    .select("profile_id");
  if (error) {
    logError("Serving own-part removal failed", error, { ids: { signup: opts.signupId } });
    return "failed";
  }
  if (!removed || removed.length === 0) return "gone";

  // The member is off the date by here. A sign-up left with nobody on it
  // still holds the date, so a cleanup that fails answers "failed": the
  // member tries again and the caller clears the empty sign-up then.
  const cleared = await clearEmptySignup(service, opts);
  if (cleared === "failed") return "failed";
  return cleared === "emptied" ? "emptied" : "done";
}

/**
 * Removes a sign-up nobody is on, so the date opens. Answers "left" when
 * someone is still on it and nothing was removed.
 */
export async function clearEmptySignup(
  service: SupabaseClient,
  opts: { signupId: string; orgId: string }
): Promise<"left" | "emptied" | "failed"> {
  const { data: left, error: leftError } = await service
    .from("serving_signup_attendees")
    .select("profile_id")
    .eq("signup_id", opts.signupId)
    .eq("org_id", opts.orgId)
    .limit(1);
  if (leftError) {
    logError("Serving remaining attendees read failed", leftError, { ids: { signup: opts.signupId } });
    return "failed";
  }
  if (left && left.length > 0) return "left";

  const { error: emptyError } = await service
    .from("serving_signups")
    .delete()
    .eq("id", opts.signupId)
    .eq("org_id", opts.orgId);
  if (emptyError) {
    logError("Serving emptied sign-up delete failed", emptyError, { ids: { signup: opts.signupId } });
    return "failed";
  }
  return "emptied";
}

/** Quietly tell the team's leaders Sundays opened back up, reading them once and sending one notice per date. */
export async function notifyLeadersOfCancel(
  service: SupabaseClient,
  opts: {
    /** The team's group: the page the link opens lives under it. */
    groupId: string;
    teamId: string;
    orgId: string;
    teamName: string;
    serviceDates: string[];
    memberLabel: string;
    excludeProfileId?: string;
  }
) {
  // orgId is required rather than self-resolving: this function's anonymous
  // signed-link caller has no session to resolve an org from. Every caller
  // holds an already-authorized org_id and passes it.

  // org_id filter is required: this is an email fan-out surface on a
  // service-role client — an unscoped read would mail another org's leaders.
  const { data: leaders, error } = await service
    .from("team_members")
    .select("profiles(id, first_name, last_name, preferred_name, suffix, email, role)")
    .eq("team_id", opts.teamId)
    .eq("org_id", opts.orgId)
    .eq("is_leader", true);

  // Non-throwing by contract (see file header), but a failed read here is not
  // a graceful degradation — it means the team's leaders are never told the
  // slot opened, with no other signal that it happened. Log it.
  if (error) {
    // The code only: a PostgrestError's details echo row content.
    logError("Serving leaders lookup failed for team", error, { ids: { team: opts.teamId, org: opts.orgId } });
  }

  const recipients = (leaders ?? [])
    .map(
      (row) =>
        row.profiles as unknown as
          | (NamedProfile & { email: string | null; role: string })
          | null,
    )
    .filter(
      (p): p is NamedProfile & { email: string; role: string } =>
        !!p?.email && p.role !== "pending" && p.id !== opts.excludeProfileId,
    );

  if (recipients.length === 0) return;

  // Resolved only once there is someone to mail — a service-role
  // organizations read, wasted when the team has no sendable leaders.
  const branding = await resolveEmailBranding(opts.orgId);
  const baseUrl = siteConfig.url;

  for (const serviceDate of opts.serviceDates) {
    for (const leader of recipients) {
      try {
        await sendServingCancelNoticeEmail({
          to: leader.email,
          leaderName: greetingName(leader.preferred_name, leader.first_name),
          memberLabel: opts.memberLabel,
          teamName: opts.teamName,
          serviceDate,
          servingUrl: `${baseUrl}/g/${opts.groupId}/serving/${opts.teamId}`,
          branding,
        });
      } catch (err) {
        // A provider's message can echo the address.
        logError("Failed to send serving cancel notice to leader", err, { ids: { leader: leader.id } });
      }
    }
  }
}
