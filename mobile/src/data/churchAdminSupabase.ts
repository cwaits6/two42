// Church admin's Requests and Members, each read and write the one the web's admin pages make, as
// the signed-in member, so row-level security and the web routes' own church admin checks decide.
// A filtered update that the policies or a race narrow to nothing reports success with no rows,
// so every write selects what it touched and treats none as a refusal. The messages are the web's.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";
import type { FamilySide, WaitingFamilyRequest } from "@/shared/familyLinks";
import { fetchAll } from "@/shared/fetchAll";
import { groupCreationErrorMessage } from "@/shared/groupCreation";
import type { InvitePersonErrors, InvitePersonInput } from "@/shared/inviteForm";
import type { NameParts } from "@/shared/names";
import { toUserRole } from "@/shared/roles";
import { totalWaiting } from "@/shared/requestsWaiting";

import { ReadError, type WriteResult } from "./backend";
import type {
  AccessRequest,
  ChurchAdminBackend,
  ChurchGroupRequest,
  ChurchJoinRequest,
  ChurchMember,
  ChurchMemberDetail,
  ChurchPeople,
  ChurchRequests,
  HouseholdChoice,
  InviteSent,
  MemberSave,
  MemberSaved,
  SamePerson,
} from "./churchAdminBackend";
import { deleteMember, memberDeletionReview } from "./churchAdminDeletion";
import { addGroupLeader, readChurchGroup, readChurchGroups, readLeaderRoster, removeGroupLeader } from "./churchAdminGroups";
import { invitedNotSignedUp } from "./churchAdminRows";
import { callWeb, field, type WebAnswer } from "./householdWrites";
import type { JoinRequest, ReviewResult } from "./peopleBackend";
import { PROFILE_COLUMNS } from "./profileColumns";
import type { OwnProfile, UserRole, Viewer } from "./types";

const REQUESTS = "/profile/admin/requests";
const MEMBERS = "/profile/admin/members";
const MEMBER = "/profile/admin/members/[id]";
const INVITE = "/profile/admin/invite";

export const ALREADY_REVIEWED = "This request was already reviewed.";
export const REQUEST_CHANGED = "This request changed since the list loaded. Check it again, then approve.";
// Raised by the profiles trigger when a change would leave the church with no church admin.
const LAST_CHURCH_ADMIN = "CA001";
export const LAST_CHURCH_ADMIN_MESSAGE = "Couldn't change this role. A church needs at least one church admin.";
const EMAIL_IN_USE = "NA003";
export const EMAIL_IN_USE_MESSAGE = "Someone in this church already uses that email.";
const GROUP_REQUEST_GONE = "GC004";
const INVITE_FAILED = "Couldn't send the invite. Try again.";

const REQUEST_TABLES = { access: "access_requests", group: "group_requests", join: "group_join_requests" } as const;

const GROUP_REQUEST_SELECT =
  "id, name, description, created_at, requester:profiles!group_requests_requested_by_fkey(first_name, last_name, preferred_name, suffix)";

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }));
}

const refused = (message: string, gone = false): ReviewResult => ({ ok: false, message, gone });

/** The church's requests waiting on a church admin, as the web's menu counts them. */
export async function readRequestsWaiting(client: SupabaseClient, viewer: Viewer): Promise<number | null> {
  const count = async (kind: keyof typeof REQUEST_TABLES): Promise<number | null> => {
    const { count, error } = await client
      .from(REQUEST_TABLES[kind])
      .select("id", { count: "exact", head: true })
      .eq("org_id", viewer.orgId)
      .eq("status", "pending");
    // A HEAD response has no body, so a failure may carry no error: the missing count is the sure sign.
    if (error || typeof count !== "number") {
      logWarn("Request count failed", error ?? undefined, { route: REQUESTS, step: REQUEST_TABLES[kind] });
      return null;
    }
    return count;
  };
  const countFamily = async (): Promise<number | null> => {
    const { data, error } = await client.rpc("admin_family_requests_count");
    if (error || typeof data !== "number") {
      logWarn("Request count failed", error ?? undefined, { route: REQUESTS, step: "admin_family_requests_count" });
      return null;
    }
    return data;
  };
  const [access, group, join, family] = await Promise.all([count("access"), count("group"), count("join"), countFamily()]);
  return totalWaiting({ access, group, join, family });
}

type FamilyRequestRow = { id: string; created_at: string; asked_is: FamilySide } & Record<
  `${"asker" | "asked"}_${"first_name" | "last_name" | "preferred_name" | "suffix"}`,
  string | null
>;

const waitingFamilyRequest = (r: FamilyRequestRow): WaitingFamilyRequest => ({
  id: r.id,
  created_at: r.created_at,
  asked_is: r.asked_is,
  asker: {
    first_name: r.asker_first_name,
    last_name: r.asker_last_name,
    preferred_name: r.asker_preferred_name,
    suffix: r.asker_suffix,
  },
  asked: {
    first_name: r.asked_first_name,
    last_name: r.asked_last_name,
    preferred_name: r.asked_preferred_name,
    suffix: r.asked_suffix,
  },
});

/** A many-to-one embed through a composite key may come back as an array. */
function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/**
 * Every pending join request in the church's groups, or the reference of the failure when any
 * group's read fails, so the list is never quietly short.
 */
async function readJoinQueue(client: SupabaseClient, groups: { id: string; name: string }[]): Promise<ChurchJoinRequest[] | string> {
  const perGroup = await Promise.all(
    groups.map(async (group) => {
      const { data, error } = await client.rpc("pending_group_join_requests", { _group_id: group.id });
      if (error) return logError("Join requests read failed", error, { route: REQUESTS, step: "pending_group_join_requests" });
      return ((data ?? []) as JoinRequest[]).map((row) => ({ ...row, group }));
    }),
  );
  const failed = perGroup.find((rows) => typeof rows === "string");
  return typeof failed === "string" ? failed : perGroup.flatMap((rows) => (typeof rows === "string" ? [] : rows));
}

export async function readChurchRequests(client: SupabaseClient, viewer: Viewer): Promise<ChurchRequests> {
  const [access, group, groups, family, waiting] = await Promise.all([
    client
      .from("access_requests")
      .select("id, name, email, message, created_at, group_id")
      .eq("org_id", viewer.orgId)
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
    client
      .from("group_requests")
      .select(GROUP_REQUEST_SELECT)
      .eq("org_id", viewer.orgId)
      .eq("status", "pending")
      .order("created_at", { ascending: true }),
    client.from("groups").select("id, name").eq("org_id", viewer.orgId).order("name", { ascending: true }),
    client.rpc("admin_family_requests_waiting"),
    readRequestsWaiting(client, viewer),
  ]);
  const failed: ChurchRequests["failed"] = {};
  if (access.error) failed.access = logError("Access requests read failed", access.error, { route: REQUESTS, step: "access_requests" });
  if (group.error) failed.group = logError("Group requests read failed", group.error, { route: REQUESTS, step: "group_requests" });
  if (family.error) failed.family = logError("Family requests read failed", family.error, { route: REQUESTS, step: "admin_family_requests_waiting" });
  // Without the groups there is nothing to read, and an empty queue would misreport the failure.
  if (groups.error) failed.join = logError("Groups read failed", groups.error, { route: REQUESTS, step: "groups" });
  const join = groups.error ? null : await readJoinQueue(client, (groups.data ?? []) as { id: string; name: string }[]);
  if (typeof join === "string") failed.join = join;
  type GroupRow = Omit<ChurchGroupRequest, "requester"> & { requester: NameParts | NameParts[] | null };
  return {
    access: access.error ? null : ((access.data ?? []) as AccessRequest[]),
    group: group.error
      ? null
      : ((group.data ?? []) as GroupRow[]).map((row) => ({ ...row, requester: one(row.requester) })),
    join: typeof join === "string" ? null : join,
    family: family.error ? null : ((family.data ?? []) as FamilyRequestRow[]).map(waitingFamilyRequest),
    waiting,
    failed,
  };
}

/** Approves through the web route, which emails the invite. Success is only its own answer; a sign-in page is a failure. */
export async function approveAccessRequest(client: SupabaseClient, request: AccessRequest): Promise<ReviewResult> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/admin/approve", {
      method: "POST",
      body: JSON.stringify({ email: request.email, name: request.name, id: request.id, groupId: request.group_id ?? null }),
    });
  } catch {
    return refused(NETWORK_ERROR);
  }
  if (answer === "signedOut") return refused(failureMessage("approve the request", 401));
  if (answer.status === 200 && field(answer.body, "success") === true) return { ok: true };
  if (answer.status === 404) return refused(ALREADY_REVIEWED, true);
  // A newer invite link moved the request to another group after the list was read.
  if (answer.status === 409) return { ok: false, message: REQUEST_CHANGED, gone: false, changed: true };
  logWarn("Access request approval refused", undefined, { route: REQUESTS, step: "approve", ids: { status: answer.status } });
  return refused(failureMessage("approve the request", answer.status === 200 ? undefined : answer.status));
}

async function decline(
  client: SupabaseClient,
  viewer: Viewer,
  table: "access_requests" | "group_requests",
  status: "denied" | "declined",
  requestId: string,
): Promise<ReviewResult> {
  // The status predicate turns a decline that lost the race to another admin's review into zero rows.
  const { data, error } = await client
    .from(table)
    .update({ status, reviewed_by: viewer.userId, reviewed_at: new Date().toISOString() })
    .eq("org_id", viewer.orgId)
    .eq("id", requestId)
    .eq("status", "pending")
    .select("id");
  if (error) {
    logError("Request decline failed", error, { route: REQUESTS, step: table });
    return refused(failureMessage("decline the request"));
  }
  if (!data?.length) return refused(ALREADY_REVIEWED, true);
  return { ok: true };
}

export async function approveGroupRequest(client: SupabaseClient, requestId: string): Promise<ReviewResult> {
  const { error } = await client.rpc("group_request_approve", { _request_id: requestId });
  if (!error) return { ok: true };
  const gone = error.code === GROUP_REQUEST_GONE;
  if (!gone) logError("Group request approval failed", error, { route: REQUESTS, step: "group_request_approve" });
  return refused(groupCreationErrorMessage(error.code), gone);
}

type MemberRow = Omit<ChurchMember, "email" | "role"> & { role: string };

/** Everyone in the church with the address only a church admin reads, and the invites not yet used. */
export async function readChurchPeople(client: SupabaseClient, viewer: Viewer): Promise<ChurchPeople> {
  const [members, emails, invites] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, role, has_login")
        .eq("org_id", viewer.orgId)
        .order("last_name", { ascending: true })
        .order("first_name", { ascending: true })
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) => client.rpc("admin_member_emails").order("profile_id").range(from, to)),
    // Sign-up clears only the token, and a failed setup email clears the expiry too and leaves no
    // account, so an approved request is still waiting unless its token is used. Filtered here so
    // no token reaches the phone.
    client
      .from("access_requests")
      .select("id, name, email")
      .eq("org_id", viewer.orgId)
      .eq("status", "approved")
      .or("signup_token.not.is.null,token_expires_at.is.null")
      .order("created_at", { ascending: false }),
  ]);
  if (members.error) fail("Members read failed", members.error, MEMBERS, "profiles");
  if (emails.error) fail("Member emails read failed", emails.error, MEMBERS, "admin_member_emails");
  if (invites.error) fail("Invites read failed", invites.error, MEMBERS, "access_requests");
  const emailById = new Map(
    ((emails.data ?? []) as { profile_id: string; email: string | null }[]).map((row) => [row.profile_id, row.email]),
  );
  const people = ((members.data ?? []) as MemberRow[]).map((m) => ({
    ...m,
    email: emailById.get(m.id) ?? null,
    role: toUserRole(m.role),
  }));
  return { members: people, invited: invitedNotSignedUp((invites.data ?? []) as AccessRequest[], people) };
}

export async function readChurchMember(client: SupabaseClient, viewer: Viewer, memberId: string): Promise<ChurchMemberDetail | null> {
  const [person, address, admins] = await Promise.all([
    client.from("profiles").select(`${PROFILE_COLUMNS}, has_login`).eq("org_id", viewer.orgId).eq("id", memberId).maybeSingle(),
    client.rpc("admin_member_emails").eq("profile_id", memberId).maybeSingle(),
    client.from("profiles").select("id", { count: "exact", head: true }).eq("org_id", viewer.orgId).eq("role", "admin"),
  ]);
  // The form saves its Email field and household as they open, so it must not open blank over a failed read.
  if (person.error) fail("Member read failed", person.error, MEMBER, "profiles");
  if (address.error) fail("Member email read failed", address.error, MEMBER, "admin_member_emails");
  if (!person.data) return null;
  if (admins.error || typeof admins.count !== "number") {
    logWarn("Church admin count failed", admins.error ?? undefined, { route: MEMBER, step: "profiles" });
  }
  const { has_login, role, ...profile } = person.data as unknown as OwnProfile & { has_login: boolean; role: string };
  let household: ChurchMemberDetail["household"] = null;
  if (profile.family_id) {
    const { data, error } = await client
      .from("family_units")
      .select("address_line1, city")
      .eq("org_id", viewer.orgId)
      .eq("id", profile.family_id)
      .maybeSingle();
    if (error) fail("Member household read failed", error, MEMBER, "family_units");
    household = (data as ChurchMemberDetail["household"]) ?? null;
  }
  return {
    profile: profile as OwnProfile,
    role: toUserRole(role),
    email: (address.data as { email: string | null } | null)?.email ?? null,
    hasLogin: has_login,
    adminCount: typeof admins.count === "number" ? admins.count : 1,
    household,
  };
}

export async function readChurchHouseholds(client: SupabaseClient, viewer: Viewer): Promise<HouseholdChoice[]> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .from("family_units")
      .select("id, family_name")
      .eq("org_id", viewer.orgId)
      .order("family_name", { ascending: true })
      .order("id")
      .range(from, to),
  );
  if (error) fail("Households read failed", error, MEMBERS, "family_units");
  return (data ?? []) as HouseholdChoice[];
}

/** The households where someone other than `exceptMemberId`, with an account, is Primary. */
export async function readHouseholdsWithPrimary(client: SupabaseClient, viewer: Viewer, exceptMemberId: string): Promise<string[]> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .from("profiles")
      .select("family_id")
      .eq("org_id", viewer.orgId)
      .eq("relationship", "primary")
      .eq("has_login", true)
      .not("family_id", "is", null)
      .neq("id", exceptMemberId)
      .order("id")
      .range(from, to),
  );
  if (error) fail("Household primaries read failed", error, MEMBER, "profiles");
  return ((data ?? []) as { family_id: string }[]).map((p) => p.family_id);
}

export async function setChurchRole(client: SupabaseClient, viewer: Viewer, memberId: string, role: UserRole): Promise<WriteResult> {
  const { data, error } = await client
    .from("profiles")
    .update({ role })
    .eq("org_id", viewer.orgId)
    .eq("id", memberId)
    .select("id");
  if (error?.code === LAST_CHURCH_ADMIN) return { ok: false, message: LAST_CHURCH_ADMIN_MESSAGE, changed: true };
  if (error || !data?.length) {
    logError("Role change failed", error ?? { code: "no_rows" }, { route: MEMBER, step: "profiles" });
    return { ok: false, message: failureMessage("change this role") };
  }
  return { ok: true };
}

export async function saveChurchMember(
  client: SupabaseClient,
  viewer: Viewer,
  memberId: string,
  save: MemberSave,
  same?: SamePerson,
): Promise<MemberSaved> {
  // Putting someone in a household as a person it lists may be all there is to save.
  if (Object.keys(save).length > 0 || !same) {
    const { data, error } = await client
      .from("profiles")
      .update(save)
      .eq("org_id", viewer.orgId)
      .eq("id", memberId)
      .select("id");
    if (error?.code === EMAIL_IN_USE) return { ok: false, message: EMAIL_IN_USE_MESSAGE, field: "email" };
    if (error || !data?.length) {
      logError("Member save failed", error ?? { code: "no_rows" }, { route: MEMBER, step: "profiles" });
      return { ok: false, message: failureMessage("save the profile") };
    }
  }
  if (same) {
    const { error } = await client.rpc("place_member_as_listing", {
      _member_id: memberId,
      _listing_id: same.listingId,
      _household_id: same.householdId,
      _relationship: same.relationship,
    });
    if (error) {
      logError("Member household save failed", error, { route: MEMBER, step: "place_member_as_listing" });
      return { ok: false, message: failureMessage("save the profile") };
    }
  }
  return { ok: true };
}

const INVITE_FIELDS = ["email", "firstName", "lastName", "householdId", "relationship"] as const;

/** Only the field messages the form knows, and only as text. */
function fieldErrors(body: unknown): InvitePersonErrors | null {
  const raw = field(body, "fieldErrors");
  if (!raw || typeof raw !== "object") return null;
  const found: InvitePersonErrors = {};
  for (const key of INVITE_FIELDS) {
    const message = (raw as Record<string, unknown>)[key];
    if (typeof message === "string") found[key] = message;
  }
  return Object.keys(found).length ? found : null;
}

export async function invitePerson(client: SupabaseClient, input: InvitePersonInput): Promise<InviteSent> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/admin/members/invite", { method: "POST", body: JSON.stringify(input) });
  } catch {
    return { ok: false, message: NETWORK_ERROR };
  }
  if (answer === "signedOut") return { ok: false, message: failureMessage("send the invite", 401) };
  if (answer.status === 200 && field(answer.body, "sent") === true) return { ok: true };
  const errors = fieldErrors(answer.body);
  if (errors) return { ok: false, message: null, fieldErrors: errors };
  logWarn("Invite refused", undefined, { route: INVITE, step: "invite", ids: { status: answer.status } });
  return { ok: false, message: answer.status === 401 || answer.status === 403 ? failureMessage("send the invite", answer.status) : INVITE_FAILED };
}

export function createSupabaseChurchAdmin(client: SupabaseClient): ChurchAdminBackend {
  return {
    churchRequestsWaiting: (viewer) => readRequestsWaiting(client, viewer),
    churchRequests: (viewer) => readChurchRequests(client, viewer),
    approveAccessRequest: (request) => approveAccessRequest(client, request),
    declineAccessRequest: (viewer, requestId) => decline(client, viewer, "access_requests", "denied", requestId),
    approveGroupRequest: (requestId) => approveGroupRequest(client, requestId),
    declineGroupRequest: (viewer, requestId) => decline(client, viewer, "group_requests", "declined", requestId),
    churchPeople: (viewer) => readChurchPeople(client, viewer),
    churchMember: (viewer, memberId) => readChurchMember(client, viewer, memberId),
    churchHouseholds: (viewer) => readChurchHouseholds(client, viewer),
    householdsWithPrimary: (viewer, exceptMemberId) => readHouseholdsWithPrimary(client, viewer, exceptMemberId),
    setChurchRole: (viewer, memberId, role) => setChurchRole(client, viewer, memberId, role),
    saveChurchMember: (viewer, memberId, save, same) => saveChurchMember(client, viewer, memberId, save, same),
    invitePerson: (input) => invitePerson(client, input),
    churchGroups: (viewer) => readChurchGroups(client, viewer),
    churchGroup: (viewer, groupId) => readChurchGroup(client, viewer, groupId),
    groupLeaderRoster: (viewer, groupId) => readLeaderRoster(client, viewer, groupId),
    addGroupLeader: (viewer, groupId, profileId, inGroup) => addGroupLeader(client, viewer, groupId, profileId, inGroup),
    removeGroupLeader: (viewer, groupId, profileId) => removeGroupLeader(client, viewer, groupId, profileId),
    memberDeletionReview: (memberId) => memberDeletionReview(client, memberId),
    deleteMember: (memberId) => deleteMember(client, memberId),
  };
}
