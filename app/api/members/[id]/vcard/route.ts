import { createClient } from "@/lib/supabase/server";
import { getRequestBranding } from "@/lib/branding";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { parseStoragePublicUrl } from "@/lib/storage/paths";
import { churchDay, contactRelatedNames, type ContactGender } from "@/lib/directory/contactDetails";
import { displayName } from "@/lib/names";
import { buildVCard, contactsReader } from "@/lib/directory/vcard";
import { logWarn } from "@/lib/log";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

// The largest photo any avatar is stored at: the church-records photo copy keeps a JPEG up to this
// size (supabase/functions/_shared/rock-copy.ts). Anything larger is left out of the card.
const MAX_PHOTO_BYTES = 512 * 1024;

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
    const bytes = new Uint8Array(await data.arrayBuffer());
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!isJpeg || bytes.length > MAX_PHOTO_BYTES) return null;
    return Buffer.from(bytes).toString("base64");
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
    .select(
      "id, first_name, last_name, preferred_name, suffix, avatar_url, relationship, family_id, email, phone_mobile, phone_home, phone_work, address_line1, address_line2, city, state, postal_code, birth_month, birth_day, birth_year, occupation, employer",
    )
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
      .select(
        "id, family_name, phone_home, phone_profile_id, address_line1, address_line2, city, state, postal_code, anniversary_month, anniversary_day, anniversary_year, members, family_members_list",
      )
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

  const card = buildVCard({
    profile: p,
    household,
    photoJpeg: photo,
    source: { savedOn: churchDay(new Date(), timeZone), groupName, churchName: branding.display_name },
    relatedNames: contactRelatedNames(p, household, (memberId) => genders.get(memberId) ?? null, displayName),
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
