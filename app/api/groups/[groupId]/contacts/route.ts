import { createClient } from "@/lib/supabase/server";
import { PAGE_SIZE } from "@/lib/supabase/fetchAll";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { getGroupMemberships } from "@/lib/groups/server";
import { isUuid, resolveActiveGroup } from "@/lib/groups/active";
import { getRequestBranding } from "@/lib/branding";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { parseStoragePublicUrl } from "@/lib/storage/paths";
import { churchDay, type ContactGender } from "@/lib/directory/contactDetails";
import { acceptedPhoto, CARD_HOUSEHOLD_COLUMNS, CARD_PROFILE_COLUMNS, personCard } from "@/lib/directory/contactCard";
import { contactsReader } from "@/lib/directory/vcard";
import { logError, logWarn } from "@/lib/log";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

// Photos are read a few at a time, so a large group neither waits on each in turn nor holds them all.
const PHOTO_READS_AT_ONCE = 6;
// Keeps each `.in()` filter well inside PostgREST's URL length.
const IDS_PER_READ = 100;

type RequestClient = Awaited<ReturnType<typeof createClient>>;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += IDS_PER_READ) out.push(items.slice(i, i + IDS_PER_READ));
  return out;
}

/** Rows by id, read in parts; null when any part fails. */
async function readByIds<T>(
  ids: string[],
  step: string,
  read: (part: string[]) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
): Promise<T[] | null> {
  const results = await Promise.all(chunks(ids).map(read));
  const failed = results.find((r) => r.error);
  if (failed) {
    logError("Group contacts read failed", failed.error, { route: "/api/groups/[groupId]/contacts", step });
    return null;
  }
  return results.flatMap((r) => (r.data ?? []) as T[]);
}

/**
 * The group's profile ids, null when a page fails. Keyset, not offset: a member removed mid-read
 * must not shift an unread member past the cursor. Only an empty page ends it, as in `fetchAll`.
 */
async function readRoster(supabase: RequestClient, groupId: string): Promise<string[] | null> {
  const ids = new Set<string>();
  let after: string | null = null;
  for (;;) {
    let query = supabase.from("group_members").select("profile_id").eq("group_id", groupId);
    if (after) query = query.gt("profile_id", after);
    const { data, error } = await query.order("profile_id").limit(PAGE_SIZE);
    if (error) {
      logError("Group contacts roster read failed", error, { route: "/api/groups/[groupId]/contacts", step: "group_members" });
      return null;
    }
    const batch = (data ?? []) as { profile_id: string }[];
    if (batch.length === 0) return [...ids];
    for (const row of batch) ids.add(row.profile_id);
    after = batch[batch.length - 1].profile_id;
  }
}

async function photoJpeg(supabase: RequestClient, avatarUrl: string | null): Promise<string | null> {
  const parsed = avatarUrl ? parseStoragePublicUrl(avatarUrl) : null;
  if (!parsed) return null;
  try {
    const { data, error } = await supabase.storage.from(parsed.bucket).download(parsed.path);
    if (error || !data) {
      logWarn("Group contacts photo read failed", error ?? undefined, { route: "/api/groups/[groupId]/contacts", step: "storage" });
      return null;
    }
    return acceptedPhoto(new Uint8Array(await data.arrayBuffer()));
  } catch (err) {
    logWarn("Group contacts photo read failed", err, { route: "/api/groups/[groupId]/contacts", step: "storage" });
    return null;
  }
}

const byName = (a: DirectoryProfile, b: DirectoryProfile) =>
  (a.last_name ?? "").localeCompare(b.last_name ?? "") ||
  (a.preferred_name || a.first_name || "").localeCompare(b.preferred_name || b.first_name || "");

/**
 * One contact file of everyone the viewer can see in the group's directory. Every read goes through
 * the request client, so the directory views' RLS and hide settings decide who and what is in it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  const user = await getOptionalUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  if (!isUuid(groupId)) return new Response("Not found", { status: 404 });

  let memberships;
  try {
    memberships = await getGroupMemberships();
  } catch (err) {
    logError("Group contacts membership read failed", err, { route: "/api/groups/[groupId]/contacts", step: "memberships" });
    return new Response("Couldn't make the contact file", { status: 500 });
  }
  // The same 404 as the group's pages for a group the viewer isn't in, so it doesn't confirm the group exists.
  const group = resolveActiveGroup({ urlGroupId: groupId, memberships });
  if (!group) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const rosterIds = await readRoster(supabase, group.id);
  if (!rosterIds) return new Response("Couldn't make the contact file", { status: 500 });

  const rows = await readByIds<DirectoryProfile>(rosterIds, "profiles_directory", (part) =>
    supabase.from("profiles_directory").select(`${CARD_PROFILE_COLUMNS}, gender`).in("id", part),
  );
  if (!rows) return new Response("Couldn't make the contact file", { status: 500 });
  const people = rows.sort(byName);

  const familyIds = [...new Set(people.flatMap((p) => (p.family_id ? [p.family_id] : [])))];
  const householdRows = familyIds.length
    ? await readByIds<FamilyDirectoryFull>(familyIds, "families_directory_full", (part) =>
        supabase.from("families_directory_full").select(CARD_HOUSEHOLD_COLUMNS).in("id", part),
      )
    : [];
  if (!householdRows) return new Response("Couldn't make the contact file", { status: 500 });
  const households = new Map(householdRows.map((h) => [h.id, h]));

  const genders = new Map<string, ContactGender>();
  for (const p of people) if (p.gender === "male" || p.gender === "female") genders.set(p.id, p.gender);
  const outsideRoster = [
    ...new Set(householdRows.flatMap((h) => (h.members ?? []).map((m) => m.id)).filter((id) => !rosterIds.includes(id))),
  ];
  if (outsideRoster.length) {
    // As in a single save, a failed read only drops these labels to the neutral word.
    const extra = await readByIds<{ id: string; gender: ContactGender | null }>(outsideRoster, "profiles_directory", (part) =>
      supabase.from("profiles_directory").select("id, gender").in("id", part),
    );
    for (const row of extra ?? []) if (row.gender) genders.set(row.id, row.gender);
  }

  const [branding, timeZone] = await Promise.all([getRequestBranding(), getOrgTimeZone()]);
  const source = { savedOn: churchDay(new Date(), timeZone), groupName: group.name, churchName: branding.display_name };
  const reader = contactsReader(request.headers.get("user-agent"));

  // Streamed card by card: with embedded photos a large group's file is too big to hold whole.
  const encoder = new TextEncoder();
  const DONE = Promise.resolve(null);
  const photos: Promise<string | null>[] = [];
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next >= people.length) {
        controller.close();
        return;
      }
      while (photos.length < people.length && photos.length < next + PHOTO_READS_AT_ONCE) {
        photos.push(photoJpeg(supabase, people[photos.length].avatar_url));
      }
      const person = people[next];
      const photo = await photos[next];
      photos[next] = DONE;
      next += 1;
      const household = person.family_id ? households.get(person.family_id) ?? null : null;
      controller.enqueue(encoder.encode(personCard({ profile: person, household, genders, photoJpeg: photo, source, reader })));
    },
  });

  const filename = group.name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "group";
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}-contacts.vcf"`,
      "Cache-Control": "private, no-store",
      Vary: "User-Agent",
    },
  });
}
