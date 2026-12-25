import type { EventHostsBackend } from "@/data/eventHosts";
import type { Event } from "@/data/types";
import { ADD_FAILED, REMOVE_FAILED, type HostPerson } from "@/shared/coHosts";

/** Hosts on the demo's own list: who made each event, and its co-hosts, kept on the event or its series. */
export function createDemoEventHosts({
  events,
  makers,
  coHosts = new Map(),
  makerHidden = new Set(),
  me,
  manages,
  person,
  members,
}: {
  events: Event[];
  /** The person who made each event, by event. */
  makers: Map<string, string>;
  /** Each event's co-hosts, by event. */
  coHosts?: Map<string, string[]>;
  /** The events whose maker chose not to show as a host. */
  makerHidden?: Set<string>;
  me: () => string;
  /** Whether the signed-in person holds Manage calendar in the group. */
  manages: (groupId: string) => boolean;
  person: (id: string) => HostPerson;
  /** The group's approved members, by last name. */
  members: (groupId: string) => HostPerson[];
}): EventHostsBackend {
  const rootOf = (eventId: string) => events.find((e) => e.id === eventId)?.series_id ?? eventId;
  const access = (groupId: string, eventId: string) => {
    const root = rootOf(eventId);
    const isMember = members(groupId).some((p) => p.id === me());
    const canDelete = manages(groupId) || (isMember && makers.get(root) === me());
    return { canDelete, canEdit: canDelete || (isMember && (coHosts.get(root) ?? []).includes(me())) };
  };

  return {
    async eventHosts(_viewer, groupId, eventId) {
      const inGroup = new Set(members(groupId).map((p) => p.id));
      const maker = makers.get(eventId);
      return {
        maker: maker ? { id: maker, person: person(maker) } : null,
        makerShown: !makerHidden.has(eventId),
        coHosts: (coHosts.get(eventId) ?? []).filter((id) => inGroup.has(id)).map((id) => ({ id, person: person(id) })),
      };
    },
    async eventAccess(_viewer, groupId, eventId) {
      return access(groupId, eventId);
    },
    async coHostCandidates(_viewer, groupId) {
      return members(groupId);
    },
    async addCoHost(_viewer, groupId, eventId, profileId) {
      const allowed = access(groupId, eventId).canDelete && members(groupId).some((p) => p.id === profileId);
      if (!allowed || makers.get(eventId) === profileId) return { ok: false, message: ADD_FAILED };
      coHosts.set(eventId, [...(coHosts.get(eventId) ?? []).filter((id) => id !== profileId), profileId]);
      return { ok: true };
    },
    async removeCoHost(_viewer, groupId, eventId, profileId) {
      const held = coHosts.get(eventId) ?? [];
      if (!access(groupId, eventId).canDelete || !held.includes(profileId)) return { ok: false, message: REMOVE_FAILED };
      coHosts.set(eventId, held.filter((id) => id !== profileId));
      return { ok: true };
    },
  };
}
