// Copied from lib/groups/creation.ts in the web app; keep the two in step.
// Pure rules behind the create / request action and the admin policy
// select. No React, no next/* imports, so every rule here is testable
// without I/O. The database enforces the same rules (group_create() and the
// group_requests INSERT policy); these only decide what the UI offers.

import { failureMessage } from "@/shared/errorCopy";

export const GROUP_CREATION_POLICIES = ["open", "approval", "admins"] as const;
export type GroupCreationPolicy = (typeof GROUP_CREATION_POLICIES)[number];

/** Anything unrecognised reads as approval: "Request a group", never "Add a group". */
export function parseGroupCreationPolicy(raw: unknown): GroupCreationPolicy {
  return GROUP_CREATION_POLICIES.find((policy) => policy === raw) ?? "approval";
}

export type CreationAction =
  | { kind: "create"; label: "Add a group" }
  | { kind: "request"; label: "Request a group" };

/** The button a viewer sees, or null when the org leaves creation to its admins. */
export function creationActionFor(
  policy: GroupCreationPolicy,
  isOrgAdmin: boolean
): CreationAction | null {
  if (isOrgAdmin || policy === "open") return { kind: "create", label: "Add a group" };
  if (policy === "approval") return { kind: "request", label: "Request a group" };
  return null;
}

// The same limits the Group settings form enforces on the stored columns.
export const GROUP_NAME_MAX = 120;
export const GROUP_DESCRIPTION_MAX = 1000;

export type Validated<T> = { ok: true; value: T } | { ok: false; reason: string };

export function validateGroupName(raw: string): Validated<string> {
  const value = raw.trim();
  if (!value) return { ok: false, reason: "Enter a group name." };
  if (value.length > GROUP_NAME_MAX) {
    return { ok: false, reason: `Keep the group name to ${GROUP_NAME_MAX} characters.` };
  }
  return { ok: true, value };
}

/** Empty is allowed and stored as null. */
export function validateGroupDescription(raw: string): Validated<string | null> {
  const value = raw.trim();
  if (value.length > GROUP_DESCRIPTION_MAX) {
    return {
      ok: false,
      reason: `Keep the meeting time and place to ${GROUP_DESCRIPTION_MAX} characters.`,
    };
  }
  return { ok: true, value: value || null };
}

const ERROR_MESSAGES: Record<string, string> = {
  GC001: "Your church does not let members add groups.",
  GC002: "Your account cannot add groups yet.",
  GC003: "That person is not an approved member of your church.",
  GC004: "That request is no longer waiting for approval.",
  GC005: "Only a church admin can do that.",
  GC006: "Enter a group name.",
  GC007: `Keep the group name to ${GROUP_NAME_MAX} characters and the meeting time and place to ${GROUP_DESCRIPTION_MAX}.`,
};

/** Member-facing copy for a group_create() / group_request_approve() error code. */
export function groupCreationErrorMessage(code: string | undefined): string {
  return (code && ERROR_MESSAGES[code]) || failureMessage("add the group");
}
