import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import type { AboutChanges, LeaderChanges, LeaderEdit, LeaderEntry } from "@/shared/aboutChanges";
import { failureMessage } from "@/shared/errorCopy";
import { STORED_MEMBER_ROLES } from "@/shared/roles";
import type { PartRead } from "@/shared/unreadParts";

import { ReadError, unreadParts, type WriteResult } from "./backend";
import { fetchHiddenPeople, fillPeople, fillPerson, hiddenById, inGroup } from "./hiddenPeople";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/about";

/** The profile fields the About page shows for someone on the Leadership list. */
export type AboutPerson = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  title: string | null;
  suffix: string | null;
  avatar_url: string | null;
};

/** One Leadership entry; `person` is null when their profile can't be read. */
export type AboutLeader = LeaderEntry & { person: AboutPerson | null };

export type GroupAbout = {
  /** The stored summary: editor blocks as JSON, or null when none has been saved. */
  summary: string | null;
  /** "Meeting time and place" as the group's leader wrote it. */
  meeting: string | null;
  leaders: AboutLeader[];
} & PartRead;

const PERSON_COLUMNS = "id, first_name, last_name, preferred_name, title, suffix, avatar_url";

export const NOT_A_MEMBER = "Someone on the Leadership list isn't in this group. Remove them, then save again.";
export const ENTRY_REMOVED =
  "Another leader removed someone you edited from the Leadership list. Remove them here too, then save again.";
const SAVE_ACTION = "save the About page";

function fail(what: string, error: unknown, step: string): never {
  throw new ReadError(logError(what, error, { route: ROUTE, step }), error);
}

export async function groupAbout(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<GroupAbout> {
  const [about, group, leaders, hiddenPeople] = await Promise.all([
    client.from("about_page").select("body").eq("org_id", viewer.orgId).eq("group_id", groupId).maybeSingle(),
    client.from("groups").select("description").eq("org_id", viewer.orgId).eq("id", groupId).maybeSingle(),
    client
      .from("class_teachers")
      .select(`profile_id, title, bio, profiles(${PERSON_COLUMNS})`)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("sort_order")
      .order("created_at"),
    fetchHiddenPeople(client),
  ]);
  if (about.error) fail("Group summary read failed", about.error, "about_page");
  if (leaders.error) fail("Group leadership read failed", leaders.error, "class_teachers");
  if (hiddenPeople.error) fail("Group leadership read failed", hiddenPeople.error, "hidden_group_people");
  // The page's own content is the summary and the list; it still shows without this line.
  if (group.error) logWarn("Group meeting details read failed", group.error, { route: ROUTE, step: "groups" });

  const hidden = hiddenById(hiddenPeople.data);
  // The profile's title is a private detail of a hidden person, for whoever can read it too.
  const leader = (id: string, person: AboutPerson | null): AboutPerson | null => {
    const found = fillPerson(person, id, hidden);
    return found && hidden.has(id) ? { ...found, title: null } : found;
  };

  const rows = (leaders.data ?? []) as unknown as {
    profile_id: string;
    title: string | null;
    bio: string | null;
    profiles: AboutPerson | null;
  }[];
  const body = (about.data as { body?: unknown } | null)?.body;
  const meeting = (group.data as { description?: unknown } | null)?.description;
  return {
    summary: typeof body === "string" && body ? body : null,
    meeting: typeof meeting === "string" && meeting.trim() ? meeting : null,
    ...unreadParts([group.error, "meeting"]),
    leaders: rows.map((row) => ({
      profile_id: row.profile_id,
      title: row.title ?? "",
      bio: row.bio ?? "",
      person: leader(row.profile_id, row.profiles),
    })),
  };
}

/** The group's approved members, by last name: the people a leader may list. */
export async function aboutCandidates(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<AboutPerson[]> {
  const [{ data, error }, hidden] = await Promise.all([
    client
      .from("group_members")
      .select("profiles!inner(id, first_name, last_name, preferred_name, suffix, avatar_url, role)")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .in("profiles.role", STORED_MEMBER_ROLES),
    fetchHiddenPeople(client),
  ]);
  if (error) fail("Group members read failed", error, "group_members");
  if (hidden.error) fail("Group members read failed", hidden.error, "hidden_group_people");
  const read = ((data ?? []) as unknown as { profiles: Omit<AboutPerson, "title"> & { role?: string } }[]).map(
    ({ profiles: { role: _role, ...person } }): AboutPerson => ({ ...person, title: null }),
  );
  const here = inGroup(hidden.data, groupId);
  return fillPeople(
    read,
    here.map((p) => p.id),
    hiddenById(here),
  ).sort(
    (a, b) =>
      (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? ""),
  );
}

type Scope = { client: SupabaseClient; orgId: string; groupId: string };

const refused = (message: string): WriteResult => ({ ok: false, message });

function failed(what: string, error: unknown): WriteResult {
  logError("About page save failed", error ?? { code: "no_rows" }, { route: ROUTE, step: what });
  return refused(failureMessage(SAVE_ACTION));
}

async function listedLeaders({ client, orgId, groupId }: Scope): Promise<Set<string> | null> {
  const { data, error } = await client
    .from("class_teachers")
    .select("profile_id")
    .eq("org_id", orgId)
    .eq("group_id", groupId);
  if (error) return null;
  return new Set(((data ?? []) as { profile_id: string }[]).map((row) => row.profile_id));
}

/** Null when the read failed. A hidden member has no profile to read a role from, so they are counted from their own read. */
async function allAreMembers({ client, orgId, groupId }: Scope, profileIds: string[]): Promise<boolean | null> {
  if (profileIds.length === 0) return true;
  const [{ data, error }, hidden] = await Promise.all([
    client
      .from("group_members")
      .select("profile_id, profiles!inner(role)")
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .in("profile_id", profileIds)
      .in("profiles.role", STORED_MEMBER_ROLES),
    fetchHiddenPeople(client),
  ]);
  if (error || hidden.error) return null;
  const members = new Set([
    ...((data ?? []) as { profile_id: string }[]).map((m) => m.profile_id),
    ...inGroup(hidden.data, groupId).map((p) => p.id),
  ]);
  return profileIds.every((id) => members.has(id));
}

/** A blank field on an addition means "nothing entered", not "clear what is saved". */
function filledFields({ profile_id, title, bio }: LeaderEntry): LeaderEdit {
  return { profile_id, ...(title && { title }), ...(bio && { bio }) };
}

/**
 * Touches only the rows and columns this leader changed. An `order` entry another leader has since
 * removed is skipped rather than written back, and someone already listed keeps any field this
 * addition left blank. The insert is the last write: a failure before it leaves the person unlisted,
 * so a retry inserts the fields as they then stand. Returns the failure, or null when it all landed.
 */
async function writeLeaders(
  { client, orgId, groupId }: Scope,
  { added, edited, removed, order }: LeaderChanges,
  listed: Set<string>,
): Promise<WriteResult | null> {
  if (removed.length > 0) {
    const { data, error } = await client
      .from("class_teachers")
      .delete()
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .in("profile_id", removed)
      .select("profile_id");
    if (error) return failed("leadership_removal", error);
    // A retry finds some already gone; a removal row-level security refused is still listed.
    if ((data ?? []).length < removed.length) {
      const now = await listedLeaders({ client, orgId, groupId });
      if (!now) return failed("leadership_read", { code: "read_failed" });
      if (removed.some((id) => now.has(id))) return failed("leadership_removal", null);
    }
  }

  const update = (profileId: string, fields: Omit<LeaderEdit, "profile_id"> | { sort_order: number }) =>
    client
      .from("class_teachers")
      .update(fields)
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .eq("profile_id", profileId)
      .select("id");
  const reordered = (order ?? []).flatMap((id, index) => (listed.has(id) ? [{ id, index }] : []));
  const [fieldResults, orderResults] = await Promise.all([
    Promise.all(
      [...edited, ...added.filter((l) => listed.has(l.profile_id)).map(filledFields)].flatMap(
        ({ profile_id, ...fields }) => (Object.keys(fields).length > 0 ? [update(profile_id, fields)] : []),
      ),
    ),
    Promise.all(reordered.map(({ id, index }) => update(id, { sort_order: index }))),
  ]);
  // A write row-level security refuses reports zero rows, not an error.
  const failure =
    [...fieldResults, ...orderResults].find(({ error }) => error) ?? fieldResults.find(({ data }) => !data?.length);
  if (failure) return failed("leadership", failure.error);
  // An entry removed since the read also reports zero rows; only one still listed was refused.
  const unmatched = reordered.filter((_, i) => !orderResults[i].data?.length).map(({ id }) => id);
  if (unmatched.length > 0) {
    const now = await listedLeaders({ client, orgId, groupId });
    if (!now) return failed("leadership_read", { code: "read_failed" });
    if (unmatched.some((id) => now.has(id))) return failed("leadership_order", null);
  }

  const newEntries = added.filter((l) => !listed.has(l.profile_id));
  if (newEntries.length > 0) {
    const { error } = await client.from("class_teachers").insert(
      newEntries.map((leader) => ({
        org_id: orgId,
        group_id: groupId,
        profile_id: leader.profile_id,
        title: leader.title,
        bio: leader.bio,
        sort_order: order?.indexOf(leader.profile_id) ?? 0,
      })),
    );
    if (error) return failed("leadership_addition", error);
  }
  return null;
}

/**
 * Saves what a leader changed on the About page, as that leader: row-level security decides whether
 * each write lands. It makes the web's Save in the same order and adds the one rule the policies do
 * not express, that a leader can list only approved members of the group. The same changes applied
 * twice land in the same state, so a retry after a failure part way is safe.
 */
export async function saveAbout(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  changes: AboutChanges,
): Promise<WriteResult> {
  const scope: Scope = { client, orgId: viewer.orgId, groupId };
  try {
    // Checked before any write, so a refused Save leaves everything unapplied.
    let listed = new Set<string>();
    if (changes.leaders) {
      const current = await listedLeaders(scope);
      if (!current) return failed("leadership_read", { code: "read_failed" });
      listed = current;
      // Writing the edit would bring back an entry another leader removed.
      if (changes.leaders.edited.some((l) => !listed.has(l.profile_id))) return refused(ENTRY_REMOVED);
      // Someone already listed may have since left the group; only a new entry has to be a member.
      const members = await allAreMembers(
        scope,
        changes.leaders.added.map((l) => l.profile_id).filter((id) => !listed.has(id)),
      );
      if (members === null) return failed("membership_check", { code: "read_failed" });
      if (!members) return refused(NOT_A_MEMBER);
    }

    if (changes.summary !== undefined) {
      const { data, error } = await client
        .from("about_page")
        .upsert({
          org_id: viewer.orgId,
          group_id: groupId,
          body: changes.summary,
          updated_by: viewer.userId,
          updated_at: new Date().toISOString(),
        })
        .select("group_id");
      if (error || !data?.length) return failed("summary", error);
    }

    if (changes.leaders) {
      const failure = await writeLeaders(scope, changes.leaders, listed);
      if (failure) return failure;
    }
    return { ok: true };
  } catch (error) {
    logError("About page save failed", error, { route: ROUTE, step: "request" });
    return refused(failureMessage(SAVE_ACTION, "network"));
  }
}
