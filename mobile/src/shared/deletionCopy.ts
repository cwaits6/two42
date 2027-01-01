// Copied from lib/account/deletionCopy.ts in the web app; keep the two in step.
export type DeletionViewer = "self" | "church_admin";

interface NamedFund {
  name: string;
  group: string;
}

/** Funds and groups, by name for the person themself and only counted for a church admin. */
export type DeletionGroupContent =
  | {
      kind: "names";
      /** Go to the second person, off Give until a leader confirms them. */
      fundsPassedOn: (NamedFund & { recipient: string })[];
      /** No second person in the group, so they stay with nobody to receive them. */
      fundsNeedingRecipient: NamedFund[];
      /** Groups this person is the only leader of. */
      groupsLosingLeader: string[];
    }
  | { kind: "counts"; fundsPassedOn: number; fundsNeedingRecipient: number; groupsLosingLeader: number };

export interface DeletionSummary {
  name: string;
  lastChurchAdmin: boolean;
  platformOperator: boolean;
  groupContent: DeletionGroupContent;
  /** `shared` households stay. A household with no one else left goes, with `entries`. */
  household: { name: string; shared: boolean; entries: string[] } | null;
}

export type DeletionSubject = "self" | "other";

export const LAST_CHURCH_ADMIN_MESSAGE: Record<DeletionSubject, string> = {
  self: "A church needs at least one church admin, so add another before deleting your account.",
  other: "A church needs at least one church admin, so add another before deleting this account.",
};

export const PLATFORM_OPERATOR_MESSAGE: Record<DeletionSubject, string> = {
  self: "A platform operator's account can't be deleted here. Remove your operator access first.",
  other: "A platform operator's account can't be deleted here. Their operator access has to be removed first.",
};

/** A 409 from either delete route says which refusal it is. */
export function refusalMessage(error: unknown, subject: DeletionSubject): string | undefined {
  if (error === "last_church_admin") return LAST_CHURCH_ADMIN_MESSAGE[subject];
  if (error === "platform_operator") return PLATFORM_OPERATOR_MESSAGE[subject];
  return undefined;
}

/**
 * For a response that means there's nothing left to delete: someone else got there
 * first, or a self-delete's session ended with its account. A 401 for a person acting
 * on someone else is only their own expired session.
 */
export function alreadyGoneMessage(status: number, subject: DeletionSubject): string | undefined {
  if (status === 404) {
    return subject === "self" ? "Your account is already deleted." : "That account is already deleted.";
  }
  if (status === 401 && subject === "self") return "You're signed out.";
  return undefined;
}

export function photosNotRemovedMessage(count: number, subject: DeletionSubject): string {
  const photos = count === 1 ? "1 photo is" : `${count} photos are`;
  return subject === "self"
    ? `Your account is deleted, but ${photos} still stored. Ask your church admin to have them removed.`
    : `The account is deleted, but ${photos} still stored and need removing by hand.`;
}

export const DOWNLOAD_COVERS =
  "The file holds your profile, your household and anyone listed in it without their own account, your groups, RSVPs, the notes, food needs and answers you gave with them, the messages you sent about events as a host and the ones hosts sent you, for the groups you are in now, the notes you sent when you changed, cancelled or restored an event, serving turns, Supper club sign-ups with their address and food notes, Supper club replies, prayer requests, comments on prayer requests, comments on and reactions to announcements, the funds you receive, your feedback, your requests for a new group, your requests to join a team, your family links and the requests you sent or got, the message you sent with your request for access, and the conversations you're in in Messages, with when you joined each and the phones you use it on.";

export const DOWNLOAD_LEAVES_OUT =
  "It doesn't include your photo, prayers you responded to, funds you're second on, events you co-host, requests to join a group, your teacher listing, your calendar links, anything you added for a group, like events and announcements, or what was said in Messages, which only your phone can open: export that in the iPhone app.";

export interface DeletionCopy {
  title: string;
  description: string;
  goes: string[];
  stays: string[];
  confirmLabel: string;
  pendingLabel: string;
}

function householdGoes(household: NonNullable<DeletionSummary["household"]>): string {
  const base = `The ${household.name} household`;
  return household.entries.length > 0
    ? `${base}, and the people listed in it: ${household.entries.join(", ")}`
    : base;
}

const UNTIL_CONFIRMED = "off Give until a leader confirms it";
const UNTIL_ASSIGNED = "off Give until a leader chooses who receives it and confirms it";

function counted(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

function fundsAndGroups(content: DeletionGroupContent): string[] {
  if (content.kind === "names") {
    return [
      ...content.fundsPassedOn.map((f) => `The ${f.name} fund in ${f.group}, which goes to ${f.recipient}, ${UNTIL_CONFIRMED}`),
      ...content.fundsNeedingRecipient.map((f) => `The ${f.name} fund in ${f.group}, and its payment methods, ${UNTIL_ASSIGNED}`),
      ...content.groupsLosingLeader.map((g) => `${g}, with no leader until a church admin adds one`),
    ];
  }
  return [
    ...(content.fundsPassedOn
      ? [
          content.fundsPassedOn === 1
            ? `1 fund they receive, which goes to the second person, ${UNTIL_CONFIRMED}`
            : `${content.fundsPassedOn} funds they receive, which go to the second person, off Give until a leader confirms them`,
        ]
      : []),
    ...(content.fundsNeedingRecipient
      ? [
          content.fundsNeedingRecipient === 1
            ? `1 fund they receive, and its payment methods, ${UNTIL_ASSIGNED}`
            : `${content.fundsNeedingRecipient} funds they receive, and their payment methods, off Give until a leader chooses who receives them and confirms them`,
        ]
      : []),
    ...(content.groupsLosingLeader
      ? [`${counted(content.groupsLosingLeader, "group", "groups")} with no leader until a church admin adds one`]
      : []),
  ];
}

/** What the confirmation says goes and stays, worded for the person acting. */
export function deletionCopy(summary: DeletionSummary, subject: DeletionSubject): DeletionCopy {
  const self = subject === "self";
  const { household, groupContent } = summary;

  const goes = self
    ? [
        "Your profile, photo and sign-in",
        "Your group and team memberships, RSVPs, the notes, food needs and answers you gave with them, and serving turns",
        "Your Supper club replies, and your Supper club sign-ups unless someone else signed up with you",
        "Your prayer requests and comments, including anonymous ones",
        "Your comments on and reactions to announcements",
        "Your family links. You no longer show on your parents' or children's entries.",
      ]
    : [
        "Their profile, photo and sign-in",
        "Their group and team memberships, RSVPs, the notes, food needs and answers they gave with them, and serving turns",
        "Their Supper club replies, and their Supper club sign-ups unless someone else signed up with them",
        "Their prayer requests and comments, including anonymous ones",
        "Their comments on and reactions to announcements",
        "Their family links. They no longer show on their parents' or children's entries.",
      ];
  if (household && !household.shared) goes.push(householdGoes(household));

  const stays = [
    "Announcements, events and lessons, without the author's name",
    "Messages sent about events, without the sender's name",
    "Notes sent when an event was changed, cancelled or restored, without a name",
    "Notes sent with a team's open dates, without the sender's name",
    "What was added to a team's page: its About, links and PDFs",
    "Serving dates shared with someone else, which stay with that person",
    "Supper club sign-ups shared with someone else, with their address and food notes, which stay with that person",
    "Feedback already sent, without a name",
    "Messages already sent, shown as from Deleted member",
    ...fundsAndGroups(groupContent),
  ];
  if (household?.shared) {
    stays.unshift(`The ${household.name} household, and everyone else's details in it`);
  }

  return self
    ? {
        title: "Delete your account?",
        description: `You can't undo this. Download your data first if you want a copy. ${DOWNLOAD_LEAVES_OUT}`,
        goes,
        stays,
        confirmLabel: "Delete my account",
        pendingLabel: "Deleting…",
      }
    : {
        title: `Delete ${summary.name}'s account?`,
        description: "This permanently deletes them from the church, and you can't undo it.",
        goes,
        stays,
        confirmLabel: "Delete account",
        pendingLabel: "Deleting…",
      };
}
