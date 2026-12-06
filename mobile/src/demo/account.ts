// Settings for the demo backend: email switches, feedback, the data download and
// account deletion. The demo build's web address is the live site, so nothing here
// makes a request; deleting an account changes nothing at all.
import {
  FEEDBACK_EMPTY,
  FEEDBACK_MAX,
  reviewOf,
  type EmailSettings,
  type FeedbackKind,
} from "@/data/accountWrites";
import type { Backend } from "@/data/backend";
import type { DeletionSummary } from "@/shared/deletionCopy";
import { failureMessage } from "@/shared/errorCopy";

import { DEMO_GROUPS, DEMO_HOUSEHOLDS, DEMO_PEOPLE } from "./seedPeople";
import type { DemoHousehold } from "./types";

type DemoAccount = Pick<
  Backend,
  "emailSettings" | "saveEmailSetting" | "sendFeedback" | "exportOwnData" | "deletionReview" | "deleteOwnAccount"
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

const ALL_ON: EmailSettings = { email_announcements: true, email_event_reminders: true, email_supper_club: true };

/** A household added in the session has a name and nothing else yet. */
type KnownHousehold = Pick<DemoHousehold, "id" | "family_name"> & {
  [K in Exclude<keyof DemoHousehold, "id" | "family_name">]: DemoHousehold[K] | null;
};
type HouseholdLookup = (id: string | null) => KnownHousehold | undefined;

const seededHousehold: HouseholdLookup = (id) => DEMO_HOUSEHOLDS.find((h) => h.id === id);

const fullName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`;

/** What the web's review would name for this person, from the fixtures alone. */
export function demoDeletionSummary(self: DemoSelf, householdOf: HouseholdLookup = seededHousehold): DeletionSummary {
  const household = householdOf(self.family_id);
  const others = DEMO_PEOPLE.filter((p) => p.family_id === self.family_id && p.id !== self.id);
  const shared = others.some((p) => p.email);
  const led = self.groups.filter((g) => g.leader).map((g) => g.id);
  const ledAlone = led.filter(
    (id) => !DEMO_PEOPLE.some((p) => p.id !== self.id && p.groups.some((g) => g.id === id && g.leader)),
  );
  return {
    name: fullName(self),
    // The demo church has one church admin.
    lastChurchAdmin: self.admin,
    platformOperator: false,
    groupContent: {
      kind: "names",
      fundsPassedOn: [],
      fundsNeedingRecipient: [],
      groupsLosingLeader: DEMO_GROUPS.filter((g) => ledAlone.includes(g.id)).map((g) => g.name),
    },
    household: household
      ? { name: household.family_name, shared, entries: shared ? [] : others.map(fullName) }
      : null,
  };
}

export function createDemoAccount(me: () => DemoSelf, householdOf: HouseholdLookup = seededHousehold): DemoAccount {
  const settings = new Map<string, EmailSettings>();
  const feedback: { personId: string; type: FeedbackKind; message: string; created_at: string }[] = [];

  return {
    async emailSettings() {
      return settings.get(me().id) ?? ALL_ON;
    },

    async saveEmailSetting(_viewer, key, value) {
      const self = me();
      settings.set(self.id, { ...(settings.get(self.id) ?? ALL_ON), [key]: value });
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
      const household = householdOf(self.family_id) ?? null;
      const data = {
        profile: { first_name: self.first_name, last_name: self.last_name, email: self.email },
        household,
        household_entries: DEMO_PEOPLE.filter((p) => p.family_id === self.family_id && !p.email).map((p) => ({
          first_name: p.first_name,
          last_name: p.last_name,
          relationship: p.relationship,
        })),
        groups: self.groups.map((g) => ({
          group: DEMO_GROUPS.find((group) => group.id === g.id)?.name ?? null,
          role: g.leader ? "leader" : "member",
        })),
        teams: [],
        rsvps: [],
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
      return reviewOf(demoDeletionSummary(me(), householdOf));
    },

    async deleteOwnAccount() {
      return { kind: "deleted", notice: null };
    },
  };
}
