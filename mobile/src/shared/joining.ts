// Copied from lib/groups/joining.ts in the web app; keep the two in step.
import { failureMessage } from "@/shared/errorCopy";

/** One row of discoverable_groups(), as the Groups view renders it. */
export interface DiscoverableGroup {
  id: string;
  name: string;
  /** "Meeting time and place" as the group's leader wrote it. */
  description: string | null;
  member_count: number;
  is_private: boolean;
  join_policy: JoinPolicy;
  viewer_role: ViewerRole;
  request_status: "pending" | null;
  /** The group's calendar color, unchecked; render it through `groupColor()`. */
  color: string | null;
}

export const JOIN_POLICIES = ["open", "approval"] as const;

export type JoinPolicy = (typeof JOIN_POLICIES)[number];

export function parseJoinPolicy(raw: unknown): JoinPolicy {
  return JOIN_POLICIES.find((policy) => policy === raw) ?? "approval";
}

export type ViewerRole = "leader" | "member" | null;

export function toDiscoverableGroup(raw: {
  id: string;
  name: string;
  description: string | null;
  member_count: number;
  is_private: boolean;
  join_policy: string;
  viewer_role: string | null;
  request_status: string | null;
  color: string | null;
}): DiscoverableGroup {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description,
    member_count: raw.member_count,
    is_private: raw.is_private,
    join_policy: parseJoinPolicy(raw.join_policy),
    viewer_role: raw.viewer_role === "leader" || raw.viewer_role === "member" ? raw.viewer_role : null,
    request_status: raw.request_status === "pending" ? "pending" : null,
    color: raw.color,
  };
}

export type JoinRowState = "leads" | "member" | "private" | "join" | "request" | "requested";

export function joinRowState(row: DiscoverableGroup): JoinRowState {
  if (row.viewer_role === "leader") return "leads";
  if (row.viewer_role === "member") return "member";
  if (row.is_private) return "private";
  if (row.join_policy === "open") return "join";
  if (row.request_status === "pending") return "requested";
  return "request";
}

export function memberCountLabel(count: number): string {
  return `${count} member${count === 1 ? "" : "s"}`;
}

export function discoveryRowSubtitle(row: Pick<DiscoverableGroup, "member_count" | "description">): string {
  const count = memberCountLabel(row.member_count);
  return row.description ? `${count} · ${row.description}` : count;
}

/**
 * A helper sentence with one slot the UI renders as a link to the group's
 * Invite links page. `link` is null when the sentence has no slot.
 */
export interface HelperSentence {
  before: string;
  link: string | null;
  after: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  GJ001: "This group isn't open to join.",
  GJ002: "Your account can't join groups yet.",
  GJ003: "You're already in this group.",
  GJ004: "That request is no longer pending.",
};

/** Member-facing copy for a join_group() error code. */
export function joinErrorMessage(code: string | undefined): string {
  return (code && ERROR_MESSAGES[code]) || failureMessage("update your membership");
}

export const OPEN_POLICY_EMPTY_TEXT =
  "Requests are approved automatically while anyone can join.";

export const NO_PENDING_TEXT = "No pending requests.";

/** The leader's empty-list sentence; a non-empty list renders whatever the policy. */
export function pendingRequestsEmptyText(policy: JoinPolicy): string {
  return policy === "open" ? OPEN_POLICY_EMPTY_TEXT : NO_PENDING_TEXT;
}

const REVIEW_ERROR_MESSAGES: Record<string, string> = {
  GJ002: "That person's account isn't active, so they can't be added.",
  GJ004: ERROR_MESSAGES.GJ004,
};

/** Leader-facing copy for a review_group_join_request() error code. */
export function reviewErrorMessage(code: string | undefined): string {
  return (code && REVIEW_ERROR_MESSAGES[code]) || failureMessage("update the request");
}

export const JOIN_POLICY_OPTIONS: { value: JoinPolicy; label: string; description: string }[] = [
  {
    value: "approval",
    label: "Approval required",
    description: "A member asks to join. A leader approves it.",
  },
  {
    value: "open",
    label: "Open",
    description: "Any member who finds the group joins at once.",
  },
];

export const INVITE_LINK_WORDS = "invite link";

export function privacyHelper(orgDiscoveryOn: boolean): HelperSentence {
  return orgDiscoveryOn
    ? {
        before: "Hidden from Find a group and the Directory. People join by ",
        link: INVITE_LINK_WORDS,
        after:
          " or when a leader adds them. Your church's setting is the limit: a private group can only hide more, never less.",
      }
    : {
        before:
          "Already hidden: your church has turned off finding groups. Private keeps this group hidden if that changes.",
        link: null,
        after: "",
      };
}

export function helperSentenceText(sentence: HelperSentence): string {
  return `${sentence.before}${sentence.link ?? ""}${sentence.after}`;
}

export const PRIVATE_POLICY_HELPER: HelperSentence = {
  before: "Not used while the group is private. People join by ",
  link: INVITE_LINK_WORDS,
  after: " or when a leader adds them.",
};
