// Copied from lib/groups/invites.ts in the web app; keep the two in step.
// Pure rules behind group invite links: when a link is live, how the create
// dialog's presets become column values, the URL a leader copies, and the
// copy both join paths show. No React, no next/* imports, so every rule
// here is testable without I/O. The database enforces the same liveness
// rules inside group_invite_redeem() and group_invite_join(); these only
// decide what the UI offers and says.

export type GroupInviteStatus = "active" | "revoked" | "expired" | "used_up";

export interface GroupInviteLiveness {
  revoked_at: string | null;
  expires_at: string | null;
  max_uses: number | null;
}

/** The per-link setting group_invites.requires_approval, as leaders see it. */
export const ASK_FIRST_LABEL = "Ask before letting people in";
export const ASK_FIRST_HELP = "People who use this link wait in Requests until you or another leader approves them.";
export const ASK_FIRST_TAG = "Asks before letting people in";
export const QR_OPEN_TEXT = "Scan with a phone camera to join.";
/** A group's Requests list: people waiting on a link that asks first. */
export const NEW_TO_TWO42_TAG = "New to two42";
export const FROM_INVITE_LINK = "from an invite link";
export const NEW_PERSON_APPROVAL_NOTE = "Approving someone new to two42 emails them a link to set up their account. If your church asks a church admin first, their request goes to a church admin instead.";

/** What POST /api/groups/[groupId]/requests/[requestId] answers. */
export type AccessReviewReply =
  | { outcome: "signup_sent" | "church_admin" | "declined" }
  | { error: string; code?: string };

export const QR_ASK_FIRST_TEXT = "Scan with a phone camera to ask to join. A leader approves each request.";

/** Precedence: revoked beats expired beats used up. */
export function inviteStatus(
  row: GroupInviteLiveness,
  uses: number,
  now: Date,
): GroupInviteStatus {
  if (row.revoked_at !== null) return "revoked";
  if (row.expires_at !== null && new Date(row.expires_at).getTime() <= now.getTime()) {
    return "expired";
  }
  if (row.max_uses !== null && uses >= row.max_uses) return "used_up";
  return "active";
}

export const INVITE_STATUS_LABELS: Record<GroupInviteStatus, string> = {
  active: "Active",
  revoked: "Revoked",
  expired: "Expired",
  used_up: "Used up",
};

export function inviteUrl(siteUrl: string, token: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/join/${token}`;
}

export const EXPIRY_PRESETS = [
  { value: "never", label: "Never", days: null },
  { value: "7d", label: "7 days", days: 7 },
  { value: "30d", label: "30 days", days: 30 },
] as const;
export type ExpiryPreset = (typeof EXPIRY_PRESETS)[number]["value"];
export const DEFAULT_EXPIRY_PRESET: ExpiryPreset = "never";

export function parseExpiryPreset(raw: unknown): ExpiryPreset {
  return EXPIRY_PRESETS.find((p) => p.value === raw)?.value ?? DEFAULT_EXPIRY_PRESET;
}

/** ISO timestamp for expires_at, or null for a link that never expires. */
export function expiresAtFromPreset(preset: ExpiryPreset, now: Date): string | null {
  const days = EXPIRY_PRESETS.find((p) => p.value === preset)?.days ?? null;
  if (days === null) return null;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export const USE_PRESETS = [
  { value: "unlimited", label: "No limit", maxUses: null },
  { value: "1", label: "1 person", maxUses: 1 },
  { value: "10", label: "10 people", maxUses: 10 },
] as const;
export type UsePreset = (typeof USE_PRESETS)[number]["value"];
export const DEFAULT_USE_PRESET: UsePreset = "unlimited";

export function parseUsePreset(raw: unknown): UsePreset {
  return USE_PRESETS.find((p) => p.value === raw)?.value ?? DEFAULT_USE_PRESET;
}

export function maxUsesFromPreset(preset: UsePreset): number | null {
  return USE_PRESETS.find((p) => p.value === preset)?.maxUses ?? null;
}

export function usesLabel(uses: number, maxUses: number | null): string {
  if (maxUses !== null) return `Used ${uses} of ${maxUses}`;
  return `Used ${uses} time${uses === 1 ? "" : "s"}`;
}

export function expiryLabel(expiresAt: string | null, timeZone: string): string {
  if (expiresAt === null) return "Never expires";
  const date = new Date(expiresAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone,
  });
  return `Expires ${date}`;
}

/**
 * One title for every dead link on both invite pages, whatever the cause, so
 * a page never says which — including whether the link belongs to another
 * church. Each page names who to ask for a new one.
 */
export const INVITE_INVALID_TITLE = "This link isn't valid anymore";
export const INVITE_INVALID_HELP = "Ask a leader of the group for a new one.";
export const INVITE_INVALID_TEXT = `${INVITE_INVALID_TITLE}. ${INVITE_INVALID_HELP}`;

/** Household invites and signup links come from a church admin. */
export const CHURCH_ADMIN_INVALID_HELP = "Ask a church admin for a new one.";
export const HOUSEHOLD_INVITE_INVALID_TEXT = `${INVITE_INVALID_TITLE}. ${CHURCH_ADMIN_INVALID_HELP}`;

export const INVITE_OTHER_ACCOUNT_TEXT = "This invite link is for a different account.";

/** POST /api/join/[token] allows this many tries per link and network address in each window. */
export const JOIN_ATTEMPTS = 5;
export const JOIN_WINDOW_MINUTES = 10;
export const JOIN_TRIES_TEXT = `This link has been tried too many times from your network. Wait ${JOIN_WINDOW_MINUTES} minutes, then try again.`;

/** What a group invite link does for someone without an account: organizations.invite_link_policy. */
export const INVITE_LINK_POLICIES = ["join", "ask_admin"] as const;
export type InviteLinkPolicy = (typeof INVITE_LINK_POLICIES)[number];

export const INVITE_LINK_POLICY_LABELS: Record<InviteLinkPolicy, string> = {
  join: "Join right away",
  ask_admin: "Ask a church admin first",
};

/** An unreadable value reads as the column's default. */
export function parseInviteLinkPolicy(raw: unknown): InviteLinkPolicy {
  return INVITE_LINK_POLICIES.find((p) => p === raw) ?? "join";
}

/**
 * What POST /api/join/[token] answers, shared with the signup form.
 * `pending` means the request waits and no email was sent: for the group's
 * leaders when `awaiting` is "leader" (the link asks first), otherwise for a
 * church admin. Otherwise `emailSent: false`
 * means the person was added but the setup email was not sent because the
 * daily-limit reservation was refused: the limit was used up or the check
 * failed. `groupName` is the group the setup link is for: someone already
 * approved keeps that approval's group, which can be another than the
 * link's, or null when the approval names none.
 */
export type JoinReply =
  | { success: true; emailSent: boolean; pending?: true; awaiting?: "leader"; groupName?: string | null }
  | { error: string };

export const JOIN_PENDING_TITLE = "Request sent";

export function joinPendingText(groupName: string, email: string): string {
  return `A church admin will review your request to join ${groupName}. When they approve it, we'll email ${email} a link to set up your account.`;
}

/** The join page through a link that asks first, before and after sending. */
export function askToJoinTitle(groupName: string): string {
  return `Ask to join ${groupName}`;
}
export const ASK_TO_JOIN_BUTTON = "Send request";

/** After someone new to two42 asks; nothing is emailed until a leader approves. */
export function leaderPendingText(groupName: string, email: string): string {
  return `Your request was sent to the leaders of ${groupName}. You'll get an email at ${email} when they let you in.`;
}

/** After a signed-in member asks; they need only a leader. */
export function memberLeaderPendingText(groupName: string): string {
  return `Your request was sent to the leaders of ${groupName}.`;
}

const JOIN_ERROR_MESSAGES: Record<string, string> = {
  GI001: INVITE_INVALID_TEXT,
  GI006: INVITE_OTHER_ACCOUNT_TEXT,
};

/** Member-facing copy for a group_invite_join() error code. */
export function inviteJoinErrorMessage(code: string | undefined): string {
  return (code && JOIN_ERROR_MESSAGES[code]) || "Couldn't join the group. Try again.";
}
