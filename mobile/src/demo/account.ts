// Settings for the demo backend: notification choices, feedback, the data download and
// account deletion. The demo build's web address is the live site, so nothing here
// makes a request; deleting an account runs the demo's own deletion.
import {
  FEEDBACK_EMPTY,
  FEEDBACK_MAX,
  reviewOf,
  type FeedbackKind,
} from "@/data/accountWrites";
import type { Backend } from "@/data/backend";
import type { HouseholdPerson } from "@/data/types";
import { LAST_CHURCH_ADMIN_MESSAGE, type DeletionSummary } from "@/shared/deletionCopy";
import { failureMessage } from "@/shared/errorCopy";
import type { NoticeChoices } from "@/shared/notificationChoices";

import type { DemoDeletionRoutine } from "./deletion";
import type { DemoHousehold } from "./types";

type DemoAccount = Pick<
  Backend,
  "noticeChoices" | "saveNoticeChoice" | "sendFeedback" | "exportOwnData" | "deletionReview" | "deleteOwnAccount"
>;

/** The signed-in demo person, as much of them as these calls read. */
export type DemoSelf = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  family_id: string | null;
  groups: { id: string; leader: boolean }[];
  admin: boolean;
};

/** What a new member starts with. */
const STARTING: NoticeChoices = {
  push_new_events: true,
  email_new_events: true,
  push_reminders: true,
  email_reminders: false,
  push_requests: true,
  email_requests: false,
  push_changes: true,
  email_changes: true,
  push_host_messages: true,
  email_host_messages: true,
  push_answers: true,
  email_answers: false,
  push_item_assignments: true,
  email_item_assignments: true,
  push_announcements: true,
  push_serving: true,
  push_team_requests: true,
  email_team_requests: true,
  push_supper_club: true,
  push_family_requests: true,
  email_family_requests: true,
  email_group_announcements: true,
  email_announcements: true,
  email_supper_club: true,
};

/** A household added in the session has a name and nothing else yet. */
type KnownHousehold = Pick<DemoHousehold, "id" | "family_name"> & {
  [K in Exclude<keyof DemoHousehold, "id" | "family_name">]: DemoHousehold[K] | null;
};

/** The demo church as its reads show it now, with this session's edits, joins and additions. */
export type DemoWorld = {
  household(id: string | null): KnownHousehold | undefined;
  peopleIn(householdId: string): HouseholdPerson[];
  groupName(id: string): string | undefined;
  /** Whether someone other than `selfId` leads the group. */
  ledByAnother(groupId: string, selfId: string): boolean;
  /** The funds this person receives; `recipient` is the second person's name, who would receive each next. */
  funds(profileId: string): { name: string; group: string; recipient: string | null }[];
};

const fullName = (p: { first_name: string | null; last_name: string | null }) =>
  [p.first_name, p.last_name].filter(Boolean).join(" ");

/** What the web's review would name for this person, from the demo church alone. */
export function demoDeletionSummary(self: DemoSelf, world: DemoWorld): DeletionSummary {
  const household = world.household(self.family_id);
  const others = household ? world.peopleIn(household.id).filter((p) => p.id !== self.id) : [];
  const shared = others.some((p) => !p.noAccount);
  const ledAlone = self.groups.filter((g) => g.leader && !world.ledByAnother(g.id, self.id));
  const funds = world.funds(self.id);
  return {
    name: fullName(self),
    // The demo church has one church admin.
    lastChurchAdmin: self.admin,
    platformOperator: false,
    groupContent: {
      kind: "names",
      fundsPassedOn: funds.flatMap(({ name, group, recipient }) => (recipient ? [{ name, group, recipient }] : [])),
      fundsNeedingRecipient: funds.flatMap(({ name, group, recipient }) => (recipient ? [] : [{ name, group }])),
      groupsLosingLeader: ledAlone.flatMap((g) => world.groupName(g.id) ?? []),
    },
    household: household
      ? { name: household.family_name, shared, entries: shared ? [] : others.map(fullName) }
      : null,
  };
}

export function createDemoAccount(me: () => DemoSelf, world: DemoWorld, deletions?: DemoDeletionRoutine): DemoAccount {
  const settings = new Map<string, NoticeChoices>();
  const feedback: { personId: string | null; type: FeedbackKind; message: string; created_at: string }[] = [];
  // Feedback already sent stays, without a name.
  deletions?.onDelete((profileId) => {
    settings.delete(profileId);
    for (const sent of feedback) if (sent.personId === profileId) sent.personId = null;
  });

  return {
    async noticeChoices() {
      return settings.get(me().id) ?? STARTING;
    },

    async saveNoticeChoice(_viewer, choice, value) {
      const self = me();
      settings.set(self.id, { ...(settings.get(self.id) ?? STARTING), [choice]: value });
      return { ok: true };
    },

    async sendFeedback(kind, message) {
      const trimmed = message.trim();
      if (!trimmed) return { ok: false, error: FEEDBACK_EMPTY };
      if (trimmed.length > FEEDBACK_MAX) return { ok: false, message: failureMessage("send your feedback") };
      feedback.push({ personId: me().id, type: kind, message: trimmed, created_at: new Date().toISOString() });
      return { ok: true };
    },

    async exportOwnData() {
      const self = me();
      const household = world.household(self.family_id) ?? null;
      const data = {
        profile: { first_name: self.first_name, last_name: self.last_name, email: self.email },
        household,
        household_entries: (household ? world.peopleIn(household.id) : []).filter((p) => p.noAccount).map((p) => ({
          first_name: p.first_name,
          last_name: p.last_name,
          relationship: p.relationship,
        })),
        groups: self.groups.map((g) => ({
          group: world.groupName(g.id) ?? null,
          role: g.leader ? "leader" : "member",
        })),
        teams: [],
        rsvps: [],
        event_item_sign_ups: [],
        event_item_household_sign_ups: [],
        event_items_added: [],
        supper_club_sign_ups: [],
        supper_club_replies: [],
        serving_turns: [],
        prayer_requests: [],
        prayer_comments: [],
        funds_you_receive: [],
        feedback: feedback
          .filter((f) => f.personId === self.id)
          .map(({ type, message, created_at }) => ({ type, message, created_at })),
        group_requests: [],
        access_requests: [],
      };
      return { ok: true, json: JSON.stringify(data, null, 2) };
    },

    async deletionReview() {
      return reviewOf(demoDeletionSummary(me(), world));
    },

    async deleteOwnAccount() {
      const self = me();
      // The demo church has one church admin.
      if (self.admin) return { kind: "failed", message: LAST_CHURCH_ADMIN_MESSAGE.self };
      deletions?.run(self.id);
      return { kind: "deleted", notice: null };
    },
  };
}
