import { createClient } from "@/lib/supabase/server";
import type { TeamRequestCount } from "@/lib/groups/groupHome";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";

/**
 * How many requests to join wait on each team of the group, for the viewer to
 * answer. team_join_requests_waiting() resolves the org and the viewer from
 * the caller's own profile and returns only the requests they can answer, so
 * everyone else gets none. Null when a read fails, so Home can say so.
 */
export async function getWaitingTeamRequests(groupId: string): Promise<TeamRequestCount[] | null> {
  const supabase = await createClient();
  const { data, error } = await fetchAll((from, to) =>
    supabase.rpc("team_join_requests_waiting", { _group_id: groupId }).order("request_id").range(from, to),
  );
  if (error) {
    logError("Failed to load waiting team requests", error, { ids: { group: groupId } });
    return null;
  }
  const counts = new Map<string, number>();
  for (const row of (data ?? []) as { team_id: string }[]) counts.set(row.team_id, (counts.get(row.team_id) ?? 0) + 1);
  if (counts.size === 0) return [];

  const { data: teams, error: teamsError } = await supabase
    .from("teams")
    .select("id, name")
    .eq("group_id", groupId)
    .in("id", [...counts.keys()])
    .order("display_order");
  if (teamsError) {
    logError("Failed to load the teams with waiting requests", teamsError, { ids: { group: groupId } });
    return null;
  }
  return (teams ?? []).map((team) => ({ team_id: team.id, name: team.name, count: counts.get(team.id) ?? 0 }));
}
