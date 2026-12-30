// The writes behind a leader's people pages, each the one the web app makes: the same RPC, table
// write or web route, as the signed-in member. A filtered update or delete that row-level security
// narrows to nothing reports success, so each selects what it touched and treats none as a refusal.
// The refusal messages are the web's words.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { expiresAtFromPreset, maxUsesFromPreset, type ExpiryPreset, type UsePreset } from "@/shared/invites";
import { failureMessage } from "@/shared/errorCopy";
import { reviewErrorMessage } from "@/shared/joining";
import { labelFormErrors } from "@/shared/labelForm";
import { DUPLICATE_NAME, UNIQUE_VIOLATION } from "@/shared/labelsCopy";
import { LAST_LEADER, LAST_LEADER_MESSAGE } from "@/shared/lastLeader";
import {
  INVITE_DECLINED,
  INVITE_ELSEWHERE,
  INVITE_HAS_ACCOUNT,
  INVITE_IN_USE,
  INVITE_NOT_SENT,
  INVITE_SETTING_UP,
  type MemberAccountResponse,
} from "@/shared/memberAccountResponse";
import { memberSinceRefusal, type MemberSince } from "@/shared/memberSince";
import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";
import { normalizePhone } from "@/shared/sanitize";
import type { AddMemberWithoutAccountResponse } from "@/shared/withoutAccountResponse";

import type { WriteResult } from "./backend";
import { callWeb, type WebAnswer } from "./householdWrites";
import type {
  InviteAdded,
  InviteLink,
  InviteRevoked,
  LabelSaved,
  LabelsSet,
  MemberRole,
  MemberSinceSaved,
  NewPersonReviewed,
  ReviewResult,
  WithoutAccountAdded,
} from "./peopleBackend";
import type { Viewer } from "./types";

const EMAIL_IN_USE = "NA003";
const INVALID_VALUES = "NA004";
// The address is held by an account setup that is under way.
const SETTING_UP = "MA007";
const NO_LONGER_PENDING = "GJ004";

const refused = (message: string): { ok: false; message: string } => ({ ok: false, message });

/** Approves or declines through the RPC the web calls. It notifies no one, on the web or here. */
export async function reviewJoinRequest(client: SupabaseClient, requestId: string, approve: boolean): Promise<ReviewResult> {
  const { error } = await client.rpc("review_group_join_request", { _request_id: requestId, _approve: approve });
  if (!error) return { ok: true };
  const code = error?.code;
  if (code !== NO_LONGER_PENDING) {
    logError("Join request review failed", error, { route: "/g/[groupId]/settings/requests", step: "review_group_join_request" });
  }
  return { ok: false, message: reviewErrorMessage(code), gone: code === NO_LONGER_PENDING };
}

export async function addInviteLink(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  expiry: ExpiryPreset,
  uses: UsePreset,
  askFirst: boolean,
  now: Date = new Date(),
): Promise<InviteAdded> {
  const { data, error } = await client
    .from("group_invites")
    .insert({
      group_id: groupId,
      created_by: viewer.userId,
      expires_at: expiresAtFromPreset(expiry, now),
      max_uses: maxUsesFromPreset(uses),
      requires_approval: askFirst,
    })
    .select("id, token, created_at, expires_at, max_uses, revoked_at, requires_approval")
    .single();
  if (error || !data) {
    logError("Invite link add failed", error ?? "no row", { route: "/g/[groupId]/settings/invites", step: "group_invites" });
    return refused("Couldn't add the link. Try again.");
  }
  const invite = data as Omit<InviteLink, "uses" | "creator">;
  return { ok: true, invite: { ...invite, uses: 0, creator: null } };
}

/** Turns asking first on or off for a live link; a link revoked meanwhile updates no row. */
export async function setInviteAskFirst(
  client: SupabaseClient,
  groupId: string,
  inviteId: string,
  askFirst: boolean,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("group_invites")
    .update({ requires_approval: askFirst })
    .eq("id", inviteId)
    .eq("group_id", groupId)
    .is("revoked_at", null)
    .select("id");
  if (error || !data || data.length === 0) {
    if (error) logError("Invite approval change failed", error, { route: "/g/[groupId]/settings/invites", step: "group_invites" });
    return refused("Couldn't change the link. Try again.");
  }
  return { ok: true };
}

/** Decides a new person's request through the web route, which mails the setup link on approval. */
export async function reviewNewPersonRequest(
  client: SupabaseClient,
  groupId: string,
  requestId: string,
  approve: boolean,
): Promise<NewPersonReviewed> {
  const fallback = reviewErrorMessage(undefined);
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/groups/${encodeURIComponent(groupId)}/requests/${encodeURIComponent(requestId)}`, {
      method: "POST",
      body: JSON.stringify({ approve }),
    });
  } catch (error) {
    logWarn("New person review failed", error, { route: "/g/[groupId]/settings/requests", step: "review" });
    return { ok: false, message: fallback, gone: false };
  }
  if (answer === "signedOut") return { ok: false, message: "Sign in again to update the request.", gone: false };
  const body = answer.body as { outcome?: unknown; error?: unknown } | null;
  const outcome = body?.outcome;
  if (answer.status === 200 && (outcome === "signup_sent" || outcome === "church_admin" || outcome === "declined")) {
    return { ok: true, outcome };
  }
  if (answer.status !== 404) {
    logWarn("New person review refused", undefined, { route: "/g/[groupId]/settings/requests", step: "review", ids: { status: answer.status } });
  }
  return {
    ok: false,
    message: typeof body?.error === "string" ? body.error : fallback,
    gone: answer.status === 404,
  };
}

/** Revokes through the web route, which also stops account setup links the link handed out and hasn't seen used. */
export async function revokeInviteLink(client: SupabaseClient, inviteId: string): Promise<InviteRevoked> {
  const message = "Couldn't revoke the link. Try again.";
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/group-invites/${encodeURIComponent(inviteId)}/revoke`, { method: "POST" });
  } catch (error) {
    logWarn("Invite link revoke failed", error, { route: "/g/[groupId]/settings/invites", step: "revoke" });
    return refused(message);
  }
  if (answer === "signedOut") return refused("Sign in again to revoke the link.");
  const revokedAt = (answer.body as { revoked_at?: unknown } | null)?.revoked_at;
  if (answer.status !== 200 || typeof revokedAt !== "string") {
    logWarn("Invite link revoke refused", undefined, { route: "/g/[groupId]/settings/invites", step: "revoke", ids: { status: answer.status } });
    return refused(message);
  }
  return { ok: true, revokedAt };
}

function labelInvalid(name: string, color: string | null): LabelSaved | null {
  const errors = labelFormErrors({ name, color });
  if (errors.name) return { ok: false, field: "name", message: errors.name };
  if (errors.color) return refused(errors.color);
  return null;
}

export async function addLabel(client: SupabaseClient, groupId: string, name: string, color: string | null): Promise<LabelSaved> {
  const invalid = labelInvalid(name, color);
  if (invalid) return invalid;
  const { error } = await client.from("group_labels").insert({ group_id: groupId, name: name.trim(), color });
  if (error?.code === UNIQUE_VIOLATION) return { ok: false, field: "name", message: DUPLICATE_NAME };
  if (error) {
    logError("Label add failed", error, { route: "/g/[groupId]/settings/labels", step: "group_labels" });
    return refused("Couldn't add the label. Try again.");
  }
  return { ok: true };
}

export async function saveLabel(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  labelId: string,
  name: string,
  color: string | null,
): Promise<LabelSaved> {
  const invalid = labelInvalid(name, color);
  if (invalid) return invalid;
  const { data, error } = await client
    .from("group_labels")
    .update({ name: name.trim(), color })
    .eq("org_id", viewer.orgId)
    .eq("id", labelId)
    .eq("group_id", groupId)
    .select("id");
  if (error?.code === UNIQUE_VIOLATION) return { ok: false, field: "name", message: DUPLICATE_NAME };
  if (error || !(data as unknown[] | null)?.length) {
    logError("Label save failed", error ?? "no row", { route: "/g/[groupId]/settings/labels", step: "group_labels" });
    return refused("Couldn't save the label. Try again.");
  }
  return { ok: true };
}

export async function deleteLabel(client: SupabaseClient, viewer: Viewer, groupId: string, labelId: string): Promise<WriteResult> {
  const { data, error } = await client
    .from("group_labels")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("id", labelId)
    .eq("group_id", groupId)
    .select("id");
  if (error || !(data as unknown[] | null)?.length) {
    logError("Label delete failed", error ?? "no row", { route: "/g/[groupId]/settings/labels", step: "group_labels" });
    return refused("Couldn't delete the label. Try again.");
  }
  return { ok: true };
}

export async function addGroupMember(client: SupabaseClient, viewer: Viewer, groupId: string, profileId: string): Promise<WriteResult> {
  const { error } = await client
    .from("group_members")
    .insert({ group_id: groupId, profile_id: profileId, role: "member", added_by: viewer.userId });
  if (!error) return { ok: true };
  if (error?.code === UNIQUE_VIOLATION) return refused("Already in this group.");
  logError("Member add failed", error, { route: "/g/[groupId]/directory", step: "group_members" });
  return refused("Could not add this member.");
}

/** Adds a member who doesn't use two42 through the web route, which makes the person they are. */
export async function addMemberWithoutAccount(client: SupabaseClient, groupId: string, draft: WithoutAccountDraft): Promise<WithoutAccountAdded> {
  const notAdded = { added: false, errors: { firstName: "Could not add this member." } };
  // The route makes a new person on every call, so an add that may have landed must not be retried blind.
  const unknown = { added: false, unknown: true as const, errors: null };
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/groups/${encodeURIComponent(groupId)}/members/without-account`, {
      method: "POST",
      body: JSON.stringify(draft),
    });
  } catch (error) {
    logWarn("Member without an account add unanswered", error, { route: "/g/[groupId]/directory", step: "without_account" });
    return unknown;
  }
  if (answer === "signedOut") return notAdded;
  const body = (answer.body ?? {}) as AddMemberWithoutAccountResponse;
  if (answer.status >= 500 && typeof body.error !== "string") {
    logWarn("Member without an account add unanswered", undefined, { route: "/g/[groupId]/directory", step: "without_account", ids: { status: answer.status } });
    return unknown;
  }
  const added = answer.status === 200 && typeof body.id === "string" && body.id !== "";
  if (!added && answer.status >= 500) {
    logWarn("Member without an account add refused", undefined, { route: "/g/[groupId]/directory", step: "without_account", ids: { status: answer.status } });
  }
  const message = typeof body.error === "string" ? body.error : added ? null : "Could not add this member.";
  return { added, ...(added ? { id: body.id } : {}), errors: message ? { [body.field ?? "firstName"]: message } : null };
}

// The invite route's answers that are shown as sent; anything else it says is replaced with fixed copy.
const INVITE_REFUSALS = new Set([
  "Enter a valid email address.",
  INVITE_HAS_ACCOUNT,
  INVITE_DECLINED,
  INVITE_IN_USE,
  INVITE_NOT_SENT,
  INVITE_ELSEWHERE,
  INVITE_SETTING_UP,
]);

/** Sends a member without an account the email that sets up their account. The address is never logged. */
export async function inviteMemberWithoutAccount(
  client: SupabaseClient,
  groupId: string,
  profileId: string,
  email: string,
): Promise<WriteResult> {
  const action = "send the invite";
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(profileId)}/invite`, {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  } catch (error) {
    logWarn("Member invite unanswered", error, { route: "/g/[groupId]/directory", step: "invite" });
    return refused(failureMessage(action, "network"));
  }
  if (answer === "signedOut") return refused(failureMessage(action, 401));
  const body = (answer.body ?? {}) as MemberAccountResponse;
  if (answer.status === 200 && body.sent === true) return { ok: true };
  logWarn("Member invite refused", undefined, { route: "/g/[groupId]/directory", step: "invite", ids: { status: answer.status } });
  const known = typeof body.error === "string" && INVITE_REFUSALS.has(body.error) ? body.error : null;
  return refused(known ?? failureMessage(action, answer.status));
}

export async function saveMemberWithoutAccount(
  client: SupabaseClient,
  groupId: string,
  profileId: string,
  draft: WithoutAccountDraft,
  nameOnly: boolean,
): Promise<WithoutAccountErrors | null> {
  const fn = nameOnly ? "group_member_without_account_rename" : "group_member_without_account_update";
  const { error } = await client.rpc(fn, {
    _group_id: groupId,
    _profile_id: profileId,
    _first_name: draft.firstName.trim(),
    _last_name: draft.lastName.trim(),
    ...(nameOnly ? {} : { _email: draft.email.trim(), _phone: normalizePhone(draft.phone) ?? "" }),
  });
  if (!error) return null;
  const code = error?.code;
  if (code === EMAIL_IN_USE) return { email: "Someone in this church already uses that email." };
  if (code === INVALID_VALUES) return { firstName: "Check the name and email, then try again." };
  if (code === SETTING_UP) return { email: "They're setting up their account right now. Try again in a few minutes." };
  logError("Member without an account save failed", error, { route: "/g/[groupId]/directory", step: fn });
  return { firstName: "Could not save this member." };
}

export async function setMemberRole(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  membershipId: string,
  role: MemberRole,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("group_members")
    .update({ role })
    .eq("org_id", viewer.orgId)
    .eq("id", membershipId)
    .eq("group_id", groupId)
    .select("id");
  if (error?.code === LAST_LEADER) return refused(LAST_LEADER_MESSAGE);
  if (error || !(data as unknown[] | null)?.length) {
    logError("Member role change failed", error ?? "no row", { route: "/g/[groupId]/directory", step: "group_members" });
    return refused("Could not change the role.");
  }
  return { ok: true };
}

export async function setMemberLabels(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  membershipId: string,
  add: string[],
  remove: string[],
): Promise<LabelsSet> {
  let first: string | null = null;
  const added: string[] = [];
  const removed: string[] = [];
  for (const labelId of add) {
    const { error } = await client
      .from("group_member_labels")
      .upsert(
        { group_id: groupId, group_member_id: membershipId, label_id: labelId, applied_by: viewer.userId },
        { onConflict: "group_member_id,label_id", ignoreDuplicates: true },
      );
    if (error) {
      logError("Label apply failed", error, { route: "/g/[groupId]/directory", step: "group_member_labels" });
      first ??= "Could not apply the label.";
    } else added.push(labelId);
  }
  for (const labelId of remove) {
    const { data, error } = await client
      .from("group_member_labels")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("label_id", labelId)
      .in("group_member_id", [membershipId])
      .select("group_member_id");
    if (error || !(data as unknown[] | null)?.length) {
      logError("Label remove failed", error ?? "no row", { route: "/g/[groupId]/directory", step: "group_member_labels" });
      first ??= "Could not remove the label.";
    } else removed.push(labelId);
  }
  return first ? { ok: false, message: first, added, removed } : { ok: true };
}

/** The ids of a delete travel in its URL, so a large group's go in turns. */
const REMOVE_AT_ONCE = 100;

export async function labelMembers(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  membershipIds: string[],
  labelId: string,
  on: boolean,
): Promise<WriteResult> {
  if (membershipIds.length === 0) return { ok: true };
  const where = { route: "/g/[groupId]/directory", step: "group_member_labels" };
  if (on) {
    const { error } = await client.from("group_member_labels").upsert(
      membershipIds.map((id) => ({ group_id: groupId, group_member_id: id, label_id: labelId, applied_by: viewer.userId })),
      { onConflict: "group_member_id,label_id", ignoreDuplicates: true },
    );
    if (!error) return { ok: true };
    logError("Label apply failed", error, where);
    return refused("Could not apply the label.");
  }
  let removed = 0;
  for (let from = 0; from < membershipIds.length; from += REMOVE_AT_ONCE) {
    const { data, error } = await client
      .from("group_member_labels")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("label_id", labelId)
      .in("group_member_id", membershipIds.slice(from, from + REMOVE_AT_ONCE))
      .select("group_member_id");
    if (error) {
      logError("Label remove failed", error, where);
      return { ...refused("Could not remove the label."), ...(removed > 0 && { changed: true as const }) };
    }
    removed += (data as unknown[] | null)?.length ?? 0;
  }
  if (removed > 0) return { ok: true };
  logError("Label remove failed", "no row", where);
  return refused("Could not remove the label.");
}

export async function removeGroupMember(client: SupabaseClient, viewer: Viewer, groupId: string, membershipId: string): Promise<WriteResult> {
  const { data, error } = await client
    .from("group_members")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("id", membershipId)
    .eq("group_id", groupId)
    .select("id");
  if (error?.code === LAST_LEADER) return refused(LAST_LEADER_MESSAGE);
  if (error || !(data as unknown[] | null)?.length) {
    logError("Member remove failed", error ?? "no row", { route: "/g/[groupId]/directory", step: "group_members" });
    return refused("Could not remove this member.");
  }
  return { ok: true };
}


const NOT_ALLOWED = "42501";

/** Through member_since_save(), which decides who may set whose date and checks it again. */
export async function saveMemberSince(
  client: SupabaseClient,
  groupId: string,
  profileId: string,
  date: MemberSince | null,
): Promise<MemberSinceSaved> {
  const { error } = await client.rpc("member_since_save", {
    _group_id: groupId,
    _profile_id: profileId,
    _year: date?.year ?? null,
    _month: date?.month ?? null,
    _day: date?.day ?? null,
  });
  if (!error) return { ok: true };
  const errors = memberSinceRefusal(error.code);
  if (errors) return { ok: false, message: Object.values(errors)[0] ?? "", errors };
  if (error.code !== NOT_ALLOWED) {
    logError("Member since save failed", error, { route: "/g/[groupId]/directory", step: "member_since_save" });
  }
  return refused("Couldn't save Member since. Try again.");
}
