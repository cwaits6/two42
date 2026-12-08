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
  type DeletionSummary,
} from "@/shared/deletionCopy";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";

import { ReadError, type WriteResult } from "./backend";
import { callWeb, field, type WebAnswer } from "./householdWrites";
import type { Viewer } from "./types";

const ROUTE = "/settings";

export type EmailSetting =
  | "email_group_announcements"
  | "email_announcements"
  | "email_event_reminders"
  | "email_supper_club";
export type EmailSettings = Record<EmailSetting, boolean>;

/** The web Settings page's email switches, in its order and words. */
export const EMAIL_SETTING_ROWS: { key: EmailSetting; label: string }[] = [
  { key: "email_group_announcements", label: "Email me announcements" },
  { key: "email_announcements", label: "Email me serving reminders and open dates" },
  { key: "email_event_reminders", label: "Email me event reminders" },
  { key: "email_supper_club", label: "Email me about Supper club suppers" },
];

export type FeedbackKind = "idea" | "problem";

export const FEEDBACK_KINDS: { value: FeedbackKind; label: string }[] = [
  { value: "idea", label: "An idea" },
  { value: "problem", label: "Something's broken" },
];

export const FEEDBACK_MAX = 2000;
export const FEEDBACK_EMPTY = "Enter your feedback.";
export const FEEDBACK_SENT = "Feedback sent.";

/** `error` belongs on the message field; `message` is a failure of the send itself. */
export type FeedbackResult = { ok: true } | { ok: false; error: string } | { ok: false; message: string };

/** `json` is the file's text, formatted as the web's download is. */
export type DataExport = { ok: true; json: string } | { ok: false; message: string };

export type DeletionReview =
  | { kind: "review"; copy: DeletionCopy }
  /** The account can't be deleted until something else changes. */
  | { kind: "refused"; message: string }
  /** Nothing is left to delete, or the session ended: the phone signs out. */
  | Gone
  | { kind: "failed"; message: string };

export type DeletionResult =
  /** `notice` is set when some photos stayed stored. */
  | { kind: "deleted"; notice: string | null }
  | Gone
  | { kind: "failed"; message: string };

/**
 * `deleted` is true only when the server found no account (a 404). A 401 says only that the
 * session couldn't be checked, so the account, and this phone's push registration, may remain.
 */
export type Gone = { kind: "gone"; message: string; deleted: boolean };

const DELETE_ACTION = "delete your account";

function goneOf(status: number): Gone | null {
  const message = alreadyGoneMessage(status, "self");
  return message ? { kind: "gone", message, deleted: status === 404 } : null;
}

const statusOf = (answer: WebAnswer): number => (answer === "signedOut" ? 401 : answer.status);
const bodyOf = (answer: WebAnswer): unknown => (answer === "signedOut" ? null : answer.body);

export async function emailSettings(client: SupabaseClient, viewer: Viewer): Promise<EmailSettings> {
  const { data, error } = await client
    .from("profiles")
    .select("email_group_announcements, email_announcements, email_event_reminders, email_supper_club")
    .eq("id", viewer.userId)
    .maybeSingle();
  if (error || !data) {
    throw new ReadError(
      logError("Email settings read failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "email_settings" }),
    );
  }
  return {
    email_group_announcements: data.email_group_announcements ?? true,
    email_announcements: data.email_announcements ?? true,
    email_event_reminders: data.email_event_reminders ?? true,
    email_supper_club: data.email_supper_club ?? true,
  };
}

export async function saveEmailSetting(
  client: SupabaseClient,
  viewer: Viewer,
  key: EmailSetting,
  value: boolean,
): Promise<WriteResult> {
  const { data, error } = await client.from("profiles").update({ [key]: value }).eq("id", viewer.userId).select("id");
  // A write the row-level security policy filters out matches no rows and reports no error.
  if (!error && data && data.length > 0) return { ok: true };
  logError("Email setting save failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "email_settings" });
  return { ok: false, message: failureMessage("save your email setting") };
}

export async function sendFeedback(client: SupabaseClient, kind: FeedbackKind, message: string): Promise<FeedbackResult> {
  const trimmed = message.trim();
  if (!trimmed) return { ok: false, error: FEEDBACK_EMPTY };
  if (trimmed.length > FEEDBACK_MAX) return { ok: false, message: failureMessage("send your feedback") };
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/feedback", {
      method: "POST",
      body: JSON.stringify({ type: kind, message: trimmed }),
    });
  } catch (error) {
    logError("Feedback send failed", error, { route: ROUTE, step: "feedback" });
    return { ok: false, message: failureMessage("send your feedback", "network") };
  }
  const status = statusOf(answer);
  if (status === 200 && field(bodyOf(answer), "ok") === true) return { ok: true };
  logError("Feedback send refused", { status }, { route: ROUTE, step: "feedback" });
  // A 200 without the route's answer is the sign-in page a refused request is redirected to.
  return { ok: false, message: failureMessage("send your feedback", status === 200 ? 401 : status) };
}

/** Only the status is ever logged: the body is the member's own data. */
export async function exportOwnData(client: SupabaseClient): Promise<DataExport> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/account/export");
  } catch (error) {
    logError("Data download failed", error, { route: ROUTE, step: "export" });
    return { ok: false, message: NETWORK_ERROR };
  }
  const status = statusOf(answer);
  const body = bodyOf(answer);
  if (status === 200 && field(body, "profile") !== undefined) return { ok: true, json: JSON.stringify(body, null, 2) };
  logError("Data download refused", { status }, { route: ROUTE, step: "export" });
  return { ok: false, message: failureMessage("download your data", status === 200 ? 401 : status) };
}

type Fields = Record<string, unknown>;

const isObject = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string";
const isCount = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isFund = (v: unknown) => isObject(v) && isText(v.name) && isText(v.group);
const listOf = (v: unknown, each: (item: unknown) => boolean) => Array.isArray(v) && v.every(each);

function isGroupContent(v: unknown): boolean {
  if (!isObject(v)) return false;
  if (v.kind === "counts") return isCount(v.fundsPassedOn) && isCount(v.fundsNeedingRecipient) && isCount(v.groupsLosingLeader);
  return (
    v.kind === "names" &&
    listOf(v.fundsPassedOn, (f) => isFund(f) && isText((f as Fields).recipient)) &&
    listOf(v.fundsNeedingRecipient, isFund) &&
    listOf(v.groupsLosingLeader, isText)
  );
}

/** Whether a body is the route's summary, so a missing key can't drop a line from the review unnoticed. */
export function isDeletionSummary(v: unknown): v is DeletionSummary {
  return (
    isObject(v) &&
    isText(v.name) &&
    typeof v.lastChurchAdmin === "boolean" &&
    typeof v.platformOperator === "boolean" &&
    isGroupContent(v.groupContent) &&
    (v.household === null ||
      (isObject(v.household) &&
        isText(v.household.name) &&
        typeof v.household.shared === "boolean" &&
        listOf(v.household.entries, isText)))
  );
}

/** The review's outcome for a summary, in the web's order: an operator's refusal first. */
export function reviewOf(summary: DeletionSummary): DeletionReview {
  if (summary.platformOperator) return { kind: "refused", message: PLATFORM_OPERATOR_MESSAGE.self };
  if (summary.lastChurchAdmin) return { kind: "refused", message: LAST_CHURCH_ADMIN_MESSAGE.self };
  return { kind: "review", copy: deletionCopy(summary, "self") };
}

/** What deleting the account removes and leaves, read from the web app, which decides both. */
export async function deletionReview(client: SupabaseClient): Promise<DeletionReview> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/account");
  } catch (error) {
    logError("Deletion review failed", error, { route: ROUTE, step: "deletion_review" });
    return { kind: "failed", message: NETWORK_ERROR };
  }
  const status = statusOf(answer);
  const gone = goneOf(status);
  if (gone) return gone;
  const body = bodyOf(answer);
  if (status === 200 && isDeletionSummary(body)) return reviewOf(body);
  logError("Deletion review refused", { status }, { route: ROUTE, step: "deletion_review" });
  return { kind: "failed", message: failureMessage(DELETE_ACTION, status === 200 ? undefined : status) };
}

/**
 * Deletes the member's account with one request. A delete that got no answer may
 * still have landed, so nothing here or above it sends a second one.
 */
export async function deleteOwnAccount(client: SupabaseClient): Promise<DeletionResult> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/account", { method: "DELETE" });
  } catch (error) {
    logError("Account delete failed", error, { route: ROUTE, step: "delete_account" });
    return { kind: "failed", message: NETWORK_ERROR };
  }
  const status = statusOf(answer);
  const gone = goneOf(status);
  if (gone) return gone;
  const body = bodyOf(answer);
  if (status === 200 && field(body, "ok") === true) {
    const left = field(body, "photosNotRemoved");
    return { kind: "deleted", notice: typeof left === "number" && left > 0 ? photosNotRemovedMessage(left, "self") : null };
  }
  logError("Account delete refused", { status }, { route: ROUTE, step: "delete_account" });
  return {
    kind: "failed",
    message: refusalMessage(field(body, "error"), "self") ?? failureMessage(DELETE_ACTION, status === 200 ? undefined : status),
  };
}
