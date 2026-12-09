// Deleting someone else's account, through the web route the admin Members page uses: it checks the
// church admin role again, reads what goes and stays, and deletes. The phone only words the answer.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import {
  alreadyGoneMessage,
  deletionCopy,
  LAST_CHURCH_ADMIN_MESSAGE,
  photosNotRemovedMessage,
  PLATFORM_OPERATOR_MESSAGE,
  refusalMessage,
  type DeletionCopy,
} from "@/shared/deletionCopy";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";

import { isDeletionSummary } from "./accountWrites";
import { callWeb, field, type WebAnswer } from "./householdWrites";

const ROUTE = "/profile/admin/members/delete/[id]";
const ACTION = "delete this account";

export type MemberDeletionReview =
  | { kind: "review"; copy: DeletionCopy }
  /** The account can't be deleted until something else changes. */
  | { kind: "refused"; message: string }
  /** Nothing is left to delete. */
  | { kind: "gone"; message: string }
  | { kind: "failed"; message: string };

export type MemberDeleted =
  /** `notice` is set when the account went but some photos stayed stored. */
  | { kind: "deleted"; notice: string | null }
  | { kind: "gone"; message: string }
  | { kind: "failed"; message: string };

const statusOf = (answer: WebAnswer): number => (answer === "signedOut" ? 401 : answer.status);
const bodyOf = (answer: WebAnswer): unknown => (answer === "signedOut" ? null : answer.body);
const urlOf = (memberId: string) => `/api/admin/members/${encodeURIComponent(memberId)}`;

function goneOf(status: number): { kind: "gone"; message: string } | null {
  const message = alreadyGoneMessage(status, "other");
  return message ? { kind: "gone", message } : null;
}

/** What deleting this person's account removes and leaves, as the web's confirmation words it. */
export async function memberDeletionReview(client: SupabaseClient, memberId: string): Promise<MemberDeletionReview> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, urlOf(memberId));
  } catch (error) {
    logError("Member deletion review failed", error, { route: ROUTE, step: "deletion_review" });
    return { kind: "failed", message: NETWORK_ERROR };
  }
  const status = statusOf(answer);
  const gone = goneOf(status);
  if (gone) return gone;
  const body = bodyOf(answer);
  if (status === 200 && isDeletionSummary(body)) {
    if (body.platformOperator) return { kind: "refused", message: PLATFORM_OPERATOR_MESSAGE.other };
    if (body.lastChurchAdmin) return { kind: "refused", message: LAST_CHURCH_ADMIN_MESSAGE.other };
    return { kind: "review", copy: deletionCopy(body, "other") };
  }
  logError("Member deletion review refused", { status }, { route: ROUTE, step: "deletion_review" });
  // A 200 without the summary is the sign-in page a refused request is redirected to.
  return { kind: "failed", message: failureMessage(ACTION, status === 200 ? 401 : status) };
}

/**
 * Deletes the account with one request and never retries it. A delete that got no answer may still
 * have landed: a second one comes only from another tap, and the route answers it 404, read as gone.
 */
export async function deleteMember(client: SupabaseClient, memberId: string): Promise<MemberDeleted> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, urlOf(memberId), { method: "DELETE" });
  } catch (error) {
    logError("Member delete failed", error, { route: ROUTE, step: "delete" });
    return { kind: "failed", message: NETWORK_ERROR };
  }
  const status = statusOf(answer);
  const gone = goneOf(status);
  if (gone) return gone;
  const body = bodyOf(answer);
  if (status === 200 && field(body, "ok") === true) {
    const left = field(body, "photosNotRemoved");
    return { kind: "deleted", notice: typeof left === "number" && left > 0 ? photosNotRemovedMessage(left, "other") : null };
  }
  logError("Member delete refused", { status }, { route: ROUTE, step: "delete" });
  return {
    kind: "failed",
    message: refusalMessage(field(body, "error"), "other") ?? failureMessage(ACTION, status === 200 ? 401 : status),
  };
}
