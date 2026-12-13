import { buildVCard, isAppleClient, type VCardPhoto } from "@/components/directory/vcard";
import { createClient } from "@/lib/supabase/server";
import { mintSignedUrl } from "@/lib/storage/read";
import { logWarn } from "@/lib/log";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

/** Uploads are compressed well under this; a larger object goes by link instead. */
const MAX_EMBEDDED_PHOTO_BYTES = 2 * 1024 * 1024;

/**
 * Contacts apps on iPhone and Android ignore a PHOTO given as a link, so the
 * photo is embedded. A failed fetch falls back to the short-lived signed link.
 */
async function photoFor(stored: string | null): Promise<VCardPhoto | null> {
  const signed = await mintSignedUrl(stored);
  if (!signed) return null;
  try {
    // The deadline covers the body read too, so a stalled download falls back to the link.
    const res = await fetch(signed, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > 0 && bytes.length <= MAX_EMBEDDED_PHOTO_BYTES) {
        return { jpeg: bytes.toString("base64") };
      }
    } else {
      logWarn("vcard: photo fetch failed", undefined, { route: "/api/members/[id]/vcard" });
    }
  } catch (error) {
    logWarn("vcard: photo fetch failed", error, { route: "/api/members/[id]/vcard" });
  }
  return { uri: signed };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  // The privacy-aware directory views, read with RLS applied.
  const { data: profile, error } = await supabase
    .from("profiles_directory")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !profile) {
    return new Response("Not found", { status: 404 });
  }

  const p = profile as DirectoryProfile;
  let family: FamilyDirectoryFull | null = null;
  if (p.family_id) {
    const { data: f, error: familyError } = await supabase
      .from("families_directory_full")
      .select("*")
      .eq("id", p.family_id)
      .maybeSingle<FamilyDirectoryFull>();
    if (familyError) logWarn("vcard: household read failed", familyError, { route: "/api/members/[id]/vcard" });
    family = f ?? null;
  }

  const card = buildVCard(p, family, {
    photo: await photoFor(p.avatar_url),
    apple: isAppleClient(request.headers.get("user-agent")),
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
