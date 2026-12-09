// Church admin's Groups for the demo backend. The groups, who is in each and who leads it are the
// backend's, so naming a leader here shows on the group's own pages too.
import type { WriteResult } from "@/data/backend";
import type { ChurchAdminBackend } from "@/data/churchAdminBackend";
import type { Viewer } from "@/data/types";
import { byName } from "@/shared/groupLeaders";
import { LAST_LEADER_MESSAGE } from "@/shared/lastLeader";
import { displayName, type NameParts } from "@/shared/names";

export type DemoChurchGroupsHooks = {
  groups: () => { id: string; name: string; description: string | null }[];
  roster: (groupId: string) => { profileId: string; leader: boolean }[];
  /** Approved people with a sign-in, whom a church admin may name. */
  people: () => string[];
  named: (id: string) => NameParts;
  setLeader: (profileId: string, groupId: string, leader: boolean) => void;
  /** Adds someone to the group as a leader. */
  joinAsLeader: (profileId: string, groupId: string) => void;
};

type GroupsPart = Pick<
  ChurchAdminBackend,
  "churchGroups" | "churchGroup" | "groupLeaderRoster" | "addGroupLeader" | "removeGroupLeader"
>;

export function createDemoChurchGroups(hooks: DemoChurchGroupsHooks): GroupsPart {
  const isAdmin = (viewer: Viewer) => viewer.role === "admin";
  const refused = (message: string): WriteResult => ({ ok: false, message });
  const leaderOf = (groupId: string, profileId: string) =>
    hooks.roster(groupId).some((m) => m.profileId === profileId && m.leader);

  return {
    async churchGroups(viewer) {
      if (!isAdmin(viewer)) return [];
      return hooks
        .groups()
        .map((g) => {
          const roster = hooks.roster(g.id);
          return {
            id: g.id,
            name: g.name,
            description: g.description || null,
            memberCount: roster.length,
            leaderNames: roster
              .filter((m) => m.leader)
              .map((m) => displayName(hooks.named(m.profileId)))
              .sort((a, b) => a.localeCompare(b)),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async churchGroup(viewer, groupId) {
      const group = isAdmin(viewer) ? hooks.groups().find((g) => g.id === groupId) : undefined;
      if (!group) return null;
      const people = hooks
        .roster(groupId)
        .map((m) => ({ id: m.profileId, leader: m.leader, name: displayName(hooks.named(m.profileId)) }))
        .sort((a, b) => Number(b.leader) - Number(a.leader) || a.name.localeCompare(b.name));
      return { id: group.id, name: group.name, description: group.description || null, people };
    },

    async groupLeaderRoster(viewer, groupId) {
      if (!isAdmin(viewer)) return { people: [], roles: new Map() };
      const roles = new Map(hooks.roster(groupId).map((m) => [m.profileId, m.leader ? ("leader" as const) : ("member" as const)]));
      // A current leader stays listed after a move to pending, so they can still be replaced.
      const leaders = [...roles].filter(([, role]) => role === "leader").map(([id]) => id);
      const people = [...new Set([...hooks.people(), ...leaders])].map((id) => {
        const { first_name, last_name, preferred_name, suffix } = hooks.named(id);
        return { id, first_name, last_name, preferred_name: preferred_name ?? null, suffix: suffix ?? null };
      });
      return { people: people.sort(byName), roles };
    },

    async addGroupLeader(viewer, groupId, profileId, inGroup) {
      const member = hooks.roster(groupId).some((m) => m.profileId === profileId);
      if (inGroup) {
        if (!isAdmin(viewer) || !member) return refused("Couldn't make them a leader. Reload the page and try again.");
        hooks.setLeader(profileId, groupId, true);
        return { ok: true };
      }
      if (member) return refused("They joined this group a moment ago. Reload the page and try again.");
      if (!isAdmin(viewer)) return refused("Couldn't add them as a leader. Reload the page and try again.");
      hooks.joinAsLeader(profileId, groupId);
      return { ok: true };
    },

    async removeGroupLeader(viewer, groupId, profileId) {
      if (!isAdmin(viewer) || !leaderOf(groupId, profileId)) {
        return refused("Couldn't remove them as a leader. Reload the page and try again.");
      }
      if (hooks.roster(groupId).filter((m) => m.leader).length <= 1) return refused(LAST_LEADER_MESSAGE);
      hooks.setLeader(profileId, groupId, false);
      return { ok: true };
    },
  };
}
