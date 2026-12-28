// Church settings, Usage, Import members and the members export, each the read or write the web's
// admin pages make, as the signed-in member: row-level security, and the web routes' own church admin
// checks, decide. A filtered update that the policies narrow to nothing reports success with no rows,
// so every write selects what it touched and treats none as a refusal. The messages are the web's.
import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logError, logWarn } from "@/log";
import { failureMessage, NETWORK_ERROR } from "@/shared/errorCopy";
import { fetchAll } from "@/shared/fetchAll";
import { parseGroupCreationPolicy, type GroupCreationPolicy } from "@/shared/groupCreation";
import { BULK_INVITE_TOO_MANY } from "@/shared/inviteLimits";
import { parseInviteLinkPolicy, type InviteLinkPolicy } from "@/shared/invites";
import { isPrayerRetentionMonths, type PrayerRetention } from "@/shared/prayerRetention";
import type { UsagePeriod, UsageTotal } from "@/shared/usage";

import { memberHeaders } from "./memberHeaders";
import { ReadError, type WriteResult } from "./backend";
import type { BulkInviteResult, ChurchSettings, ChurchSettingsBackend, MembersExport } from "./churchSettingsBackend";
import type { Viewer } from "./types";

const SETTINGS = "/profile/admin/settings";
const USAGE = "/profile/admin/usage";
const IMPORT = "/profile/admin/import";
const MEMBERS = "/profile/admin/members";

// Every invite is one email sent in turn by the route, so up to a hundred of them outlast the usual deadline.
const INVITE_TIMEOUT_MS = 120_000;
const EXPORT_TIMEOUT_MS = 30_000;

/**
 * A web app route as the signed-in member, with the response left unread. A request it does not
 * accept as signed in is redirected to the sign-in page, which fetch follows to a 200 page, so
 * callers prove success by the body's shape, never the status alone.
 */
async function web(client: SupabaseClient, path: string, init: RequestInit, timeoutMs: number, read: (response: Response) => Promise<unknown>) {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) return "signedOut" as const;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(webUrl(path), {
      ...init,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...memberHeaders(token) },
    });
    return { status: response.status, response, body: await read(response) };
  } finally {
    clearTimeout(timer);
  }
}

/** The church's own row: the web page reads it whole and shows each control only when it was read. */
export async function readChurchSettings(client: SupabaseClient, viewer: Viewer): Promise<ChurchSettings> {
  const [org, giving] = await Promise.all([
    client
      .from("organizations")
      .select("directory_visibility, group_discovery, group_creation_policy, invite_link_policy, timezone, prayer_request_retention_months, messages_enabled")
      .eq("id", viewer.orgId)
      .maybeSingle(),
    client.from("site_settings").select("value").eq("org_id", viewer.orgId).eq("key", "giving_manage_mode").maybeSingle(),
  ]);
  const failed: ChurchSettings["failed"] = {};
  const settings: ChurchSettings = {
    directoryOrgWide: null,
    groups: null,
    stewardsCanManage: null,
    timeZone: null,
    prayerRetention: null,
    messagesOn: null,
    failed,
  };

  const row = org.data as {
    directory_visibility: string | null;
    group_discovery: boolean | null;
    group_creation_policy: string | null;
    invite_link_policy: string | null;
    timezone: string;
    prayer_request_retention_months: number | null;
    messages_enabled: boolean | null;
  } | null;
  if (org.error || !row) {
    const reference = logError("Church settings read failed", org.error ?? undefined, { route: SETTINGS, step: "organizations" });
    failed.directory = failed.groups = failed.timeZone = failed.prayer = failed.messages = reference;
  } else {
    settings.directoryOrgWide = row.directory_visibility === "org";
    settings.groups = {
      discoveryOn: row.group_discovery === true,
      policy: parseGroupCreationPolicy(row.group_creation_policy),
      inviteLinks: parseInviteLinkPolicy(row.invite_link_policy),
    };
    settings.messagesOn = row.messages_enabled === true;
    settings.timeZone = row.timezone;
    const months = row.prayer_request_retention_months;
    if (months === null) settings.prayerRetention = "off";
    else if (isPrayerRetentionMonths(months)) settings.prayerRetention = months;
    else failed.prayer = logError("Unknown prayer request period", undefined, { route: SETTINGS, step: "prayer_retention", ids: { months } });
  }

  if (giving.error) {
    failed.giving = logError("Giving setting read failed", giving.error, { route: SETTINGS, step: "site_settings" });
  } else {
    const value = (giving.data as { value: string | null } | null)?.value;
    settings.stewardsCanManage = (value ?? "stewards") === "stewards";
  }
  return settings;
}

/** One column of the church's row; only a returned row is a save. */
async function saveOrganization(
  client: SupabaseClient,
  viewer: Viewer,
  column: string,
  value: unknown,
  action: string,
): Promise<WriteResult> {
  try {
    const { data, error } = await client
      .from("organizations")
      .update({ [column]: value })
      .eq("id", viewer.orgId)
      .select(column);
    if (!error && (data?.length ?? 0) > 0) return { ok: true };
    logWarn("Church setting not saved", error ?? undefined, { route: SETTINGS, step: column });
  } catch (error) {
    logWarn("Church setting not saved", error, { route: SETTINGS, step: column });
  }
  return { ok: false, message: failureMessage(action) };
}

export const saveDirectoryVisibility = (client: SupabaseClient, viewer: Viewer, orgWide: boolean) =>
  saveOrganization(client, viewer, "directory_visibility", orgWide ? "org" : "shared_groups", "change who can see the directory");

export const saveGroupDiscovery = (client: SupabaseClient, viewer: Viewer, on: boolean) =>
  saveOrganization(client, viewer, "group_discovery", on, "update the setting");

export const saveGroupCreationPolicy = (client: SupabaseClient, viewer: Viewer, policy: GroupCreationPolicy) =>
  saveOrganization(client, viewer, "group_creation_policy", policy, "save who can add groups");

export const saveInviteLinkPolicy = (client: SupabaseClient, viewer: Viewer, policy: InviteLinkPolicy) =>
  saveOrganization(client, viewer, "invite_link_policy", policy, "save the invite link setting");

export const saveMessagesEnabled = (client: SupabaseClient, viewer: Viewer, on: boolean) =>
  saveOrganization(client, viewer, "messages_enabled", on, "update the setting");

export const saveTimeZone = (client: SupabaseClient, viewer: Viewer, zone: string) =>
  saveOrganization(client, viewer, "timezone", zone, "save the time zone");

export const savePrayerRetention = (client: SupabaseClient, viewer: Viewer, retention: PrayerRetention) =>
  saveOrganization(
    client,
    viewer,
    "prayer_request_retention_months",
    retention === "off" ? null : retention,
    "save the prayer request setting",
  );

/** An update, not an upsert: every church has this row, and site_settings has no insert policy. */
export async function saveStewardsCanManage(client: SupabaseClient, viewer: Viewer, on: boolean): Promise<WriteResult> {
  try {
    const { data, error } = await client
      .from("site_settings")
      .update({ value: on ? "stewards" : "admins", updated_at: new Date().toISOString() })
      .eq("org_id", viewer.orgId)
      .eq("key", "giving_manage_mode")
      .select("key");
    if (!error && (data?.length ?? 0) > 0) return { ok: true };
    logWarn("Church setting not saved", error ?? undefined, { route: SETTINGS, step: "giving_manage_mode" });
  } catch (error) {
    logWarn("Church setting not saved", error, { route: SETTINGS, step: "giving_manage_mode" });
  }
  return { ok: false, message: failureMessage("update the setting") };
}

export async function readChurchUsage(client: SupabaseClient, viewer: Viewer, days: UsagePeriod): Promise<UsageTotal[]> {
  const { data, error } = await client.rpc("usage_count_totals", { _org_id: viewer.orgId, _days: days });
  if (error) throw new ReadError(logError("Usage totals read failed", error, { route: USAGE, step: "usage_count_totals" }), error);
  return ((data ?? []) as UsageTotal[]).map((row) => ({ kind: row.kind, pattern: row.pattern, total: Number(row.total) }));
}

export async function readChurchMemberEmails(client: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await fetchAll((from, to) => client.rpc("admin_member_emails").order("profile_id").range(from, to));
  if (error) throw new ReadError(logError("Import members: failed to check existing members", error, { route: IMPORT, step: "admin_member_emails" }), error);
  return new Set(
    ((data ?? []) as { email: string | null }[]).map((row) => row.email?.toLowerCase()).filter((email): email is string => !!email),
  );
}

function bulkResult(body: unknown): BulkInviteResult | null {
  if (!body || typeof body !== "object") return null;
  const { sent, skipped, errors } = body as Record<string, unknown>;
  if (typeof sent !== "number" || typeof skipped !== "number") return null;
  if (!Array.isArray(errors) || !errors.every((e): e is string => typeof e === "string")) return null;
  return { ok: true, sent, skipped, errors };
}

export async function inviteBulk(client: SupabaseClient, emails: string[]): Promise<BulkInviteResult> {
  let answer: Awaited<ReturnType<typeof web>>;
  try {
    answer = await web(
      client,
      "/api/admin/invite-bulk",
      { method: "POST", body: JSON.stringify({ emails }) },
      INVITE_TIMEOUT_MS,
      (response) => response.json().catch(() => null),
    );
  } catch {
    return { ok: false, message: NETWORK_ERROR };
  }
  if (answer === "signedOut") return { ok: false, message: failureMessage("send the invites", 401) };
  const result = answer.status === 200 ? bulkResult(answer.body) : null;
  if (result) return result;
  logWarn("Import members refused", undefined, { route: IMPORT, step: "invite_bulk", ids: { status: answer.status } });
  // A 200 that isn't the route's answer is the sign-in page: the session wasn't accepted.
  const status = answer.status === 200 ? 401 : answer.status;
  return { ok: false, message: failureMessage("send the invites", status, { 413: BULK_INVITE_TOO_MANY }) };
}

/** The route's file name, kept to letters, digits and dashes, or the web's fallback name. */
export function exportFileName(disposition: string | null, today: Date = new Date()): string {
  const named = /filename="([^"]+)\.csv"/.exec(disposition ?? "")?.[1]?.replace(/[^A-Za-z0-9-]/g, "");
  return `${named || `members-${today.toISOString().slice(0, 10)}`}.csv`;
}

export async function exportMembers(client: SupabaseClient): Promise<MembersExport> {
  const action = "export the members";
  let answer: Awaited<ReturnType<typeof web>>;
  try {
    answer = await web(client, "/api/admin/members/export", { method: "GET" }, EXPORT_TIMEOUT_MS, (response) => response.text());
  } catch {
    return { ok: false, message: failureMessage(action, "network") };
  }
  if (answer === "signedOut") return { ok: false, message: failureMessage(action, 401) };
  const type = answer.response.headers.get("Content-Type") ?? "";
  if (answer.status === 200 && type.startsWith("text/csv") && typeof answer.body === "string") {
    return { ok: true, fileName: exportFileName(answer.response.headers.get("Content-Disposition")), csv: answer.body };
  }
  // Only the status: the body of a refusal is plain text, and of a success, the whole church's roster.
  logWarn("Members export refused", undefined, { route: MEMBERS, step: "export", ids: { status: answer.status } });
  return { ok: false, message: failureMessage(action, answer.status === 200 ? 401 : answer.status) };
}

export function createSupabaseChurchSettings(client: SupabaseClient): ChurchSettingsBackend {
  return {
    churchSettings: (viewer) => readChurchSettings(client, viewer),
    saveDirectoryVisibility: (viewer, orgWide) => saveDirectoryVisibility(client, viewer, orgWide),
    saveGroupDiscovery: (viewer, on) => saveGroupDiscovery(client, viewer, on),
    saveGroupCreationPolicy: (viewer, policy) => saveGroupCreationPolicy(client, viewer, policy),
    saveInviteLinkPolicy: (viewer, policy) => saveInviteLinkPolicy(client, viewer, policy),
    saveStewardsCanManage: (viewer, on) => saveStewardsCanManage(client, viewer, on),
    saveTimeZone: (viewer, zone) => saveTimeZone(client, viewer, zone),
    savePrayerRetention: (viewer, retention) => savePrayerRetention(client, viewer, retention),
    saveMessagesEnabled: (viewer, on) => saveMessagesEnabled(client, viewer, on),
    churchUsage: (viewer, days) => readChurchUsage(client, viewer, days),
    churchMemberEmails: () => readChurchMemberEmails(client),
    inviteBulk: (emails) => inviteBulk(client, emails),
    exportMembers: () => exportMembers(client),
  };
}
