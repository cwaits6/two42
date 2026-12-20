import { createClient } from "@/lib/supabase/server";
import { getRequestBranding } from "@/lib/branding";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { parseStoragePublicUrl } from "@/lib/storage/paths";
import { churchDay, type ContactGender } from "@/lib/directory/contactDetails";
import { acceptedPhoto, CARD_HOUSEHOLD_COLUMNS, CARD_PROFILE_COLUMNS, personCard } from "@/lib/directory/contactCard";
import { contactsReader } from "@/lib/directory/vcard";
import { logWarn } from "@/lib/log";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

/** The photo as base64 JPEG, read under the viewer's own storage access; none on any failure. */
async function photoJpeg(
  supabase: Awaited<ReturnType<typeof createClient>>,
  avatarUrl: string | null,
): Promise<string | null> {
  const parsed = avatarUrl ? parseStoragePublicUrl(avatarUrl) : null;
  if (!parsed) return null;
  try {
    const { data, error } = await supabase.storage.from(parsed.bucket).download(parsed.path);
    if (error || !data) {
      logWarn("Contact card photo read failed", error ?? undefined, { route: "/api/members/[id]/vcard", step: "storage" });
      return null;
    }
    return acceptedPhoto(new Uint8Array(await data.arrayBuffer()));
  } catch (err) {
    logWarn("Contact card photo read failed", err, { route: "/api/members/[id]/vcard", step: "storage" });
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The name of the group the contact is saved from, when the person is in it and the viewer can read
 * both; otherwise null, and the notes name the church alone.
 */
async function memberGroupName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  groupId: string | null,
  personId: string,
): Promise<string | null> {
  if (!groupId || !UUID.test(groupId)) return null;
  const [group, membership] = await Promise.all([
    supabase.from("groups").select("name").eq("id", groupId).maybeSingle(),
    supabase
      .from("group_members")
      .select("profile_id")
      .eq("group_id", groupId)
      .eq("profile_id", personId)
      .maybeSingle(),
  ]);
  if (group.error || membership.error) {
    logWarn("Contact card group read failed", group.error ?? membership.error, {
      route: "/api/members/[id]/vcard",
      step: group.error ? "groups" : "group_members",
    });
    return null;
  }
  const name = (group.data as { name?: string } | null)?.name;
  return membership.data && name ? name : null;
}

/**
 * The gender of each other person with an account in the household, for the related names' labels.
 * Read through the directory view like the person; on a failed read the labels fall back to the neutral word.
 */
async function householdGenders(
  supabase: Awaited<ReturnType<typeof createClient>>,
  household: FamilyDirectoryFull | null,
  personId: string,
): Promise<Map<string, ContactGender>> {
  const ids = (household?.members ?? []).map((m) => m.id).filter((memberId) => memberId !== personId);
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from("profiles_directory").select("id, gender").in("id", ids);
  if (error) {
    logWarn("Contact card household genders read failed", error, { route: "/api/members/[id]/vcard", step: "profiles_directory" });
    return new Map();
  }
  return new Map(
    ((data ?? []) as { id: string; gender: ContactGender | null }[]).flatMap((row) =>
      row.gender ? [[row.id, row.gender] as const] : [],
    ),
  );
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  // The directory views apply each person's and household's hide settings under RLS, so the
  // card carries exactly what the viewer's directory entry shows.
  const { data: profile, error } = await supabase
    .from("profiles_directory")
    .select(CARD_PROFILE_COLUMNS)
    .eq("id", id)
    .single();
  if (error || !profile) {
    return new Response("Not found", { status: 404 });
  }
  const p = profile as unknown as DirectoryProfile;

  let household: FamilyDirectoryFull | null = null;
  if (p.family_id) {
    const { data, error: householdError } = await supabase
      .from("families_directory_full")
      .select(CARD_HOUSEHOLD_COLUMNS)
      .eq("id", p.family_id)
      .maybeSingle();
    if (householdError) logWarn("Contact card household read failed", householdError, { route: "/api/members/[id]/vcard", step: "families_directory_full" });
    household = (data as unknown as FamilyDirectoryFull | null) ?? null;
  }

  const groupId = new URL(request.url).searchParams.get("group");
  const [branding, timeZone, photo, groupName, genders] = await Promise.all([
    getRequestBranding(),
    getOrgTimeZone(),
    photoJpeg(supabase, p.avatar_url),
    memberGroupName(supabase, groupId, p.id),
    householdGenders(supabase, household, p.id),
  ]);

  const card = personCard({
    profile: p,
    household,
    genders,
    photoJpeg: photo,
    source: { savedOn: churchDay(new Date(), timeZone), groupName, churchName: branding.display_name },
    reader: contactsReader(request.headers.get("user-agent")),
  });

  const firstName = (p.first_name ?? "").replace(/[^a-zA-Z0-9]/g, "");
  const lastName = (p.last_name ?? "").replace(/[^a-zA-Z0-9]/g, "");
  const filename = [firstName, lastName].filter(Boolean).join("-") || "contact";

  return new Response(card, {
    status: 200,
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.vcf"`,
      "Cache-Control": "private, no-store",
      Vary: "User-Agent",
    },
  });
}
