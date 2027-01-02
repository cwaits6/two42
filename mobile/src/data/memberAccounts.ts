import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { fetchAll } from "@/shared/fetchAll";
import { KNOWN_FAILURES, type LinkAccountCandidate } from "@/shared/linkToAccount";
import { REFUSALS, type MemberInviteResult } from "@/shared/memberInvite";
import { displayName, type NameParts } from "@/shared/names";
import { STORED_MEMBER_ROLES } from "@/shared/roles";

import { ReadError, type WriteResult } from "./backend";
import { callWeb, field, type WebAnswer } from "./householdWrites";
import type { Viewer } from "./types";

const DIRECTORY = "/g/[groupId]/directory";
const MEMBER = "/profile/admin/members/[id]";
const INVITE = "/api/groups/[groupId]/members/[profileId]/invite";
const LINK = "/api/groups/[groupId]/members/[profileId]/link";

export type MemberGroup = { id: string; name: string };

/**
 * Giving a member without an account one: inviting them to set it up, or asking someone who has
 * one to take over their entry. Both emails are the web app's, sent by its own routes. Reads throw
 * ReadError when they couldn't be made.
 */
export type MemberAccountsBackend = {
  /** The group's members without an account the viewer may invite or link. */
  convertibleMembers(groupId: string): Promise<string[]>;
  /** The address is saved on the member before the email goes, so a refused invite may still have changed it. */
  inviteMember(groupId: string, profileId: string, email: string): Promise<MemberInviteResult>;
  requestLink(groupId: string, profileId: string, accountId: string): Promise<WriteResult>;
  /** The groups a member is in, for a church admin, by name. */
  memberGroups(viewer: Viewer, memberId: string): Promise<MemberGroup[]>;
  /** Every approved account in the church, for a church admin. */
  churchAccounts(viewer: Viewer): Promise<LinkAccountCandidate[]>;
};

export function createSupabaseMemberAccounts(client: SupabaseClient): MemberAccountsBackend {
  /** The route's answer, or null when none came. */
  async function post(route: string, path: string, body: Record<string, string>): Promise<Exclude<WebAnswer, "signedOut"> | null> {
    try {
      const answer = await callWeb(client, path, { method: "POST", body: JSON.stringify(body) });
      const given = answer === "signedOut" ? { status: 401, body: null } : answer;
      if (!isSent(given)) logWarn("Member account request refused", undefined, { route, ids: { status: given.status } });
      return given;
    } catch (error) {
      logWarn("Member account request unanswered", error, { route });
      return null;
    }
  }
  // The sign-in page answers 200 too, so only the route's own words count as sent.
  const isSent = (answer: { status: number; body: unknown }) => answer.status === 200 && field(answer.body, "sent") === true;
  const pathFor = (groupId: string, profileId: string, action: "invite" | "link") =>
    `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(profileId)}/${action}`;

  return {
    async convertibleMembers(groupId) {
      const step = "member_without_account_convertible";
      const { data, error } = await client.rpc(step, { _group_id: groupId });
      if (error) throw new ReadError(logError("Convertible members read failed", error, { route: DIRECTORY, step }));
      return (data ?? []) as string[];
    },

    async inviteMember(groupId, profileId, email) {
      const answer = await post(INVITE, pathFor(groupId, profileId, "invite"), { email });
      if (!answer) return { sent: false, error: failureMessage("send the invite", "network") };
      if (isSent(answer)) return { sent: true };
      const error = field(answer.body, "error");
      return {
        sent: false,
        error: typeof error === "string" && REFUSALS.has(error) ? error : failureMessage("send the invite", answer.status),
        ...(field(answer.body, "field") === "email" ? { field: "email" as const } : {}),
      };
    },

    async requestLink(groupId, profileId, accountId) {
      const answer = await post(LINK, pathFor(groupId, profileId, "link"), { accountId });
      if (!answer) return { ok: false, message: failureMessage("send the request", "network") };
      if (isSent(answer)) return { ok: true };
      return { ok: false, message: failureMessage("send the request", answer.status, KNOWN_FAILURES) };
    },

    async memberGroups(viewer, memberId) {
      const { data, error } = await client
        .from("group_members")
        .select("group:groups!inner(id, name)")
        .eq("org_id", viewer.orgId)
        .eq("profile_id", memberId);
      if (error) throw new ReadError(logError("Member groups read failed", error, { route: MEMBER, step: "group_members" }));
      return ((data ?? []) as unknown as { group: MemberGroup }[]).map((row) => row.group).sort((a, b) => a.name.localeCompare(b.name));
    },

    async churchAccounts(viewer) {
      const { data, error } = await fetchAll((from, to) =>
        client
          .from("profiles")
          .select("id, first_name, last_name, preferred_name")
          .eq("org_id", viewer.orgId)
          .eq("has_login", true)
          .in("role", [...STORED_MEMBER_ROLES])
          .order("last_name")
          .order("first_name")
          .order("id")
          .range(from, to),
      );
      if (error) throw new ReadError(logError("Church accounts read failed", error, { route: MEMBER, step: "profiles" }));
      return ((data ?? []) as (NameParts & { id: string })[]).map((row) => ({ id: row.id, name: displayName(row) }));
    },
  };
}
