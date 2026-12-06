import { isUuid } from "@/lib/groups/active";
import { createServiceClient } from "@/lib/supabase/server";

export interface LiveHouseholdInvite {
  invite: { org_id: string; family_id: string; invite_email: string; accepted_at: string | null };
  member: { first_name: string; last_name: string | null; family_id: string; claimed_profile_id: string | null } | null;
  /** Null when the household's row could not be read through the invite. */
  familyName: string | null;
  /** The invited person's name, or "you" when their household entry is gone. */
  memberName: string;
}

export type HouseholdInviteLookup =
  /** The caller logs `error` under its own route. */
  | { kind: "error"; error: unknown }
  | { kind: "invalid" }
  | { kind: "live"; live: LiveHouseholdInvite };

/**
 * A household invite link's row, read before sign-in by the join page and by
 * the phone app's preview of it. An accepted invite is as dead as a missing
 * one.
 */
export async function loadHouseholdInvite(token: string): Promise<HouseholdInviteLookup> {
  // The column is a uuid, so anything else would fail the lookup as a
  // database error rather than find no row.
  if (!isUuid(token)) return { kind: "invalid" };

  const service = await createServiceClient();
  // org-anchor: the invite row resolves the org for every step after it. The
  // page and its preview are reached before login, so the token is the only
  // thing that can name the org; the request form and the join button post
  // the same token to /api/family-invites, which resolves it again there.
  const { data: invite, error } = await service
    .from("family_invites")
    .select(
      `
      id,
      org_id,
      family_id,
      invite_email,
      accepted_at,
      family_member_id,
      family_members!family_invites_family_member_id_fkey (
        first_name,
        last_name,
        family_id,
        claimed_profile_id
      ),
      family_units!family_invites_family_id_fkey (
        family_name
      )
    `,
    )
    .eq("token", token)
    .maybeSingle();
  if (error) return { kind: "error", error };
  if (!invite || invite.accepted_at) return { kind: "invalid" };

  const member = invite.family_members as unknown as LiveHouseholdInvite["member"];
  const unit = invite.family_units as unknown as { family_name: string } | null;
  return {
    kind: "live",
    live: {
      invite,
      member,
      familyName: unit?.family_name ?? null,
      memberName: member ? [member.first_name, member.last_name].filter(Boolean).join(" ") : "you",
    },
  };
}
