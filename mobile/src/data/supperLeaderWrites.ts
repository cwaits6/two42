import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { deletedNotice, movedNotice, publishedNotice, rotationDeletedNotice, type EmailOutcome } from "@/shared/emailOutcome";
import { failureMessage } from "@/shared/errorCopy";
import { addressRow } from "@/shared/hostingFields";
import type { RotationStatus } from "@/shared/supperLabels";
import type { Draft } from "@/shared/supperShuffle";

import type { WriteResult } from "./backend";
import { callWeb, field, type WebAnswer } from "./householdWrites";
import type { SupperLeaderBackend } from "./supperLeaderBackend";
import { readRotationForm, readSupperRotation, readSupperTables } from "./supperLeaderReads";
import type { HostingDetails, RotationAdded, RotationColumns, SupperEmailed } from "./supperLeaderTypes";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/group/supper-club/rotation";

export const ANOTHER_ROTATION = "Another rotation in this group is taking sign-ups or running.";
export const DATE_OUTSIDE = "Choose a date within the rotation.";
const ALREADY_SIGNED_UP = "Someone in this party is already signed up for this rotation.";

type Written = { data: unknown; error: { code?: string } | null };

const count = (written: Written): number => (Array.isArray(written.data) ? written.data.length : 0);

/** A write that must change at least one row; a filtered write that matched none reports no error. */
function settle(written: Written, step: string, action: string, known: Record<string, string> = {}): WriteResult {
  if (!written.error && count(written) > 0) return { ok: true };
  const said = written.error?.code ? known[written.error.code] : undefined;
  if (said) return { ok: false, message: said };
  logError("Supper club write failed", written.error ?? { code: "no_rows" }, { route: ROUTE, step });
  return { ok: false, message: failureMessage(action) };
}

/** The route's answer about its emails, or null when the body is something else, such as the sign-in page. */
function emailOutcomeOf(body: unknown): EmailOutcome | null {
  const sent = field(body, "sent");
  const queued = field(body, "queued");
  const unsent = field(body, "unsent");
  if (typeof sent !== "number" || typeof unsent !== "boolean") return null;
  return { sent, unsent, ...(typeof queued === "number" ? { queued } : {}), ...(field(body, "unchanged") === true ? { unchanged: true } : {}) };
}

/** Calls a Supper club route that emails the tables, answering in the web's words. */
async function emailingRoute(
  client: SupabaseClient,
  path: string,
  init: RequestInit,
  step: string,
  action: string,
  /** The statuses whose body carries a sentence the route wrote for the leader. */
  said: number[],
  notice: (body: unknown, outcome: EmailOutcome) => SupperEmailed,
  /** Publish names the network or the status in its refusal, as the web's does; the date routes don't. */
  detailed = false,
  timeoutMs?: number,
): Promise<SupperEmailed> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, path, init, timeoutMs);
  } catch (error) {
    logError("Supper club route failed", error, { route: ROUTE, step });
    return { ok: false, message: detailed ? failureMessage(action, "network") : failureMessage(action) };
  }
  if (answer === "signedOut") return { ok: false, message: detailed ? failureMessage(action, 401) : failureMessage(action) };
  const outcome = answer.status === 200 ? emailOutcomeOf(answer.body) : null;
  if (outcome) return notice(answer.body, outcome);
  const changed = answer.status === 409 && field(answer.body, "tablesChanged") === true;
  const sentence = said.includes(answer.status) || changed ? field(answer.body, "error") : undefined;
  if (typeof sentence === "string" && sentence) {
    return changed ? { ok: false, message: sentence, reload: true } : { ok: false, message: sentence };
  }
  logError("Supper club route refused", { status: answer.status }, { route: ROUTE, step });
  return {
    ok: false,
    message: detailed && answer.status !== 200 ? failureMessage(action, answer.status) : failureMessage(action),
  };
}

export function supperDateMove(client: SupabaseClient, dateId: string, startsAt: string): Promise<SupperEmailed> {
  return emailingRoute(
    client,
    `/api/supper-club/rotation-dates/${dateId}/move`,
    { method: "POST", body: JSON.stringify({ startsAt }) },
    "rotation_date_move",
    "move the date",
    [400, 409],
    (_body, outcome) => ({ ok: true, notice: movedNotice("Date moved.", outcome) }),
  );
}

export function supperDateDelete(client: SupabaseClient, dateId: string): Promise<SupperEmailed> {
  return emailingRoute(
    client,
    `/api/supper-club/rotation-dates/${dateId}`,
    { method: "DELETE" },
    "rotation_date_delete",
    "delete the date",
    [400],
    (_body, outcome) => ({ ok: true, notice: deletedNotice(outcome) }),
  );
}

// The route answers within 50 seconds, however slow its sends are; giving up sooner would say a delete that landed failed.
const ROTATION_DELETE_TIMEOUT_MS = 60_000;

export function supperRotationDelete(client: SupabaseClient, rotationId: string, status: RotationStatus): Promise<SupperEmailed> {
  return emailingRoute(
    client,
    `/api/supper-club/rotations/${rotationId}?status=${status}`,
    { method: "DELETE" },
    "rotation_delete",
    "delete the rotation",
    [409],
    (_body, outcome) => ({ ok: true, notice: rotationDeletedNotice(outcome) }),
    false,
    ROTATION_DELETE_TIMEOUT_MS,
  );
}

/** Publishes only when the saved draft is still `draft`, the one the leader confirmed. */
export function supperPublish(client: SupabaseClient, rotationId: string, draft: Draft): Promise<SupperEmailed> {
  return emailingRoute(
    client,
    `/api/supper-club/rotations/${rotationId}/publish`,
    { method: "POST", body: JSON.stringify({ draft }) },
    "tables_publish",
    "publish the tables",
    [400],
    (body, outcome) => {
      const changed = field(body, "changed");
      return { ok: true, notice: publishedNotice({ ...outcome, changed: typeof changed === "number" ? changed : 0 }) };
    },
    true,
  );
}

export async function supperRotationAdd(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  row: RotationColumns,
  previousRotationId: string | null,
  starts: string[],
): Promise<RotationAdded> {
  const { data, error } = await client
    .from("supper_rotations")
    .insert({ ...row, group_id: groupId, created_by: viewer.userId, previous_rotation_id: previousRotationId })
    .select("id");
  const rotationId = Array.isArray(data) ? (data[0] as { id?: string } | undefined)?.id : undefined;
  if (error || !rotationId) {
    logError("Supper club write failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "supper_rotations_insert" });
    return { ok: false, message: failureMessage("add the rotation") };
  }
  if (starts.length === 0) return { ok: true, rotationId, datesAdded: true };
  const added: Written = await client
    .from("supper_rotation_dates")
    .insert(starts.map((starts_at) => ({ rotation_id: rotationId, group_id: groupId, starts_at })))
    .select("id");
  const datesAdded = !added.error && count(added) === starts.length;
  if (!datesAdded) {
    logError("Supper club write failed", added.error ?? { code: "no_rows" }, { route: ROUTE, step: "supper_rotation_dates_insert" });
  }
  return { ok: true, rotationId, datesAdded };
}

export async function supperRotationSave(
  client: SupabaseClient,
  viewer: Viewer,
  rotationId: string,
  row: Partial<RotationColumns>,
): Promise<WriteResult> {
  return settle(
    await client.from("supper_rotations").update(row).eq("org_id", viewer.orgId).eq("id", rotationId).select("id"),
    "supper_rotations_update",
    "save the rotation",
  );
}

const setStatus = (client: SupabaseClient, viewer: Viewer, rotationId: string, status: "open" | "ended") =>
  client.from("supper_rotations").update({ status }).eq("org_id", viewer.orgId).eq("id", rotationId).select("id");

export async function supperRotationOpen(client: SupabaseClient, viewer: Viewer, rotationId: string): Promise<WriteResult> {
  return settle(await setStatus(client, viewer, rotationId, "open"), "supper_rotations_open", "open sign-ups", {
    "23505": ANOTHER_ROTATION,
  });
}

export async function supperRotationEnd(client: SupabaseClient, viewer: Viewer, rotationId: string): Promise<WriteResult> {
  return settle(await setStatus(client, viewer, rotationId, "ended"), "supper_rotations_end", "end the rotation");
}

export async function supperDateAdd(
  client: SupabaseClient,
  rotationId: string,
  groupId: string,
  startsAt: string,
): Promise<WriteResult> {
  return settle(
    await client
      .from("supper_rotation_dates")
      .insert({ rotation_id: rotationId, group_id: groupId, starts_at: startsAt })
      .select("id"),
    "supper_rotation_dates_insert",
    "add the date",
    { SC004: DATE_OUTSIDE },
  );
}

export async function supperDatesPropose(client: SupabaseClient, rotationId: string, starts: string[]): Promise<WriteResult> {
  const { data, error } = await client.rpc("supper_rotation_dates_replace", { _rotation_id: rotationId, _starts_at: starts });
  if (!error && data === starts.length) return { ok: true };
  logError("Supper club write failed", error ?? { code: "count" }, { route: ROUTE, step: "supper_rotation_dates_replace" });
  return { ok: false, message: failureMessage("replace the dates") };
}

export async function supperDraftSave(
  client: SupabaseClient,
  rotationId: string,
  groupId: string,
  draft: Draft,
): Promise<WriteResult> {
  return settle(
    await client
      .from("supper_drafts")
      .upsert({ rotation_id: rotationId, group_id: groupId, body: JSON.parse(JSON.stringify(draft)) }, { onConflict: "rotation_id" })
      .select("rotation_id"),
    "supper_drafts",
    "save the tables",
  );
}

export async function supperHostingDetails(
  client: SupabaseClient,
  viewer: Viewer,
  { party, rotationId, groupId, seats, address }: HostingDetails,
): Promise<WriteResult> {
  // The address first: a party marked as a host must never be left without one.
  const written: Written = await client
    .from("supper_party_addresses")
    .upsert(addressRow({ party_id: party.id, rotation_id: rotationId, group_id: groupId }, address), { onConflict: "party_id" })
    .select("party_id");
  if (written.error || count(written) === 0) return settle(written, "supper_party_addresses", "save the hosting details");
  return settle(
    await client
      .from("supper_parties")
      .update({ can_host: true, seats: Number(seats) })
      .eq("org_id", viewer.orgId)
      .eq("id", party.id)
      .select("id"),
    "supper_parties_hosting",
    "save the hosting details",
  );
}

export async function supperPartyAdd(client: SupabaseClient, rotationId: string, profileIds: string[]): Promise<WriteResult> {
  const { error } = await client.rpc("supper_party_create", { _rotation_id: rotationId, _profile_ids: profileIds });
  if (!error) return { ok: true };
  if ((error as { code?: string }).code === "23505") return { ok: false, message: ALREADY_SIGNED_UP };
  logError("Supper club write failed", error, { route: ROUTE, step: "supper_party_create" });
  return { ok: false, message: failureMessage("add the party") };
}

export async function supperPartyRemove(
  client: SupabaseClient,
  viewer: Viewer,
  partyId: string,
  published: boolean,
): Promise<WriteResult> {
  // A party at a published table withdraws: the database keeps its seats at suppers already held, which deleting it would lose.
  const parties = client.from("supper_parties");
  return settle(
    await (published ? parties.update({ status: "withdrawn" }) : parties.delete())
      .eq("org_id", viewer.orgId)
      .eq("id", partyId)
      .select("id"),
    published ? "supper_parties_withdraw" : "supper_parties_delete",
    "remove the party",
  );
}

export function createSupabaseSupperLeader(client: SupabaseClient): SupperLeaderBackend {
  return {
    supperRotation: (viewer, group, rotationId) => readSupperRotation(client, viewer, group, rotationId),
    supperTables: (viewer, group, rotationId) => readSupperTables(client, viewer, group, rotationId),
    supperRotationForm: (viewer, group, ids) => readRotationForm(client, viewer, group, ids),
    supperRotationAdd: (viewer, groupId, row, previous, starts) =>
      supperRotationAdd(client, viewer, groupId, row, previous, starts),
    supperRotationSave: (viewer, rotationId, row) => supperRotationSave(client, viewer, rotationId, row),
    supperRotationOpen: (viewer, rotationId) => supperRotationOpen(client, viewer, rotationId),
    supperRotationEnd: (viewer, rotationId) => supperRotationEnd(client, viewer, rotationId),
    supperRotationDelete: (rotationId, status) => supperRotationDelete(client, rotationId, status),
    supperDateAdd: (_viewer, rotationId, groupId, startsAt) => supperDateAdd(client, rotationId, groupId, startsAt),
    supperDatesPropose: (rotationId, starts) => supperDatesPropose(client, rotationId, starts),
    supperDateMove: (dateId, startsAt) => supperDateMove(client, dateId, startsAt),
    supperDateDelete: (dateId) => supperDateDelete(client, dateId),
    supperDraftSave: (_viewer, rotationId, groupId, draft) => supperDraftSave(client, rotationId, groupId, draft),
    supperPublish: (rotationId, draft) => supperPublish(client, rotationId, draft),
    supperHostingDetails: (viewer, details) => supperHostingDetails(client, viewer, details),
    supperPartyAdd: (rotationId, profileIds) => supperPartyAdd(client, rotationId, profileIds),
    supperPartyRemove: (viewer, partyId, published) => supperPartyRemove(client, viewer, partyId, published),
  };
}
