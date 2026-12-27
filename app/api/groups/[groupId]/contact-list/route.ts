import { createClient } from "@/lib/supabase/server";
import { getRequestBranding } from "@/lib/branding";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { mintSignedUrls } from "@/lib/storage/read";
import { churchDay } from "@/lib/directory/contactDetails";
import { idChunks, readGroupDirectory } from "@/lib/directory/groupDirectoryRead";
import { PRINT_FAILED, chosenGroups, onEveryRoster, refuseIfLeft } from "@/lib/directory/print/chosenGroups";
import { buildContactList, printedDate, type ContactList } from "@/lib/directory/print/contactList";
import { logError } from "@/lib/log";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * The printed contact list of the chosen groups, made once from the directory as it is now. Every
 * read goes through the request client, so the directory views' RLS and hide settings decide who
 * and what is on it. Any part that cannot be read fails the whole list: one with people missing
 * would look complete.
 */
export async function GET(request: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  const chosen = await chosenGroups(request, groupId, "contact-list");
  if ("refusal" in chosen) return chosen.refusal;
  const { groups, viewerId } = chosen;
  const withPhotos = new URL(request.url).searchParams.get("photos") !== "0";

  const directory = await readGroupDirectory({ groupIds: groups.map((g) => g.id), caller: "contact-list" });
  if (!directory) return new Response(PRINT_FAILED, { status: 500 });
  if (!onEveryRoster(directory.rosters, viewerId)) return new Response(PRINT_FAILED, { status: 409 });

  const supabase = await createClient();
  const counts = new Map<string, number>();
  const withPhoto = withPhotos ? directory.households.filter((h) => h.photo_url).map((h) => h.id) : [];
  if (withPhoto.length) {
    const parts = await Promise.all(
      idChunks(withPhoto).map((part) => supabase.rpc("household_people_counts", { _family_ids: part })),
    );
    const failed = parts.find((r) => r.error);
    if (failed) {
      logError("Contact list household count failed", failed.error, { route: "/api/groups/[groupId]/contact-list", step: "household_people_counts" });
      return new Response(PRINT_FAILED, { status: 500 });
    }
    for (const row of parts.flatMap((r) => r.data ?? [])) counts.set(row.family_id, row.people);

    // A count taken after someone left can match the earlier read, so each person it is compared
    // with must still be in that household once it is in.
    const members = directory.people.filter((p) => p.family_id && counts.has(p.family_id));
    const again = await Promise.all(
      idChunks(members.map((p) => p.id)).map((part) => supabase.from("profiles_directory").select("id, family_id").in("id", part)),
    );
    const unread = again.find((r) => r.error);
    if (unread) {
      logError("Contact list household recheck failed", unread.error, { route: "/api/groups/[groupId]/contact-list", step: "profiles_directory" });
      return new Response(PRINT_FAILED, { status: 500 });
    }
    const still = new Map(again.flatMap((r) => r.data ?? []).map((p) => [p.id, p.family_id]));
    for (const person of members) {
      if (still.get(person.id) !== person.family_id) counts.set(person.family_id!, 0);
    }
  }

  const left = await refuseIfLeft(chosen, "contact-list");
  if (left) return left;

  const [branding, timeZone] = await Promise.all([getRequestBranding(), getOrgTimeZone()]);
  const list: ContactList = buildContactList({
    people: directory.people,
    households: directory.households,
    counts,
    groups: groups.map((g) => g.name),
    churchName: branding.display_name,
    printedOn: printedDate(churchDay(new Date(), timeZone)),
  });

  // Photos leave as signed links the device makes small; one that can't be signed prints as no photo.
  const stored = withPhotos ? list.entries.flatMap((e) => [e.householdPhoto, ...e.people.map((p) => p.photo)]) : [];
  const signed = await mintSignedUrls(stored);
  let next = 0;
  for (const entry of list.entries) {
    entry.householdPhoto = withPhotos ? signed[next++] : null;
    for (const person of entry.people) person.photo = withPhotos ? signed[next++] : null;
  }

  return Response.json({ list }, { status: 200, headers: noStore });
}
