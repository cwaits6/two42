// A leader's people pages for the demo backend: requests to join, invite links, labels and the
// Directory's member actions, held in memory so the simulator flow can approve, add and remove.
// The requesters and the links are the demo's own; the labels start from the directory's.
import type { WriteResult } from "@/data/backend";
import type {
  GroupLabel,
  InviteLink,
  JoinRequest,
  Membership,
  MemberRole,
  PeopleBackend,
} from "@/data/peopleBackend";
import { expiresAtFromPreset, maxUsesFromPreset } from "@/shared/invites";
import { NO_PENDING_TEXT } from "@/shared/joining";
import { labelFormErrors } from "@/shared/labelForm";
import { DUPLICATE_NAME } from "@/shared/labelsCopy";
import { LAST_LEADER_MESSAGE } from "@/shared/lastLeader";
import { validateWithoutAccountDraft } from "@/shared/memberWithoutAccount";
import { EMAIL_IN_USE } from "@/shared/withoutAccountResponse";
import { todoRows } from "@/shared/servingCards";
import { todayIn } from "@/shared/servingDates";

import { DEMO_LABELS } from "./directoryExtras";
import { DEMO_GROUPS } from "./seedPeople";

const ZONE = "America/New_York";
const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);
const DAY_MS = 24 * 60 * 60 * 1000;

const requester = (id: string, first: string, last: string, email: string | null, daysAgo: number): JoinRequest => ({
  id,
  created_at: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
  email,
});

export type DemoPeopleHooks = {
  me: () => string;
  /** Who the seed puts in the group, and whether they lead it. */
  roster: (groupId: string) => { profileId: string; leader: boolean }[];
  /** The email addresses the demo church already holds. */
  emails: () => string[];
};

export function createDemoPeople(hooks: DemoPeopleHooks): PeopleBackend {
  const requests: Record<string, JoinRequest[]> = {
    [GROUP_A]: [requester("9b000000-0000-0000-0000-000000000001", "Paula", "Examplar", "paula.examplar@example.test", 2)],
    [GROUP_B]: [
      requester("9b000000-0000-0000-0000-000000000002", "Rhea", "Samplewood", "rhea.samplewood@example.test", 1),
      requester("9b000000-0000-0000-0000-000000000003", "Silas", "Mockford", null, 3),
    ],
  };
  const invites: Record<string, (InviteLink & { creatorId: string })[]> = {
    [GROUP_B]: [
      {
        id: "9c000000-0000-0000-0000-000000000001",
        token: "demo-group-b-invite",
        created_at: new Date(Date.now() - 5 * DAY_MS).toISOString(),
        expires_at: null,
        max_uses: null,
        revoked_at: null,
        uses: 2,
        creator: { first_name: "Zoe", last_name: "Dummyfield", preferred_name: null, suffix: null },
        creatorId: "a0000000-0000-0000-0000-000000000116",
      },
    ],
  };
  const labels: Record<string, GroupLabel[]> = {
    [GROUP_A]: DEMO_LABELS.filter((l) => l.groupId === GROUP_A).map(({ id, name, color }) => ({ id, name, color })),
    [GROUP_B]: [{ id: "9d000000-0000-0000-0000-000000000001", name: "Tuesday table", color: "#7C9885" }],
  };
  const memberships = new Map<string, Membership[]>();
  const applied = new Map<string, Set<string>>();
  const noAccount: { id: string; email: string | null }[] = [];
  let next = 0;
  const newId = (prefix: string) => `${prefix}000000-0000-0000-0001-${String(++next).padStart(12, "0")}`;

  /** The group's memberships, built from the seed the first time they are read. */
  const membersOf = (groupId: string): Membership[] => {
    let held = memberships.get(groupId);
    if (!held) {
      held = hooks.roster(groupId).map(({ profileId, leader }) => ({
        id: newId("9e"),
        profileId,
        role: (leader ? "leader" : "member") as MemberRole,
      }));
      for (const label of DEMO_LABELS.filter((l) => l.groupId === groupId)) {
        for (const profileId of label.members) {
          const membership = held.find((m) => m.profileId === profileId);
          if (membership) applied.set(membership.id, new Set([...(applied.get(membership.id) ?? []), label.id]));
        }
      }
      memberships.set(groupId, held);
    }
    return held;
  };
  const leadersOf = (groupId: string) => membersOf(groupId).filter((m) => m.role === "leader").length;
  const labelsOf = (groupId: string) => (labels[groupId] ??= []);
  const sameName = (groupId: string, name: string, except?: string) =>
    labelsOf(groupId).some((l) => l.id !== except && l.name.trim().toLowerCase() === name.trim().toLowerCase());

  return {
    async groupToDo(_viewer, group) {
      if (!group.isLeader) return [];
      return todoRows((requests[group.groupId] ?? []).length, [], [], [], group.groupId, todayIn(ZONE));
    },

    async joinRequests(_viewer, groupId) {
      return { requests: [...(requests[groupId] ?? [])], emptyText: NO_PENDING_TEXT };
    },

    async reviewJoinRequest(requestId, approve) {
      for (const [groupId, waiting] of Object.entries(requests)) {
        const found = waiting.find((r) => r.id === requestId);
        if (!found) continue;
        requests[groupId] = waiting.filter((r) => r.id !== requestId);
        if (approve) membersOf(groupId).push({ id: newId("9f"), profileId: requestId, role: "member" });
        return { ok: true };
      }
      return { ok: false, message: "That request is no longer pending.", gone: true };
    },

    async inviteLinks(_viewer, groupId) {
      return (invites[groupId] ?? []).map(({ creatorId: _, ...invite }) => ({ ...invite }));
    },

    async addInviteLink(_viewer, groupId, expiry, uses) {
      const invite = {
        id: newId("9c"),
        token: `demo-${next}-${groupId.slice(-4)}`,
        created_at: new Date().toISOString(),
        expires_at: expiresAtFromPreset(expiry, new Date()),
        max_uses: maxUsesFromPreset(uses),
        revoked_at: null,
        uses: 0,
        creator: null,
        creatorId: hooks.me(),
      };
      (invites[groupId] ??= []).unshift(invite);
      const { creatorId: _, ...shown } = invite;
      return { ok: true, invite: shown };
    },

    async revokeInviteLink(inviteId) {
      for (const list of Object.values(invites)) {
        const found = list.find((i) => i.id === inviteId);
        if (!found) continue;
        found.revoked_at ??= new Date().toISOString();
        return { ok: true, revokedAt: found.revoked_at };
      }
      return { ok: false, message: "Couldn't revoke the link. Try again." };
    },

    async groupLabels(_viewer, groupId) {
      const ids = new Set(membersOf(groupId).map((m) => m.id));
      return [...labelsOf(groupId)]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((label) => ({
          ...label,
          members: [...applied].filter(([membershipId, held]) => ids.has(membershipId) && held.has(label.id)).length,
        }));
    },

    async addLabel(_viewer, groupId, name, color) {
      const errors = labelFormErrors({ name, color });
      if (errors.name) return { ok: false, field: "name", message: errors.name };
      if (errors.color) return { ok: false, message: errors.color };
      if (sameName(groupId, name)) return { ok: false, field: "name", message: DUPLICATE_NAME };
      labelsOf(groupId).push({ id: newId("9d"), name: name.trim(), color });
      return { ok: true };
    },

    async saveLabel(_viewer, groupId, labelId, name, color) {
      const errors = labelFormErrors({ name, color });
      if (errors.name) return { ok: false, field: "name", message: errors.name };
      if (errors.color) return { ok: false, message: errors.color };
      const label = labelsOf(groupId).find((l) => l.id === labelId);
      if (!label) return { ok: false, message: "Couldn't save the label. Try again." };
      if (sameName(groupId, name, labelId)) return { ok: false, field: "name", message: DUPLICATE_NAME };
      label.name = name.trim();
      label.color = color;
      return { ok: true };
    },

    async deleteLabel(_viewer, groupId, labelId): Promise<WriteResult> {
      if (!labelsOf(groupId).some((l) => l.id === labelId)) return { ok: false, message: "Couldn't delete the label. Try again." };
      labels[groupId] = labelsOf(groupId).filter((l) => l.id !== labelId);
      for (const held of applied.values()) held.delete(labelId);
      return { ok: true };
    },

    async memberAdmin(_viewer, groupId) {
      const held = membersOf(groupId);
      const byProfile: Record<string, string[]> = {};
      for (const membership of held) {
        const ids = applied.get(membership.id);
        if (ids?.size) byProfile[membership.profileId] = [...ids];
      }
      return {
        memberships: held.map((m) => ({ ...m })),
        labels: [...labelsOf(groupId)].sort((a, b) => a.name.localeCompare(b.name)),
        applied: byProfile,
        noAccount: noAccount.map((p) => p.id),
      };
    },

    async addGroupMember(_viewer, groupId, profileId) {
      if (membersOf(groupId).some((m) => m.profileId === profileId)) return { ok: false, message: "Already in this group." };
      membersOf(groupId).push({ id: newId("9f"), profileId, role: "member" });
      return { ok: true };
    },

    async addMemberWithoutAccount(groupId, draft) {
      const errors = validateWithoutAccountDraft(draft);
      if (Object.keys(errors).length > 0) return { added: false, errors };
      const id = newId("9a");
      const email = draft.email.trim() || null;
      const taken = email !== null && [...hooks.emails(), ...noAccount.map((p) => p.email)].includes(email.toLowerCase());
      noAccount.push({ id, email: taken ? null : email?.toLowerCase() ?? null });
      membersOf(groupId).push({ id: newId("9f"), profileId: id, role: "member" });
      return { added: true, errors: taken ? { email: EMAIL_IN_USE } : null };
    },

    async saveMemberWithoutAccount(_groupId, profileId, draft) {
      const person = noAccount.find((p) => p.id === profileId);
      const email = draft.email.trim().toLowerCase() || null;
      if (email !== null && [...hooks.emails(), ...noAccount.filter((p) => p.id !== profileId).map((p) => p.email)].includes(email)) {
        return { email: "Someone in this church already uses that email." };
      }
      if (person) person.email = email;
      return null;
    },

    async setMemberRole(_viewer, groupId, membershipId, role) {
      const membership = membersOf(groupId).find((m) => m.id === membershipId);
      if (!membership) return { ok: false, message: "Could not change the role." };
      if (membership.role === "leader" && role !== "leader" && leadersOf(groupId) === 1) return { ok: false, message: LAST_LEADER_MESSAGE };
      membership.role = role;
      return { ok: true };
    },

    async setMemberLabels(_viewer, groupId, membershipId, add, remove) {
      if (!membersOf(groupId).some((m) => m.id === membershipId)) return { ok: false, message: "Could not apply the label." };
      const held = applied.get(membershipId) ?? new Set<string>();
      for (const id of add) if (labelsOf(groupId).some((l) => l.id === id)) held.add(id);
      for (const id of remove) held.delete(id);
      applied.set(membershipId, held);
      return { ok: true };
    },

    async removeGroupMember(_viewer, groupId, membershipId) {
      const held = membersOf(groupId);
      const membership = held.find((m) => m.id === membershipId);
      if (!membership) return { ok: false, message: "Could not remove this member." };
      if (membership.role === "leader" && leadersOf(groupId) === 1) return { ok: false, message: LAST_LEADER_MESSAGE };
      memberships.set(
        groupId,
        held.filter((m) => m.id !== membershipId),
      );
      applied.delete(membershipId);
      return { ok: true };
    },
  };
}
