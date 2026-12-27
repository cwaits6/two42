import { createClient } from "@/lib/supabase/server";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { getGroupMemberships } from "@/lib/groups/server";
import { isUuid, resolveActiveGroup } from "@/lib/groups/active";
import { logError } from "@/lib/log";

/** The refusal of a print that could not be made whole; the print screen shows its own sentence. */
export const PRINT_FAILED = "Couldn't make the contact list";

/** The two routes that read the groups chosen on the print screen. */
type PrintCaller = "contact-list" | "name-cards";

function logFailed(caller: PrintCaller, error: unknown, step: string): void {
  if (caller === "contact-list") logError("Print membership read failed", error, { route: "/api/groups/[groupId]/contact-list", step });
  else logError("Print membership read failed", error, { route: "/api/groups/[groupId]/name-cards", step });
}

export interface ChosenGroups {
  viewerId: string;
  /** The checked groups, each one the viewer is in. */
  groups: { id: string; name: string }[];
}

/** Who is printing and the groups they checked, or the refusal to answer with. Nothing of a group is read first. */
export async function chosenGroups(
  request: Request,
  groupId: string,
  caller: PrintCaller,
): Promise<ChosenGroups | { refusal: Response }> {
  const refuse = (body: string, status: number) => ({ refusal: new Response(body, { status }) });
  const user = await getOptionalUser();
  if (!user) return refuse("Unauthorized", 401);
  if (!isUuid(groupId)) return refuse("Not found", 404);

  let memberships;
  try {
    memberships = await getGroupMemberships();
  } catch (err) {
    logFailed(caller, err, "memberships");
    return refuse(PRINT_FAILED, 500);
  }
  // The same 404 as the group's pages for a group the viewer isn't in, so it doesn't confirm the group exists.
  if (!resolveActiveGroup({ urlGroupId: groupId, memberships })) return refuse("Not found", 404);

  const query = new URL(request.url).searchParams;
  const chosenIds = [...new Set((query.get("groups") ?? "").split(",").filter(Boolean))];
  if (chosenIds.length === 0) return refuse("Choose at least one group", 400);
  // A group the viewer has left since the print screen opened: nothing prints, so no checked group silently drops out.
  const groups = memberships.filter((m) => chosenIds.includes(m.id));
  if (groups.length !== chosenIds.length) return refuse(PRINT_FAILED, 409);
  return { viewerId: user.id, groups: groups.map(({ id, name }) => ({ id, name })) };
}

/**
 * RLS shows a group's roster to its members only, with no error for anyone else, so the viewer
 * missing from a roster means they left mid-read and that roster is not the group's.
 */
export function onEveryRoster(rosters: ReadonlyMap<string, string[]>, viewerId: string): boolean {
  return [...rosters.values()].every((roster) => roster.includes(viewerId));
}

/**
 * The refusal when the viewer is no longer in every chosen group, or that can't be read; null when
 * they are. Called once everything else is read: a viewer removed partway through a roster's pages
 * reads the later ones as empty.
 */
export async function refuseIfLeft({ viewerId, groups }: ChosenGroups, caller: PrintCaller): Promise<Response | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("profile_id", viewerId)
    .in("group_id", groups.map((g) => g.id));
  if (error) {
    logFailed(caller, error, "membership_recheck");
    return new Response(PRINT_FAILED, { status: 500 });
  }
  return (data ?? []).length === groups.length ? null : new Response(PRINT_FAILED, { status: 409 });
}
