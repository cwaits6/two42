import { orgDisplayName } from "@/lib/branding";
import { isUuid } from "@/lib/groups/active";
import { inviteStatus } from "@/lib/groups/invites";
import { createServiceClient } from "@/lib/supabase/server";

export interface LiveGroupInvite {
  id: string;
  orgId: string;
  groupId: string;
  groupName: string;
  orgName: string;
  /** group_invites.requires_approval: people who use it wait for a leader. */
  asksFirst: boolean;
}

export type GroupInviteLookup =
  /** The caller logs `error` under its own route; `step` names the read that failed. */
  | { kind: "error"; error: unknown; step: "group_invites" | "group_invite_uses" }
  | { kind: "invalid" }
  | { kind: "live"; invite: LiveGroupInvite };

/**
 * A group invite link's row, read before sign-in by the join page and by the
 * phone app's preview of it.
 */
export async function loadGroupInvite(token: string): Promise<GroupInviteLookup> {
  if (!isUuid(token)) return { kind: "invalid" };

  const service = await createServiceClient();
  // org-anchor: the invite row resolves the org for every read below. The
  // join page and its preview are reached before login, so the token is the
  // only thing that can name the org; the group and organization embeds ride
  // the row's own composite FKs.
  const { data: row, error } = await service
    .from("group_invites")
    .select(
      "id, org_id, group_id, expires_at, max_uses, revoked_at, requires_approval, groups(name), organizations!group_invites_org_id_fkey(name, branding)",
    )
    .eq("token", token)
    .maybeSingle();
  if (error) return { kind: "error", error, step: "group_invites" };
  if (!row) return { kind: "invalid" };

  const { count, error: countError } = await service
    .from("group_invite_uses")
    .select("id", { count: "exact", head: true })
    .eq("invite_id", row.id)
    .eq("org_id", row.org_id);
  if (countError) return { kind: "error", error: countError, step: "group_invite_uses" };
  if (inviteStatus(row, count ?? 0, new Date()) !== "active") return { kind: "invalid" };

  const group = row.groups as unknown as { name: string } | null;
  const org = row.organizations as unknown as { name: string; branding: unknown } | null;
  if (!group || !org) return { kind: "invalid" };
  return {
    kind: "live",
    invite: {
      id: row.id,
      orgId: row.org_id,
      groupId: row.group_id,
      groupName: group.name,
      orgName: orgDisplayName(org.branding, org.name),
      asksFirst: row.requires_approval === true,
    },
  };
}

/** Which step a signed-in viewer of a live group invite sees. */
export type GroupInviteViewer = "different_account" | "member" | "can_join";

/**
 * Decided from the viewer's own profile and group_members rows, read on the
 * request client by the caller, so the join page and the preview agree.
 */
export function groupInviteViewer(
  invite: LiveGroupInvite,
  profile: { org_id: string; role: string } | null,
  membership: { id: string } | null,
): GroupInviteViewer {
  if (!profile || profile.role === "pending" || profile.org_id !== invite.orgId) return "different_account";
  return membership ? "member" : "can_join";
}
