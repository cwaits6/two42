// A leader's people pages for the demo backend: requests to join, invite links, labels and the
// Directory's member actions, held in memory so the simulator flow can approve, add and remove.
// Who is in which group, the people added and the labels are the backend's, so the Directory
// reads back what these pages write. The requesters and the links are the demo's own.
import type { WriteResult } from "@/data/backend";
import type { InviteLink, JoinRequest, Membership, NewPersonRequest, PeopleBackend } from "@/data/peopleBackend";
import { withDraftId } from "@/data/toDoItem";
import type { GroupMembership } from "@/data/types";
import { failureMessage } from "@/shared/errorCopy";
import { expiresAtFromPreset, maxUsesFromPreset } from "@/shared/invites";
import { NO_PENDING_TEXT } from "@/shared/joining";
import { labelFormErrors } from "@/shared/labelForm";
import { DUPLICATE_NAME } from "@/shared/labelsCopy";
import { LAST_LEADER_MESSAGE } from "@/shared/lastLeader";
import { memberSinceErrors, memberSinceParts, sameMemberSince, type MemberDates, type MemberSince } from "@/shared/memberSince";
import { validateWithoutAccountDraft } from "@/shared/memberWithoutAccount";
import { normalizePhone } from "@/shared/sanitize";
import { EMAIL_IN_USE } from "@/shared/withoutAccountResponse";
import { teamRequestRows, todoRows, type DraftRow, type TeamRequestCount } from "@/shared/servingCards";
import { todayIn } from "@/shared/servingDates";

import { DEMO_LABELS, type DemoLabel } from "./directoryExtras";
import { DEMO_GROUPS } from "./seedPeople";

const ZONE = "America/New_York";
const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);
const DAY_MS = 24 * 60 * 60 * 1000;

const HENRY = "a0000000-0000-0000-0000-000000000111";
const ZOE = "a0000000-0000-0000-0000-000000000116";
const HANNAH = "a0000000-0000-0000-0000-000000000122";
const ISAAC = "a0000000-0000-0000-0000-000000000118";

type HeldSince = Pick<MemberDates, "since" | "origin" | "changedBy">;

/** Member since for a few seeded people, by group then person; everyone else has none, as after the upgrade. */
function demoMemberSince(): Map<string, HeldSince> {
  return new Map<string, HeldSince>([
    [`${GROUP_A}:${HENRY}`, { since: { year: 2015, month: 9, day: null }, origin: "set", changedBy: HENRY }],
    [`${GROUP_B}:${HENRY}`, { since: { year: 2021, month: 1, day: 12 }, origin: "set", changedBy: HENRY }],
    [`${GROUP_B}:${ZOE}`, { since: { year: 2012, month: 3, day: null }, origin: "set", changedBy: ZOE }],
    [`${GROUP_B}:${HANNAH}`, { since: { year: 2019, month: 3, day: null }, origin: "set", changedBy: ZOE }],
    [`${GROUP_B}:${ISAAC}`, { since: null, origin: "cleared", changedBy: ISAAC }],
  ]);
}

/** The month every demo account shows as Joined two42. */
const DEMO_JOINED = { year: 2026, month: 10 };

type Requester = JoinRequest & { profileId: string };

const requester = (n: number, first: string, last: string, email: string | null, daysAgo: number): Requester => ({
  id: `9b000000-0000-0000-0000-00000000000${n}`,
  profileId: `9b000000-0000-0000-0001-00000000000${n}`,
  created_at: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
  first_name: first,
  last_name: last,
  preferred_name: null,
  suffix: null,
  email,
});

/** The labels the demo starts with: the directory's, and one in the leader's group. */
export function demoGroupLabels(): DemoLabel[] {
  return [
    ...DEMO_LABELS.map((label) => ({ ...label, members: [...label.members] })),
    { id: "9d000000-0000-0000-0000-000000000001", groupId: GROUP_B, name: "Tuesday table", color: "#7C9885", members: [] },
  ];
}

export type DemoProfile = { first_name: string; last_name: string; email: string | null; phone: string | null; hasLogin?: boolean };

export type DemoPeopleHooks = {
  me: () => string;
  /** Who is in the group now, and whether they lead it. */
  roster: (groupId: string) => { profileId: string; leader: boolean }[];
  /** Whether the person hides their details from the directory. */
  hidden: (profileId: string) => boolean;
  /** Whether the person was moved back to pending. */
  pending: (profileId: string) => boolean;
  signsIn: (profileId: string) => boolean;
  /** Whether the viewer manages the group's members, as a leader or with the permission. */
  manages: (groupId: string) => boolean;
  /** The ids of the groups the person is in now. */
  groupsOf: (profileId: string) => string[];
  /** The email addresses the demo church holds, but for the one person named. */
  emails: (except?: string) => string[];
  /** The labels the Directory filters by, which these pages change in place. */
  labels: DemoLabel[];
  join: (profileId: string, groupId: string) => void;
  leave: (profileId: string, groupId: string) => void;
  setLeader: (profileId: string, groupId: string, leader: boolean) => void;
  /** Adds a profile, or replaces the details of one these pages added. */
  savePerson: (profileId: string, person: DemoProfile) => void;
  /** The requests to join the group's teams that wait for the viewer's answer, by team. */
  teamRequests: (group: GroupMembership) => TeamRequestCount[];
  /** The group's announcements saved as drafts, newest first. */
  drafts: (groupId: string) => DraftRow[];
};

export function createDemoPeople(hooks: DemoPeopleHooks): PeopleBackend {
  const requests: Record<string, Requester[]> = {
    [GROUP_A]: [requester(1, "Paula", "Examplar", "paula.examplar@example.test", 2)],
    [GROUP_B]: [requester(2, "Rhea", "Samplewood", "rhea.samplewood@example.test", 1), requester(3, "Silas", "Mockford", null, 3)],
  };
  const invites: Record<string, (InviteLink & { creatorId: string })[]> = {
    [GROUP_B]: [
      {
        id: "9c000000-0000-0000-0000-000000000001",
        token: "demo-group-b-invite",
        requires_approval: false,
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
  const newPeople: Record<string, NewPersonRequest[]> = {
    [GROUP_B]: [
      {
        id: "9b000000-0000-0000-0002-000000000001",
        created_at: new Date(Date.now() - DAY_MS).toISOString(),
        name: "Nora Placeholder",
        email: "nora.placeholder@example.test",
      },
    ],
  };
  const noAccount: string[] = [];
  const membershipIds = new Map<string, string>();
  let next = 0;
  const newId = (prefix: string) => `${prefix}000000-0000-0000-0001-${String(++next).padStart(12, "0")}`;
  const idOf = (groupId: string, profileId: string) => {
    const key = `${groupId}:${profileId}`;
    let id = membershipIds.get(key);
    if (!id) membershipIds.set(key, (id = newId("9e")));
    return id;
  };

  const membersOf = (groupId: string): Membership[] =>
    hooks.roster(groupId).map(({ profileId, leader }) => ({ id: idOf(groupId, profileId), profileId, role: leader ? "leader" : "member" }));
  const membershipOf = (groupId: string, membershipId: string) => membersOf(groupId).find((m) => m.id === membershipId);
  const leadersOf = (groupId: string) => membersOf(groupId).filter((m) => m.role === "leader").length;
  const labelsOf = (groupId: string) => hooks.labels.filter((l) => l.groupId === groupId);
  const shown = (label: DemoLabel) => ({ id: label.id, name: label.name, color: label.color });
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const sameName = (groupId: string, name: string, except?: string) =>
    labelsOf(groupId).some((l) => l.id !== except && l.name.trim().toLowerCase() === name.trim().toLowerCase());
  const emailTaken = (email: string | null, except?: string) => email !== null && hooks.emails(except).includes(email);
  const memberSince = demoMemberSince();
  const today = () => todayIn(ZONE);
  const join = (groupId: string, profileId: string) => {
    if (hooks.roster(groupId).some((m) => m.profileId === profileId)) return;
    hooks.join(profileId, groupId);
    const [year, month, day] = today().split("-").map(Number);
    memberSince.set(`${groupId}:${profileId}`, { since: { year, month, day }, origin: "filled", changedBy: null });
  };
  /** As is_group_member() and is_group_leader(): a pending viewer is neither. */
  const viewerIn = (groupId: string) => {
    const mine = hooks.pending(hooks.me()) ? undefined : hooks.roster(groupId).find((m) => m.profileId === hooks.me());
    return { member: !!mine, leader: !!mine?.leader };
  };

  return {
    async groupToDo(_viewer, group) {
      const teamRequests = hooks.teamRequests(group);
      if (!group.isLeader) return teamRequestRows(teamRequests, group.groupId);
      const waiting = (requests[group.groupId] ?? []).length + (newPeople[group.groupId] ?? []).length;
      const drafts = hooks.drafts(group.groupId);
      return withDraftId(todoRows(waiting, teamRequests, [], [], drafts, group.groupId, todayIn(ZONE)), drafts);
    },

    async joinRequests(_viewer, groupId) {
      return {
        requests: (requests[groupId] ?? []).map(({ profileId: _, ...request }) => request),
        newPeople: [...(newPeople[groupId] ?? [])],
        emptyText: NO_PENDING_TEXT,
      };
    },

    async reviewJoinRequest(requestId, approve) {
      for (const [groupId, waiting] of Object.entries(requests)) {
        const found = waiting.find((r) => r.id === requestId);
        if (!found) continue;
        requests[groupId] = waiting.filter((r) => r.id !== requestId);
        if (approve) {
          hooks.savePerson(found.profileId, { first_name: found.first_name ?? "", last_name: found.last_name ?? "", email: found.email, phone: null, hasLogin: true });
          join(groupId, found.profileId);
        }
        return { ok: true };
      }
      return { ok: false, message: "That request is no longer pending.", gone: true };
    },

    async reviewNewPersonRequest(groupId, requestId, approve) {
      const waiting = newPeople[groupId] ?? [];
      if (!waiting.some((r) => r.id === requestId)) return { ok: false, message: "That request is no longer pending.", gone: true };
      newPeople[groupId] = waiting.filter((r) => r.id !== requestId);
      return { ok: true, outcome: approve ? "signup_sent" : "declined" };
    },

    async setInviteAskFirst(groupId, inviteId, askFirst) {
      const found = (invites[groupId] ?? []).find((i) => i.id === inviteId && i.revoked_at === null);
      if (!found) return { ok: false, message: "Couldn't change the link. Try again." };
      found.requires_approval = askFirst;
      return { ok: true };
    },

    async inviteLinks(_viewer, groupId) {
      return (invites[groupId] ?? []).map(({ creatorId: _, ...invite }) => ({ ...invite }));
    },

    async addInviteLink(_viewer, groupId, expiry, uses, askFirst) {
      const invite = {
        id: newId("9c"),
        token: `demo-${next}-${groupId.slice(-4)}`,
        requires_approval: askFirst,
        created_at: new Date().toISOString(),
        expires_at: expiresAtFromPreset(expiry, new Date()),
        max_uses: maxUsesFromPreset(uses),
        revoked_at: null,
        uses: 0,
        creator: null,
        creatorId: hooks.me(),
      };
      (invites[groupId] ??= []).unshift(invite);
      const { creatorId: _, ...shownInvite } = invite;
      return { ok: true, invite: shownInvite };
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
      const members = new Set(membersOf(groupId).map((m) => m.profileId));
      return labelsOf(groupId)
        .map((label) => ({ ...shown(label), members: label.members.filter((id) => members.has(id)).length }))
        .sort(byName);
    },

    async addLabel(_viewer, groupId, name, color) {
      const errors = labelFormErrors({ name, color });
      if (errors.name) return { ok: false, field: "name", message: errors.name };
      if (errors.color) return { ok: false, message: errors.color };
      if (sameName(groupId, name)) return { ok: false, field: "name", message: DUPLICATE_NAME };
      hooks.labels.push({ id: newId("9d"), groupId, name: name.trim(), color, members: [] });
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
      const at = hooks.labels.findIndex((l) => l.groupId === groupId && l.id === labelId);
      if (at < 0) return { ok: false, message: "Couldn't delete the label. Try again." };
      hooks.labels.splice(at, 1);
      return { ok: true };
    },

    async memberAdmin(_viewer, groupId) {
      const held = membersOf(groupId);
      const labels = labelsOf(groupId);
      const applied: Record<string, string[]> = {};
      for (const { profileId } of held) {
        const ids = labels.filter((l) => l.members.includes(profileId)).map((l) => l.id);
        if (ids.length) applied[profileId] = ids;
      }
      return { memberships: held, labels: labels.map(shown).sort(byName), applied, noAccount: [...noAccount] };
    },

    async addGroupMember(_viewer, groupId, profileId) {
      if (membersOf(groupId).some((m) => m.profileId === profileId)) return { ok: false, message: "Already in this group." };
      join(groupId, profileId);
      return { ok: true };
    },

    async addMemberWithoutAccount(groupId, draft) {
      const errors = validateWithoutAccountDraft(draft);
      if (Object.keys(errors).length > 0) return { added: false, errors };
      const id = newId("9a");
      const email = draft.email.trim().toLowerCase() || null;
      const taken = emailTaken(email);
      hooks.savePerson(id, {
        first_name: draft.firstName.trim(),
        last_name: draft.lastName.trim(),
        email: taken ? null : email,
        phone: normalizePhone(draft.phone),
      });
      noAccount.push(id);
      join(groupId, id);
      return { added: true, id, errors: taken ? { email: EMAIL_IN_USE } : null };
    },

    async inviteMemberWithoutAccount(_groupId, profileId) {
      // The demo sends nothing; it answers as the web app would.
      return noAccount.includes(profileId) ? { ok: true } : { ok: false, message: failureMessage("send the invite", 404) };
    },

    async saveMemberWithoutAccount(_groupId, profileId, draft) {
      const email = draft.email.trim().toLowerCase() || null;
      if (emailTaken(email, profileId)) return { email: "Someone in this church already uses that email." };
      if (noAccount.includes(profileId)) {
        hooks.savePerson(profileId, {
          first_name: draft.firstName.trim(),
          last_name: draft.lastName.trim(),
          email,
          phone: normalizePhone(draft.phone),
        });
      }
      return null;
    },

    async setMemberRole(_viewer, groupId, membershipId, role) {
      const membership = membershipOf(groupId, membershipId);
      if (!membership) return { ok: false, message: "Could not change the role." };
      if (membership.role === "leader" && role !== "leader" && leadersOf(groupId) === 1) return { ok: false, message: LAST_LEADER_MESSAGE };
      hooks.setLeader(membership.profileId, groupId, role === "leader");
      return { ok: true };
    },

    async setMemberLabels(_viewer, groupId, membershipId, add, remove) {
      const membership = membershipOf(groupId, membershipId);
      if (!membership) return { ok: false, message: "Could not apply the label.", added: [], removed: [] };
      for (const label of labelsOf(groupId)) {
        const on = label.members.includes(membership.profileId);
        if (add.includes(label.id) && !on) label.members.push(membership.profileId);
        if (remove.includes(label.id) && on) label.members = label.members.filter((id) => id !== membership.profileId);
      }
      return { ok: true };
    },

    async labelMembers(_viewer, groupId, membershipIds, labelId, on) {
      const refused = { ok: false as const, message: on ? "Could not apply the label." : "Could not remove the label." };
      const label = labelsOf(groupId).find((l) => l.id === labelId);
      const people = membershipIds.map((id) => membershipOf(groupId, id)?.profileId);
      if (!hooks.manages(groupId) || !label) return refused;
      if (on) {
        // One statement on the server, so one person who has left refuses it for all of them.
        if (people.includes(undefined)) return refused;
        label.members = [...new Set([...label.members, ...people.filter((id) => id !== undefined)])];
        return { ok: true };
      }
      if (!label.members.some((id) => people.includes(id))) return refused;
      label.members = label.members.filter((id) => !people.includes(id));
      return { ok: true };
    },

    async removeGroupMember(_viewer, groupId, membershipId) {
      const membership = membershipOf(groupId, membershipId);
      if (!membership) return { ok: false, message: "Could not remove this member." };
      if (membership.role === "leader" && leadersOf(groupId) === 1) return { ok: false, message: LAST_LEADER_MESSAGE };
      for (const label of labelsOf(groupId)) label.members = label.members.filter((id) => id !== membership.profileId);
      membershipIds.delete(`${groupId}:${membership.profileId}`);
      memberSince.delete(`${groupId}:${membership.profileId}`);
      hooks.leave(membership.profileId, groupId);
      return { ok: true };
    },

    async groupDates(_viewer, groupId) {
      const { member, leader } = viewerIn(groupId);
      const found: Record<string, MemberDates> = {};
      if (!member) return found;
      for (const { profileId } of hooks.roster(groupId)) {
        if (hooks.hidden(profileId) || hooks.pending(profileId)) continue;
        const held = memberSince.get(`${groupId}:${profileId}`);
        found[profileId] = {
          since: held?.since ?? null,
          origin: leader ? (held?.origin ?? null) : null,
          changedBy: leader ? (held?.changedBy ?? null) : null,
          joined: leader && hooks.signsIn(profileId) ? DEMO_JOINED : null,
        };
      }
      return found;
    },

    async ownMemberSince() {
      const found: Record<string, MemberSince | null> = {};
      if (hooks.pending(hooks.me())) return found;
      for (const groupId of hooks.groupsOf(hooks.me())) {
        found[groupId] = memberSince.get(`${groupId}:${hooks.me()}`)?.since ?? null;
      }
      return found;
    },

    async saveMemberSince(_viewer, groupId, profileId, date) {
      const { member, leader } = viewerIn(groupId);
      const own = profileId === hooks.me();
      const inGroup = hooks.roster(groupId).some((m) => m.profileId === profileId);
      if (!inGroup || !((own && member) || (leader && (own || !hooks.hidden(profileId))))) {
        return { ok: false, message: "Couldn't save Member since. Try again." };
      }
      const errors = memberSinceErrors(memberSinceParts(date), today());
      const message = Object.values(errors)[0];
      if (message) return { ok: false, message, errors };
      const key = `${groupId}:${profileId}`;
      const held = memberSince.get(key);
      // Saving what is already there is not an edit, as in member_since_save().
      if (date === null ? !held || held.origin === "cleared" : sameMemberSince(held?.since ?? null, date)) return { ok: true };
      memberSince.set(key, { since: date, origin: date ? "set" : "cleared", changedBy: hooks.me() });
      return { ok: true };
    },
  };
}
