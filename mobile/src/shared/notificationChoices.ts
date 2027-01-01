// Copied from lib/notifications/choices.ts in the web app; keep the two in step.
/** A person's own choice of notices, by the column that holds it. Those named `email_*announcements` and `email_supper_club` are on `profiles`. */
export interface NoticeChoices {
  push_new_events: boolean;
  email_new_events: boolean;
  push_reminders: boolean;
  email_reminders: boolean;
  push_requests: boolean;
  email_requests: boolean;
  push_changes: boolean;
  email_changes: boolean;
  push_host_messages: boolean;
  email_host_messages: boolean;
  push_answers: boolean;
  email_answers: boolean;
  push_item_assignments: boolean;
  email_item_assignments: boolean;
  push_announcements: boolean;
  push_serving: boolean;
  push_supper_club: boolean;
  push_team_requests: boolean;
  email_team_requests: boolean;
  push_family_requests: boolean;
  email_family_requests: boolean;
  email_group_announcements: boolean;
  email_announcements: boolean;
  email_supper_club: boolean;
}

export type NoticeChoice = keyof NoticeChoices;

export interface NoticeRow {
  label: string;
  /** A line under the row: what it is for, or what its switches leave out. */
  help?: string;
  /** Absent where nothing goes to a phone. */
  push?: NoticeChoice;
  email: NoticeChoice;
}

export const EVENT_NOTICES: readonly NoticeRow[] = [
  {
    label: "New events",
    help: "When someone adds an event to one of your groups. If you get the notification, you don't get the email.",
    push: "push_new_events",
    email: "email_new_events",
  },
  { label: "Reminders", push: "push_reminders", email: "email_reminders" },
  { label: "Requests to answer", push: "push_requests", email: "email_requests" },
  { label: "Changes and cancellations", push: "push_changes", email: "email_changes" },
  { label: "Messages from hosts", push: "push_host_messages", email: "email_host_messages" },
  { label: "Answers to events you host", push: "push_answers", email: "email_answers" },
  { label: "Items and jobs a host gives you", push: "push_item_assignments", email: "email_item_assignments" },
];

export const SERVING_NOTICES_HEADING = "Serving and Supper club";

export const SERVING_NOTICES: readonly NoticeRow[] = [
  {
    label: "Serving reminders and open dates",
    push: "push_serving",
    email: "email_announcements",
    help: '"You\'re serving" goes only by email, with a calendar file.',
  },
  {
    label: "Requests to join a team",
    push: "push_team_requests",
    email: "email_team_requests",
    help: "When someone asks to join a team you can approve for, and when your own request is answered. The only email is the one that says you're approved.",
  },
  { label: "Supper club", push: "push_supper_club", email: "email_supper_club" },
];

/** Apart: an announcement goes by both, so the line about push does not cover it. */
export const ANNOUNCEMENT_NOTICES: readonly NoticeRow[] = [
  { label: "Announcements", push: "push_announcements", email: "email_group_announcements" },
];

/** Last, under no heading: it belongs to none of the other kinds. */
export const FAMILY_NOTICES: readonly NoticeRow[] = [
  {
    label: "Family requests",
    push: "push_family_requests",
    email: "email_family_requests",
    help: "When someone adds you as a parent or a child, and when they accept your request.",
  },
];

/** Shown once, above the event, serving and Supper club rows. */
export const EVENT_NOTICES_HELP =
  "Push needs the two42 iPhone app with notifications on. We email you only when we can't reach your phone.";

/** What a switch is called, since its column heading is not part of it. */
export const switchName = (row: NoticeRow, channel: "Push" | "Email") => `${row.label}, ${channel}`;

/** The columns to read from each table. */
export const NOTICE_COLUMNS =
  "push_new_events, email_new_events, push_reminders, email_reminders, push_requests, email_requests, push_changes, email_changes, push_host_messages, email_host_messages, push_answers, email_answers, push_item_assignments, email_item_assignments, push_announcements, push_serving, push_supper_club, push_team_requests, email_team_requests, push_family_requests, email_family_requests";
export const PROFILE_NOTICE_COLUMNS = "email_group_announcements, email_announcements, email_supper_club";

/** Whether a choice is saved on the person's profile rather than with their other choices. */
export const isOnProfile = (choice: NoticeChoice) => PROFILE_NOTICE_COLUMNS.split(", ").includes(choice);

export const NOTICE_SAVE_ACTION = "save your notification setting";
