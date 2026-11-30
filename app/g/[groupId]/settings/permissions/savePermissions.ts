import type { SupabaseClient } from "@supabase/supabase-js";
import { GROUP_PERMISSIONS, type GroupPermission } from "@/lib/groups/permissions";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Writes the difference between a member's permissions and the new ticks, on the
 * request client, so the database decides. Stops at the first write that fails
 * or that the database refused: a delete the policies refuse removes no row and
 * reports no error, so a short count is a failure too.
 */
export async function savePermissions(
  supabase: SupabaseClient<Database>,
  change: { groupId: string; personId: string; before: Iterable<GroupPermission>; after: ReadonlySet<GroupPermission> },
): Promise<"saved" | "failed"> {
  const before = new Set(change.before);
  const added = GROUP_PERMISSIONS.filter((a) => change.after.has(a) && !before.has(a));
  const removed = GROUP_PERMISSIONS.filter((a) => !change.after.has(a) && before.has(a));

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "failed";

  if (added.length > 0) {
    const { error } = await supabase.from("group_member_permissions").insert(
      added.map((permission) => ({ group_id: change.groupId, profile_id: change.personId, permission, granted_by: user.id })),
    );
    if (error) return "failed";
  }
  if (removed.length > 0) {
    const { data, error } = await supabase
      .from("group_member_permissions")
      .delete()
      .eq("group_id", change.groupId)
      .eq("profile_id", change.personId)
      .in("permission", removed)
      .select("permission");
    if (error || (data?.length ?? 0) !== removed.length) return "failed";
  }
  return "saved";
}
