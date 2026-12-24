import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logError, logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { DIFFERENT_ACCOUNT_TEXT } from "@/shared/householdJoin";
import { HOUSEHOLD_INVITE_INVALID_TEXT, INVITE_INVALID_TEXT, JOIN_TRIES_TEXT, inviteJoinErrorMessage } from "@/shared/invites";
import { PASSWORD_AUTH_ERRORS } from "@/shared/passwordRules";

import { memberHeaders } from "./memberHeaders";

/**
 * An invite or setup link's preview. `invalid` is every dead link alike;
 * `refused` carries the web's own sentence (too many tries); `failed` is a
 * read that got no usable answer, logged under `reference`.
 */
export type LinkRead<T> = ({ kind: "live" } & T) | { kind: "invalid" } | { kind: "refused"; message: string } | { kind: "failed"; reference: string };

export type GroupInvite = LinkRead<{
  groupId: string;
  groupName: string;
  orgName: string;
  /** The link asks before letting people in; false from a server that doesn't say. */
  asksFirst: boolean;
  viewer: "signed_out" | "different_account" | "member" | "can_join";
}>;

export type HouseholdInvite = LinkRead<{
  memberName: string;
  familyName: string | null;
  /** The address the request goes to; given only to someone signed out. */
  inviteEmail: string | null;
  viewer: "signed_out" | "different_account" | "other_household" | "can_join";
}>;

/**
 * `pending`: the request waits and no email was sent, for the group's leaders when `awaiting` is
 * "leader" (the link asks first), otherwise for a church admin.
 * Otherwise `emailSent: false`: the person is added but the setup email waits for the church's daily limit.
 * `groupName`: the group the setup link is for when the answer names it, null when it is for no group.
 */
export type InviteRequestResult =
  | { ok: true; emailSent: boolean; pending?: true; awaiting?: "leader"; groupName?: string | null }
  | { ok: false; message: string };

export type InviteJoinResult = { ok: true; outcome: "joined" | "requested" | "other" } | { ok: false; message: string };

/** `field` marks a refusal of the name, shown under that field. */
export type AccessRequestResult = { ok: true } | { ok: false; message: string; field?: "name" };

/** `set_up`: the link already made its account, so the next step is signing in. */
export type SetupLink = LinkRead<{ name: string; email: string; shareWith: string | null }> | { kind: "set_up" };

export type SetupResult =
  | { ok: true }
  | { ok: false; kind: "password"; message: string }
  | { ok: false; kind: "message"; message: string }
  | { ok: false; kind: "set_up" }
  | { ok: false; kind: "account_exists" }
  | { ok: false; kind: "invalid" };

/** The invite, account setup and serving link reads and writes; the token tables are only ever read by the web routes. */
export type LinkBackend = {
  /** A group invite link: the group and church it names, and which step the person sees. */
  groupInvite(token: string): Promise<GroupInvite>;
  /** Someone without an account asks for one through a group invite; the web emails them the setup link. */
  requestGroupInvite(token: string, name: string, email: string): Promise<InviteRequestResult>;
  /** A signed-in member joins through a group invite, or files a request when the group asks for approval. */
  joinGroupInvite(token: string): Promise<InviteJoinResult>;
  householdInvite(token: string): Promise<HouseholdInvite>;
  /** Someone listed in a household asks a church admin for their own account. */
  requestHouseholdAccess(token: string, name: string, message: string): Promise<AccessRequestResult>;
  joinHousehold(token: string): Promise<{ ok: true } | { ok: false; message: string }>;
  verifySetupLink(token: string): Promise<SetupLink>;
  /** `share` is sent only when the link offered it. */
  setUpAccount(token: string, password: string, share: boolean | null): Promise<SetupResult>;
  /** The group a team belongs to, when the member may read the team; null otherwise. */
  teamGroup(teamId: string): Promise<string | null>;
};

const WEB_TIMEOUT_MS = 20_000;

type Answer = { status: number; body: unknown };

const field = (body: unknown, key: string): unknown =>
  body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined;
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * Calls a web route, as the member when signed in and anonymously otherwise:
 * these routes serve both. The path may hold a token, so it is never logged.
 */
async function callWeb(client: SupabaseClient, path: string, init: RequestInit = {}, asMember = true): Promise<Answer> {
  let token: string | undefined;
  if (asMember) {
    const { data } = await client.auth.getSession();
    token = data.session?.access_token;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEB_TIMEOUT_MS);
  try {
    const response = await fetch(webUrl(path), {
      ...init,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(token ? memberHeaders(token) : {}) },
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw error;
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

const GROUP_ROUTE = "/join/[token]";
const HOUSEHOLD_ROUTE = "/join/family/[token]";
const SETUP_ROUTE = "/setup-account";

const VIEWERS = {
  group: ["signed_out", "different_account", "member", "can_join"],
  household: ["signed_out", "different_account", "other_household", "can_join"],
} as const;

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** A preview's answer that is not a live link. A 404 is every dead link; anything unexpected is logged. */
function notLive(answer: Answer, what: string, route: string): Exclude<LinkRead<object>, { kind: "live" }> {
  if (answer.status === 404) return { kind: "invalid" };
  if (answer.status === 429) return { kind: "refused", message: text(field(answer.body, "error")) ?? JOIN_TRIES_TEXT };
  return { kind: "failed", reference: logError(what, { status: answer.status }, { route, step: "preview" }) };
}

export async function groupInvite(client: SupabaseClient, token: string): Promise<GroupInvite> {
  try {
    const answer = await callWeb(client, `/api/join/${encodeURIComponent(token)}`);
    if (answer.status !== 200) return notLive(answer, "Group invite preview refused", GROUP_ROUTE);
    const { body } = answer;
    const groupId = text(field(body, "groupId"));
    const groupName = text(field(body, "groupName"));
    const orgName = text(field(body, "orgName"));
    const viewer = oneOf(field(body, "viewer"), VIEWERS.group);
    if (!groupId || !groupName || !orgName || !viewer) {
      return { kind: "failed", reference: logError("Group invite preview unreadable", undefined, { route: GROUP_ROUTE, step: "preview" }) };
    }
    return { kind: "live", groupId, groupName, orgName, asksFirst: field(body, "asksFirst") === true, viewer };
  } catch (error) {
    return { kind: "failed", reference: logError("Group invite preview failed", error, { route: GROUP_ROUTE, step: "preview" }) };
  }
}

const SEND_FAILED = "Couldn't send the email. Try again in a few minutes.";
const INVITE_REQUEST_MESSAGES: Record<number, string> = {
  400: "Enter your name and a valid email address.",
  404: INVITE_INVALID_TEXT,
  409: "We can't set up an account for that email address. If you already have an account, sign in and open this link again.",
  429: JOIN_TRIES_TEXT,
};

export async function requestGroupInvite(
  client: SupabaseClient,
  token: string,
  name: string,
  email: string,
): Promise<InviteRequestResult> {
  try {
    const answer = await callWeb(client, `/api/join/${encodeURIComponent(token)}`, post({ name, email }), false);
    if (answer.status === 200) {
      if (field(answer.body, "pending") === true) {
        return field(answer.body, "awaiting") === "leader"
          ? { ok: true, emailSent: false, pending: true, awaiting: "leader" }
          : { ok: true, emailSent: false, pending: true };
      }
      const named = field(answer.body, "groupName");
      return {
        ok: true,
        emailSent: field(answer.body, "emailSent") !== false,
        ...(typeof named === "string" || named === null ? { groupName: named } : {}),
      };
    }
    const known = INVITE_REQUEST_MESSAGES[answer.status];
    if (!known) logWarn("Group invite request refused", { status: answer.status }, { route: GROUP_ROUTE, step: "request" });
    return { ok: false, message: known ?? SEND_FAILED };
  } catch (error) {
    logWarn("Group invite request failed", error, { route: GROUP_ROUTE, step: "request" });
    return { ok: false, message: SEND_FAILED };
  }
}

/** The same call the web's Join group button makes, as the member; the function resolves the org from the invite. */
export async function joinGroupInvite(client: SupabaseClient, token: string): Promise<InviteJoinResult> {
  try {
    const { data, error } = await client.rpc("group_invite_join", { _token: token });
    if (error) {
      logWarn("Group invite join refused", error, { route: GROUP_ROUTE, step: "group_invite_join" });
      return { ok: false, message: inviteJoinErrorMessage(typeof error.code === "string" ? error.code : undefined) };
    }
    return { ok: true, outcome: data === "joined" || data === "requested" ? data : "other" };
  } catch (error) {
    logWarn("Group invite join failed", error, { route: GROUP_ROUTE, step: "group_invite_join" });
    return { ok: false, message: inviteJoinErrorMessage(undefined) };
  }
}

export async function householdInvite(client: SupabaseClient, token: string): Promise<HouseholdInvite> {
  try {
    const answer = await callWeb(client, "/api/family-invites/preview", post({ token }));
    if (answer.status !== 200) return notLive(answer, "Household invite preview refused", HOUSEHOLD_ROUTE);
    const { body } = answer;
    const memberName = text(field(body, "memberName"));
    const viewer = oneOf(field(body, "viewer"), VIEWERS.household);
    if (!memberName || !viewer) {
      return {
        kind: "failed",
        reference: logError("Household invite preview unreadable", undefined, { route: HOUSEHOLD_ROUTE, step: "preview" }),
      };
    }
    return {
      kind: "live",
      memberName,
      familyName: text(field(body, "familyName")),
      inviteEmail: text(field(body, "inviteEmail")),
      viewer,
    };
  } catch (error) {
    return { kind: "failed", reference: logError("Household invite preview failed", error, { route: HOUSEHOLD_ROUTE, step: "preview" }) };
  }
}

const NAME_REQUIRED = "Enter your name.";
const REQUEST_ACTION = "send your request";
const REQUEST_MESSAGES: Record<number, string> = {
  404: HOUSEHOLD_INVITE_INVALID_TEXT,
  409: "A request for this email is already in. A church admin emails you a link to set up your account once it's approved. Check your email, or ask a church admin.",
};

export async function requestHouseholdAccess(
  client: SupabaseClient,
  token: string,
  name: string,
  message: string,
): Promise<AccessRequestResult> {
  try {
    const answer = await callWeb(client, "/api/family-invites/request", post({ token, name, message }), false);
    if (answer.status === 200) return { ok: true };
    if (answer.status === 400) return { ok: false, field: "name", message: text(field(answer.body, "error")) ?? NAME_REQUIRED };
    if (!REQUEST_MESSAGES[answer.status]) {
      logWarn("Household access request refused", { status: answer.status }, { route: HOUSEHOLD_ROUTE, step: "request" });
    }
    return { ok: false, message: failureMessage(REQUEST_ACTION, answer.status, REQUEST_MESSAGES) };
  } catch (error) {
    logWarn("Household access request failed", error, { route: HOUSEHOLD_ROUTE, step: "request" });
    return { ok: false, message: failureMessage(REQUEST_ACTION, "network") };
  }
}

const JOIN_ACTION = "join this household";
const JOIN_MESSAGES = {
  403: DIFFERENT_ACCOUNT_TEXT,
  404: HOUSEHOLD_INVITE_INVALID_TEXT,
  409: "You're already in a household. Ask a church admin to move you.",
};

export async function joinHousehold(client: SupabaseClient, token: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const answer = await callWeb(client, "/api/family-invites/join", post({ token }));
    if (answer.status === 200 && field(answer.body, "joined") === true) return { ok: true };
    logWarn("Household join refused", { status: answer.status }, { route: HOUSEHOLD_ROUTE, step: "join" });
    return { ok: false, message: failureMessage(JOIN_ACTION, answer.status, JOIN_MESSAGES) };
  } catch (error) {
    logWarn("Household join failed", error, { route: HOUSEHOLD_ROUTE, step: "join" });
    return { ok: false, message: failureMessage(JOIN_ACTION, "network") };
  }
}

export async function verifySetupLink(client: SupabaseClient, token: string): Promise<SetupLink> {
  try {
    const answer = await callWeb(client, "/api/auth/verify-token", post({ token }), false);
    if (answer.status === 409) return { kind: "set_up" };
    // An expired link reads as every other dead link, as it does on the web.
    if (answer.status === 404 || answer.status === 410) return { kind: "invalid" };
    if (answer.status !== 200) return notLive(answer, "Setup link check refused", SETUP_ROUTE);
    const name = text(field(answer.body, "name"));
    const email = text(field(answer.body, "email"));
    if (name === null || !email) {
      return { kind: "failed", reference: logError("Setup link check unreadable", undefined, { route: SETUP_ROUTE, step: "verify" }) };
    }
    return { kind: "live", name, email, shareWith: text(field(answer.body, "shareWith")) };
  } catch (error) {
    return { kind: "failed", reference: logError("Setup link check failed", error, { route: SETUP_ROUTE, step: "verify" }) };
  }
}

const CREATE_ACTION = "create your account";

export async function setUpAccount(
  client: SupabaseClient,
  token: string,
  password: string,
  share: boolean | null,
): Promise<SetupResult> {
  try {
    const answer = await callWeb(
      client,
      "/api/auth/setup-account",
      post({ token, password, ...(share === null ? {} : { share }) }),
      false,
    );
    if (answer.status === 200) return { ok: true };
    const { status, body } = answer;
    if (status === 400 && field(body, "field") === "password") {
      return { ok: false, kind: "password", message: text(field(body, "error")) ?? PASSWORD_AUTH_ERRORS.weak_password };
    }
    if (status === 409 && field(body, "status") === "set_up") return { ok: false, kind: "set_up" };
    if (status === 409 && field(body, "status") === "account_exists") return { ok: false, kind: "account_exists" };
    if (status === 404 || status === 410) return { ok: false, kind: "invalid" };
    logWarn("Account setup refused", { status }, { route: SETUP_ROUTE, step: "setup" });
    return { ok: false, kind: "message", message: failureMessage(CREATE_ACTION, status) };
  } catch (error) {
    logError("Account setup failed", error, { route: SETUP_ROUTE, step: "setup" });
    return { ok: false, kind: "message", message: failureMessage(CREATE_ACTION, "network") };
  }
}

export async function teamGroup(client: SupabaseClient, teamId: string): Promise<string | null> {
  try {
    const { data, error } = await client.from("teams").select("group_id").eq("id", teamId).maybeSingle();
    if (error) {
      logWarn("Serving link team read failed", error, { route: "/serving-link", step: "teams", ids: { team: teamId } });
      return null;
    }
    return text(field(data, "group_id"));
  } catch (error) {
    logWarn("Serving link team read failed", error, { route: "/serving-link", step: "teams", ids: { team: teamId } });
    return null;
  }
}

export function createSupabaseLinks(client: SupabaseClient): LinkBackend {
  return {
    groupInvite: (token) => groupInvite(client, token),
    requestGroupInvite: (token, name, email) => requestGroupInvite(client, token, name, email),
    joinGroupInvite: (token) => joinGroupInvite(client, token),
    householdInvite: (token) => householdInvite(client, token),
    requestHouseholdAccess: (token, name, message) => requestHouseholdAccess(client, token, name, message),
    joinHousehold: (token) => joinHousehold(client, token),
    verifySetupLink: (token) => verifySetupLink(client, token),
    setUpAccount: (token, password, share) => setUpAccount(client, token, password, share),
    teamGroup: (teamId) => teamGroup(client, teamId),
  };
}
