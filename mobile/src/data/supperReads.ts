import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { fetchAll } from "@/shared/fetchAll";
import { NO_ADDRESS, type AddressFields } from "@/shared/hostingFields";
import { displayName } from "@/shared/names";
import { isReplyStatus, isRotationStatus, isSupperFormat } from "@/shared/supperLabels";
import { formatAddress, partyName } from "@/shared/supperParty";
import { dayKey } from "@/shared/zone";

import { ReadError } from "./backend";
import { fetchHiddenPeople, fillPeople, hiddenById } from "./hiddenPeople";
import {
  ADDRESS_COLUMNS,
  PARTY_COLUMNS,
  ROTATION_COLUMNS,
  type AddressRow,
  type LastRotationSignUp,
  type NextSupper,
  type PartyRow,
  type Person,
  type RotationData,
  type RotationRow,
  type SupperClubRead,
  type SupperRow,
} from "./supperTypes";
import type { GroupMembership, Viewer } from "./types";

const ROUTE = "/g/[groupId]/group/supper-club";
const HOME = "/g/[groupId]";

type Result<T> = { data: T[] | null; error: unknown };

/** The rows of a read, or a ReadError logged under the table it failed on. */
function rows<T>(result: Result<unknown>, step: string, route = ROUTE): T[] {
  if (result.error) throw new ReadError(logError("Supper club read failed", result.error, { route, step }), result.error);
  return (result.data ?? []) as T[];
}

/** The same, for a read whose failure only leaves a form unfilled. */
function optional<T>(result: Result<unknown>, step: string): T[] | null {
  if (!result.error) return (result.data ?? []) as T[];
  logError("Supper club prefill read failed", result.error, { route: ROUTE, step });
  return null;
}

export function addressFields(a: Partial<Record<keyof AddressFields, string | null>>): AddressFields {
  return {
    address_line1: a.address_line1 ?? "",
    address_line2: a.address_line2 ?? "",
    city: a.city ?? "",
    state: a.state ?? "",
    postal_code: a.postal_code ?? "",
  };
}

/** Whoever holds the group's Supper club permission; a leader holds every permission. */
export function managesSupperClub(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("supper_club");
}

/** The rotation the page is about: one taking sign-ups or running, then a leader's draft, then the last ended. */
export function currentRotation(rotations: RotationRow[]): RotationRow | null {
  return (
    rotations.find((s) => s.status === "open" || s.status === "published") ??
    rotations.find((s) => s.status === "draft") ??
    rotations.find((s) => s.status === "ended") ??
    null
  );
}

export function peopleOf(data: Pick<RotationData, "members">, partyId: string): string[] {
  return data.members.filter((m) => m.party_id === partyId).map((m) => m.profile_id);
}

export async function supperClubEnabled(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<boolean> {
  const { data, error } = await client
    .from("group_settings")
    .select("supper_club_enabled")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .maybeSingle();
  if (error) throw new ReadError(logError("Supper club setting read failed", error, { route: "/g/[groupId]/group", step: "group_settings" }), error);
  return data?.supper_club_enabled === true;
}

/** The group's About hosting text, the same for every rotation. */
async function loadAboutHosting(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<string | null> {
  const [settings] = rows<{ supper_about_hosting: string | null }>(
    await client.from("group_settings").select("supper_about_hosting").eq("org_id", viewer.orgId).eq("group_id", groupId).limit(1),
    "group_settings",
  );
  return settings?.supper_about_hosting ?? null;
}

async function loadRotations(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<RotationRow[]> {
  const read = rows<Omit<RotationRow, "status" | "format"> & { status: string; format: string }>(
    await client
      .from("supper_rotations")
      .select(ROTATION_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("created_at", { ascending: false }),
    "supper_rotations",
  );
  return read.flatMap(({ status, format, ...row }) => {
    if (isSupperFormat(format) && isRotationStatus(status)) return [{ ...row, status, format }];
    logError("Supper club rotation has a format or status the app does not know", undefined, {
      route: ROUTE,
      ids: { rotation: row.id },
    });
    return [];
  });
}

export async function loadRotationData(client: SupabaseClient, viewer: Viewer, rotationId: string): Promise<RotationData> {
  const table = (name: string, columns: string) =>
    client.from(name).select(columns).eq("org_id", viewer.orgId).eq("rotation_id", rotationId);
  const [dates, parties, members, addresses, notes, unavailable, seats, suppers] = await Promise.all([
    table("supper_rotation_dates", "id, starts_at").order("starts_at"),
    table("supper_parties", PARTY_COLUMNS).order("created_at"),
    fetchAll((from, to) =>
      table("supper_party_members", "party_id, profile_id")
        .order("created_at")
        .order("party_id")
        .order("profile_id")
        .range(from, to),
    ),
    table("supper_party_addresses", ADDRESS_COLUMNS),
    table("supper_party_notes", "party_id, food_notes"),
    // Unavailable dates, seats, suppers, replies and contributions grow with parties times dates, so they page.
    fetchAll((from, to) =>
      table("supper_party_unavailable_dates", "party_id, rotation_date_id")
        .order("party_id")
        .order("rotation_date_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      table("supper_seats", "table_id, party_id, left_at").order("table_id").order("party_id").range(from, to),
    ),
    fetchAll((from, to) =>
      table("suppers", "id, table_id, rotation_date_id, starts_at, length_minutes, host_party_id, host_unavailable")
        .order("starts_at")
        .order("id")
        .range(from, to),
    ),
  ]);
  const read = {
    dates: rows<RotationData["dates"][number]>(dates, "supper_rotation_dates"),
    parties: rows<PartyRow>(parties, "supper_parties"),
    members: rows<RotationData["members"][number]>(members, "supper_party_members"),
    addresses: rows<AddressRow>(addresses, "supper_party_addresses"),
    notes: rows<RotationData["notes"][number]>(notes, "supper_party_notes"),
    unavailable: rows<RotationData["unavailable"][number]>(unavailable, "supper_party_unavailable_dates"),
    seats: rows<RotationData["seats"][number]>(seats, "supper_seats"),
    suppers: rows<SupperRow>(suppers, "suppers"),
  };
  const supperIds = read.suppers.map((d) => d.id);
  if (supperIds.length === 0) return { ...read, replies: [], contributions: [] };
  const [replies, contributions] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("supper_replies")
        .select("supper_id, profile_id, status")
        .eq("org_id", viewer.orgId)
        .in("supper_id", supperIds)
        .order("supper_id")
        .order("profile_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      table("supper_contributions", "supper_id, party_id, item").order("supper_id").order("party_id").range(from, to),
    ),
  ]);
  return {
    ...read,
    replies: rows<RotationData["replies"][number]>(replies, "supper_replies"),
    contributions: rows<RotationData["contributions"][number]>(contributions, "supper_contributions"),
  };
}

type NameRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  family_id: string | null;
  role?: string | null;
};

export function personOf(p: NameRow): Person {
  return {
    id: p.id,
    name: displayName(p),
    firstName: p.preferred_name?.trim() || p.first_name?.trim() || displayName(p),
    familyId: p.family_id,
  };
}

// The ids go in the request's address, which has a length limit well below
// what a large group's list needs; each read also stays under the row limit.
const IDS_PER_READ = 100;

/** The rows for these ids, read a part of the list at a time. */
export async function byIdChunks<T>(ids: string[], read: (chunk: string[]) => PromiseLike<Result<unknown>>): Promise<T[]> {
  const unique = [...new Set(ids)];
  const found: T[] = [];
  for (let i = 0; i < unique.length; i += IDS_PER_READ) {
    found.push(...rows<T>(await read(unique.slice(i, i + IDS_PER_READ)), "profiles"));
  }
  return found;
}

export async function loadPeople(client: SupabaseClient, viewer: Viewer, ids: string[]): Promise<Person[]> {
  if (ids.length === 0) return [];
  const [read, hidden] = await Promise.all([
    byIdChunks<NameRow>(ids, (chunk) =>
      client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, family_id, role")
        .eq("org_id", viewer.orgId)
        .in("id", chunk),
    ),
    fetchHiddenPeople(client),
  ]);
  return fillPeople(read, ids, hiddenById(rows(hidden, "hidden_group_people")))
    .filter((p) => p.role !== "pending")
    .map(personOf)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function loadGroupPeople(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<Person[]> {
  const members = rows<{ profile_id: string }>(
    await fetchAll((from, to) =>
      client
        .from("group_members")
        .select("profile_id")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .order("profile_id")
        .range(from, to),
    ),
    "group_members",
  );
  return loadPeople(
    client,
    viewer,
    members.map((m) => m.profile_id),
  );
}

/** The viewer's party in the rotation before, unless it withdrew. Null when there is none or a read failed: the form then starts empty. */
async function loadLastRotationSignUp(
  client: SupabaseClient,
  viewer: Viewer,
  previousRotationId: string,
): Promise<LastRotationSignUp | null> {
  const mine = optional<{ party_id: string }>(
    await client
      .from("supper_party_members")
      .select("party_id")
      .eq("org_id", viewer.orgId)
      .eq("rotation_id", previousRotationId)
      .eq("profile_id", viewer.userId)
      .limit(1),
    "last_rotation_party",
  );
  const partyId = mine?.[0]?.party_id;
  if (!partyId) return null;
  const of = (name: string, columns: string) =>
    client.from(name).select(columns).eq("org_id", viewer.orgId).eq(name === "supper_parties" ? "id" : "party_id", partyId);
  const [party, members, address, notes] = await Promise.all([
    of("supper_parties", PARTY_COLUMNS).limit(1),
    of("supper_party_members", "profile_id"),
    of("supper_party_addresses", ADDRESS_COLUMNS).limit(1),
    of("supper_party_notes", "food_notes").limit(1),
  ]);
  const read = {
    party: optional<PartyRow>(party, "last_rotation_party"),
    members: optional<{ profile_id: string }>(members, "last_rotation_members"),
    address: optional<AddressRow>(address, "last_rotation_address"),
    notes: optional<{ food_notes: string }>(notes, "last_rotation_notes"),
  };
  const row = read.party?.[0];
  if (!row || row.status === "withdrawn" || !read.members || !read.address || !read.notes) return null;
  return {
    partnerId: read.members.map((m) => m.profile_id).find((id) => id !== viewer.userId) ?? null,
    canHost: row.can_host,
    seats: row.seats,
    kidsWelcome: row.kids_welcome ?? false,
    accessNotes: row.access_notes ?? "",
    pets: row.pets ?? "",
    address: read.address[0] ? addressFields(read.address[0]) : null,
    foodNotes: read.notes[0]?.food_notes ?? "",
  };
}

/** The household's directory address, or the member's own when the household has none. */
async function loadAddressPrefill(client: SupabaseClient, viewer: Viewer, familyId: string | null): Promise<AddressFields> {
  const columns = "address_line1, address_line2, city, state, postal_code";
  const home = familyId
    ? optional<Partial<AddressFields>>(
        await client.from("family_units").select(columns).eq("org_id", viewer.orgId).eq("id", familyId).limit(1),
        "family_units",
      )?.[0]
    : undefined;
  if (home?.address_line1) return addressFields(home);
  const own = optional<Partial<AddressFields>>(
    await client
      .from("profiles")
      .select("address_line1, address_line2, city, state, postal_code")
      .eq("org_id", viewer.orgId)
      .eq("id", viewer.userId)
      .limit(1),
    "profiles_address",
  )?.[0];
  return own ? addressFields(own) : NO_ADDRESS;
}

export async function readSupperClub(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  now: Date = new Date(),
): Promise<SupperClubRead> {
  const canManage = managesSupperClub(group);
  const [rotations, aboutHosting] = await Promise.all([
    loadRotations(client, viewer, group.groupId),
    loadAboutHosting(client, viewer, group.groupId),
  ]);
  const rotation = currentRotation(rotations);
  const none: SupperClubRead = {
    canManage,
    aboutHosting,
    rotation,
    data: null,
    groupPeople: null,
    tablePeople: [],
    last: null,
    prefill: NO_ADDRESS,
    hasFeedLink: false,
  };
  if (!rotation || rotation.status === "draft") return none;

  const data = await loadRotationData(client, viewer, rotation.id);
  const myPartyId = data.members.find((m) => m.profile_id === viewer.userId)?.party_id ?? null;

  if (rotation.status === "open") {
    const windowOpen = dayKey(now.toISOString(), viewer.timeZone) <= rotation.signup_closes_on;
    if (!windowOpen) return { ...none, data };
    const groupPeople = await loadGroupPeople(client, viewer, group.groupId);
    if (myPartyId) return { ...none, data, groupPeople };
    const [last, prefill] = await Promise.all([
      rotation.previous_rotation_id ? loadLastRotationSignUp(client, viewer, rotation.previous_rotation_id) : null,
      loadAddressPrefill(client, viewer, groupPeople.find((p) => p.id === viewer.userId)?.familyId ?? null),
    ]);
    return { ...none, data, groupPeople, last, prefill };
  }

  const [tablePeople, feed, groupPeople] = await Promise.all([
    loadPeople(
      client,
      viewer,
      data.members.map((m) => m.profile_id),
    ),
    client.from("supper_feed_tokens").select("profile_id").eq("org_id", viewer.orgId).eq("profile_id", viewer.userId).limit(1),
    !myPartyId && rotation.status === "published" ? loadGroupPeople(client, viewer, group.groupId) : null,
  ]);
  // A failed read of the link's row counts as a link, so making one goes through Reset's warning.
  const feedRows = optional<{ profile_id: string }>(feed, "supper_feed_tokens");
  const hasFeedLink = feedRows === null || feedRows.length > 0;
  return { ...none, data, tablePeople, groupPeople, hasFeedLink };
}

/**
 * The viewer's next supper in the group: none when the group's Supper club is
 * off, no rotation is running, or the viewer is at no table with a supper to come.
 */
export async function readNextSupper(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  now: Date = new Date(),
): Promise<NextSupper | null> {
  const org = viewer.orgId;
  const home = <T>(result: Result<unknown>, step: string) => rows<T>(result, step, HOME);

  const settings = home<{ supper_club_enabled: boolean | null }>(
    await client.from("group_settings").select("supper_club_enabled").eq("org_id", org).eq("group_id", groupId).limit(1),
    "group_settings",
  );
  if (settings[0]?.supper_club_enabled !== true) return null;

  const rotation = home<{ id: string; title: string; bring_list_enabled: boolean }>(
    await client
      .from("supper_rotations")
      .select("id, title, bring_list_enabled")
      .eq("org_id", org)
      .eq("group_id", groupId)
      .eq("status", "published")
      .limit(1),
    "supper_rotations",
  )[0];
  if (!rotation) return null;

  const partyId = home<{ party_id: string }>(
    await client
      .from("supper_party_members")
      .select("party_id")
      .eq("org_id", org)
      .eq("rotation_id", rotation.id)
      .eq("profile_id", viewer.userId)
      .limit(1),
    "supper_party_members",
  )[0]?.party_id;
  if (!partyId) return null;

  const seats = home<{ table_id: string }>(
    await client.from("supper_seats").select("table_id").eq("org_id", org).eq("party_id", partyId).is("left_at", null),
    "supper_seats",
  );
  if (seats.length === 0) return null;

  const supper = home<{ id: string; starts_at: string; host_party_id: string | null }>(
    await client
      .from("suppers")
      .select("id, starts_at, host_party_id")
      .eq("org_id", org)
      .in(
        "table_id",
        seats.map((s) => s.table_id),
      )
      .gt("starts_at", now.toISOString())
      .order("starts_at")
      .limit(1),
    "suppers",
  )[0];
  if (!supper) return null;
  const hostPartyId = supper.host_party_id;
  const isHost = hostPartyId === partyId;

  const nothing = Promise.resolve({ data: [], error: null });
  const [hostMembers, address, replies, contributions] = await Promise.all([
    hostPartyId
      ? client.from("supper_party_members").select("profile_id").eq("org_id", org).eq("party_id", hostPartyId)
      : nothing,
    hostPartyId
      ? client.from("supper_party_addresses").select(ADDRESS_COLUMNS).eq("org_id", org).eq("party_id", hostPartyId)
      : nothing,
    client.from("supper_replies").select("status").eq("org_id", org).eq("supper_id", supper.id).eq("profile_id", viewer.userId),
    rotation.bring_list_enabled && !isHost
      ? client.from("supper_contributions").select("item").eq("org_id", org).eq("supper_id", supper.id).eq("party_id", partyId)
      : nothing,
  ]);
  const hostIds = home<{ profile_id: string }>(hostMembers, "supper_host_members").map((m) => m.profile_id);
  const addressRow = home<AddressRow>(address, "supper_party_addresses")[0];
  const status = home<{ status: string }>(replies, "supper_replies")[0]?.status;
  const bringing = home<{ item: string }>(contributions, "supper_contributions")[0]?.item ?? null;

  let hostNames: string | null = null;
  if (!isHost && hostIds.length > 0) {
    const [read, hidden] = await Promise.all([
      client.from("profiles").select("id, first_name, last_name, preferred_name").eq("org_id", org).in("id", hostIds),
      fetchHiddenPeople(client),
    ]);
    const hosts = fillPeople(
      home<{ id: string; first_name: string | null; last_name: string | null; preferred_name: string | null }>(read, "profiles"),
      hostIds,
      hiddenById(home(hidden, "hidden_group_people")),
    );
    hostNames = partyName(hosts.map((p) => p.preferred_name?.trim() || p.first_name?.trim() || "").filter(Boolean)) || null;
  }

  return {
    startsAt: supper.starts_at,
    rotationTitle: rotation.title,
    isHost,
    hostNames,
    address: addressRow ? formatAddress(addressRow) : null,
    reply: status && isReplyStatus(status) ? status : null,
    bringing,
  };
}
