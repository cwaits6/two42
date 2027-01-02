// Role changes for the demo backend: made-up lines, more than one page of them so Show more shows.
// They are built by the same rules that word the real ones.
import type { GroupPermission } from "@/data/groupPermissions";
import { ROLE_CHANGES_PAGE, type RoleChangesBackend } from "@/data/roleChanges";
import { roleChangeLine, type RoleChangeRow } from "@/shared/roleChanges";

const PEOPLE = new Map([
  ["admin", "Local Admin"],
  ["zoe", "Zoe Dummyfield"],
  ["ethan", "Ethan Placeholder"],
  ["isaac", "Isaac Seedly"],
  ["amelia", "Amelia Demoski"],
]);
const GROUPS = new Map([
  ["a", "Group A"],
  ["b", "Group B"],
]);

type Change = Pick<RoleChangeRow, "change" | "profile_id" | "group_id"> & { permission?: GroupPermission; team?: string; actor?: string | null };

const CHANGES: Change[] = [
  { change: "leader_added", profile_id: "ethan", group_id: "a" },
  { change: "permission_added", profile_id: "isaac", group_id: "b", permission: "members", actor: "zoe" },
  { change: "team_permission_added", profile_id: null, group_id: "b", permission: "members", team: "Welcome", actor: "zoe" },
  { change: "prayer_team_joined", profile_id: "amelia", group_id: "a", actor: null },
  { change: "permission_removed", profile_id: "isaac", group_id: "b", permission: "members", actor: "zoe" },
  { change: "leader_removed", profile_id: "ethan", group_id: "a" },
];

const LINES = 60;
const HOUR = 60 * 60_000;

export function createDemoRoleChanges(now: number = Date.now()): RoleChangesBackend {
  const rows = Array.from({ length: LINES }, (_, at): RoleChangeRow => {
    const { permission = null, team = null, actor = "admin", ...change } = CHANGES[at % CHANGES.length];
    return {
      ...change,
      permission,
      team_name: team,
      actor_id: actor,
      id: `6e000000-0000-0000-0000-${String(at + 1).padStart(12, "0")}`,
      created_at: new Date(now - (at + 1) * 7 * HOUR).toISOString(),
    };
  });
  return {
    async roleChanges(viewer, after) {
      if (viewer.role !== "admin") return { lines: [], next: null };
      const from = after ? rows.findIndex((row) => row.id === after.id) + 1 : 0;
      const shown = rows.slice(from, from + ROLE_CHANGES_PAGE);
      const last = shown.at(-1);
      return {
        lines: shown.map((row) => roleChangeLine(row, PEOPLE, GROUPS, viewer.timeZone)),
        next: last && from + shown.length < rows.length ? { id: last.id, created_at: last.created_at } : null,
      };
    },
  };
}
