import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { memberSinceRefusal, type MemberSince, type MemberSinceErrors } from "@/lib/directory/memberSince";
import { logError } from "@/lib/log";

export type MemberSinceSaved = { ok: true } | { ok: false; errors: MemberSinceErrors | null };

/**
 * Sets, changes or clears (null) one person's Member since in one group. The
 * database decides who may; a refused date comes back as the message for its
 * field, anything else as no message.
 */
export async function saveMemberSince(
  supabase: SupabaseClient<Database>,
  groupId: string,
  profileId: string,
  value: MemberSince | null,
): Promise<MemberSinceSaved> {
  const { error } = await supabase.rpc("member_since_save", {
    _group_id: groupId,
    _profile_id: profileId,
    _year: value?.year,
    _month: value?.month,
    _day: value?.day ?? undefined,
  });
  if (!error) return { ok: true };
  const errors = memberSinceRefusal(error.code);
  if (!errors) logError("Failed to save Member since", error, { step: "member_since_save" });
  return { ok: false, errors };
}
