import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logError } from "@/log";
import { movedNotice, type EmailOutcome } from "@/shared/emailOutcome";
import { failureMessage } from "@/shared/errorCopy";
import { addressRow } from "@/shared/hostingFields";
import type { ReplyStatus } from "@/shared/supperLabels";

import type { WriteResult } from "./backend";
import { callWeb, type WebAnswer } from "./householdWrites";
import type { SupperBackend } from "./supperBackend";
import { readNextSupper, readSupperClub, supperClubEnabled } from "./supperReads";
import type { BringListSave, SupperFeedLink, SupperMoved, SupperSignUpInput, SupperSignUpResult } from "./supperTypes";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/group/supper-club";

const ALREADY_SIGNED_UP = "Someone in this party is already signed up for this rotation.";
const SIGN_UPS_CLOSED = "Sign-ups are closed.";

type Failure = { code?: string } | null | undefined;
type Written = { data: unknown; error: Failure };

const codeOf = (error: unknown): string | undefined =>
  error && typeof error === "object" ? ((error as { code?: unknown }).code as string | undefined) : undefined;

/** How many rows a write returned. A filtered write that matched none reports no error. */
const count = (written: Written): number => (Array.isArray(written.data) ? written.data.length : 0);

/** A write that must change at least one row; a refusal is logged under its step and answered with `action`'s copy. */
function settle(written: Written, step: string, action: string): WriteResult {
  if (!written.error && count(written) > 0) return { ok: true };
  logError("Supper club write failed", written.error ?? { code: "no_rows" }, { route: ROUTE, step });
  return { ok: false, message: failureMessage(action) };
}

export async function supperSignUp(
  client: SupabaseClient,
  viewer: Viewer,
  input: SupperSignUpInput,
): Promise<SupperSignUpResult> {
  let partyId = input.partyId;
  const fail = (action: string, step: string, error?: Failure): SupperSignUpResult => {
    const code = codeOf(error);
    if (code !== "23505" && code !== "SC003") {
      logError("Supper club sign-up failed", error ?? { code: "no_rows" }, { route: ROUTE, step });
    }
    const message = code === "23505" ? ALREADY_SIGNED_UP : code === "SC003" ? SIGN_UPS_CLOSED : failureMessage(action);
    return { ok: false, message, partyId };
  };

  if (!partyId) {
    const { data, error } = await client.rpc("supper_party_create", {
      _rotation_id: input.rotationId,
      _profile_ids: input.partnerId ? [viewer.userId, input.partnerId] : [viewer.userId],
    });
    if (error || typeof data !== "string" || !data) return fail("sign up", "supper_party_create", error);
    partyId = data;
  }

  const { canHost } = input;
  const accessNotes = input.accessNotes.trim();
  const pets = input.pets.trim();
  const updated: Written = await client
    .from("supper_parties")
    .update({
      can_host: canHost,
      seats: canHost ? Number(input.seats) : null,
      preferred_rotation_date_id:
        canHost && input.format === "same_table_rotating" && input.preferredDateId ? input.preferredDateId : null,
      kids_welcome: canHost ? input.kidsWelcome : null,
      access_notes: canHost && accessNotes ? accessNotes : null,
      pets: canHost && pets ? pets : null,
    })
    .eq("org_id", viewer.orgId)
    .eq("id", partyId)
    .select("id");
  if (updated.error || count(updated) === 0) return fail("save your sign-up", "supper_parties", updated.error);

  const keys = { party_id: partyId, rotation_id: input.rotationId, group_id: input.groupId };
  const foodNotes = input.foodNotes.trim();
  const clear = (table: string) =>
    client.from(table).delete().eq("org_id", viewer.orgId).eq("party_id", partyId).select("party_id");
  const [address, notes]: Written[] = await Promise.all([
    canHost
      ? client
          .from("supper_party_addresses")
          .upsert(addressRow(keys, input.address), { onConflict: "party_id" })
          .select("party_id")
      : clear("supper_party_addresses"),
    foodNotes
      ? client
          .from("supper_party_notes")
          .upsert({ ...keys, food_notes: foodNotes }, { onConflict: "party_id" })
          .select("party_id")
      : clear("supper_party_notes"),
  ]);
  if (address.error || (canHost && count(address) === 0)) {
    return fail("save your address", "supper_party_addresses", address.error);
  }
  if (notes.error || (foodNotes && count(notes) === 0)) return fail("save your food needs", "supper_party_notes", notes.error);

  if (input.format === "new_tables") {
    const chosen = canHost ? input.unavailable : [];
    const { data, error } = await client.rpc("supper_party_unavailable_dates_replace", {
      _party_id: partyId,
      _rotation_date_ids: chosen,
    });
    if (error || data !== chosen.length) return fail("save the dates you can't host", "supper_unavailable_dates", error);
  }
  return { ok: true };
}

export async function supperRemoveSignUp(client: SupabaseClient, viewer: Viewer, partyId: string): Promise<WriteResult> {
  return settle(
    await client.from("supper_parties").delete().eq("org_id", viewer.orgId).eq("id", partyId).select("id"),
    "supper_parties_delete",
    "withdraw",
  );
}

export async function supperWithdraw(
  client: SupabaseClient,
  viewer: Viewer,
  partyId: string,
  label: string,
): Promise<WriteResult> {
  return settle(
    await client
      .from("supper_parties")
      .update({ status: "withdrawn" })
      .eq("org_id", viewer.orgId)
      .eq("id", partyId)
      .select("id"),
    "supper_parties_withdraw",
    label.toLowerCase(),
  );
}

export async function supperJoinWaitlist(
  client: SupabaseClient,
  viewer: Viewer,
  rotationId: string,
  partnerId: string | null,
): Promise<WriteResult> {
  const { error } = await client.rpc("supper_party_create", {
    _rotation_id: rotationId,
    _profile_ids: partnerId ? [viewer.userId, partnerId] : [viewer.userId],
  });
  if (!error) return { ok: true };
  if (codeOf(error) === "23505") return { ok: false, message: ALREADY_SIGNED_UP };
  logError("Supper club waiting list join failed", error, { route: ROUTE, step: "supper_party_create" });
  return { ok: false, message: failureMessage("join the waiting list") };
}

export async function supperReply(
  client: SupabaseClient,
  _viewer: Viewer,
  supperId: string,
  profileId: string,
  status: ReplyStatus,
): Promise<WriteResult> {
  return settle(
    await client
      .from("supper_replies")
      .upsert({ supper_id: supperId, profile_id: profileId, status }, { onConflict: "supper_id,profile_id" })
      .select("supper_id"),
    "supper_replies",
    "save the reply",
  );
}

export async function supperSaveBringList(
  client: SupabaseClient,
  viewer: Viewer,
  { supper, items, cleared }: BringListSave,
): Promise<WriteResult> {
  const upserts = items.map(({ partyId, item }) => ({
    supper_id: supper.id,
    party_id: partyId,
    rotation_id: supper.rotationId,
    group_id: supper.groupId,
    table_id: supper.tableId,
    item,
  }));
  const none: Written = { data: [], error: null };
  const [written, removed]: Written[] = await Promise.all([
    upserts.length
      ? client.from("supper_contributions").upsert(upserts, { onConflict: "supper_id,party_id" }).select("party_id")
      : none,
    cleared.length
      ? client
          .from("supper_contributions")
          .delete()
          .eq("org_id", viewer.orgId)
          .eq("supper_id", supper.id)
          .in("party_id", cleared)
          .select("party_id")
      : none,
  ]);
  // A count short of what was sent is a refusal, and part of the list may have been saved.
  if (written.error || removed.error || count(written) !== upserts.length || count(removed) !== cleared.length) {
    logError("Supper club bring list save failed", written.error ?? removed.error ?? { code: "no_rows" }, {
      route: ROUTE,
      step: "supper_contributions",
    });
    return { ok: false, message: failureMessage("save what guests bring"), changed: true };
  }
  return { ok: true };
}

export async function supperHostUnavailable(
  client: SupabaseClient,
  viewer: Viewer,
  supperId: string,
  value: boolean,
): Promise<WriteResult> {
  return settle(
    await client
      .from("suppers")
      .update({ host_unavailable: value })
      .eq("org_id", viewer.orgId)
      .eq("id", supperId)
      .select("id"),
    "suppers_host_unavailable",
    "save that",
  );
}

export async function supperLength(
  client: SupabaseClient,
  viewer: Viewer,
  supperId: string,
  minutes: number,
): Promise<WriteResult> {
  return settle(
    await client
      .from("suppers")
      .update({ length_minutes: minutes })
      .eq("org_id", viewer.orgId)
      .eq("id", supperId)
      .select("id"),
    "suppers_length",
    "change the length",
  );
}

const field = (body: unknown, key: string): unknown =>
  body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined;

/** The route's answer about its emails, or null when the body is something else, such as the sign-in page. */
function emailOutcomeOf(body: unknown): EmailOutcome | null {
  const sent = field(body, "sent");
  const capped = field(body, "capped");
  const unsent = field(body, "unsent");
  if (typeof sent !== "number" || typeof capped !== "boolean" || typeof unsent !== "boolean") return null;
  const queued = field(body, "queued");
  return {
    sent,
    ...(typeof queued === "number" && queued > 0 ? { queued } : {}),
    capped,
    unsent,
    ...(field(body, "unchanged") === true ? { unchanged: true } : {}),
  };
}

const MOVE_STEP = "supper_move";

export async function supperMove(client: SupabaseClient, supperId: string, startsAt: string): Promise<SupperMoved> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/supper-club/suppers/${supperId}/move`, {
      method: "POST",
      body: JSON.stringify({ startsAt }),
    });
  } catch (error) {
    logError("Supper move failed", error, { route: ROUTE, step: MOVE_STEP });
    return { ok: false, message: failureMessage("move the supper") };
  }
  if (answer === "signedOut") return { ok: false, message: failureMessage("move the supper") };
  const outcome = answer.status === 200 ? emailOutcomeOf(answer.body) : null;
  if (outcome) return { ok: true, notice: movedNotice("Supper moved.", outcome) };
  // These two statuses carry a sentence the route wrote for the person moving the supper.
  const said = answer.status === 400 || answer.status === 409 ? field(answer.body, "error") : undefined;
  if (typeof said === "string" && said) return { ok: false, message: said };
  logError("Supper move refused", { status: answer.status }, { route: ROUTE, step: MOVE_STEP });
  return { ok: false, message: failureMessage("move the supper") };
}

const FEED_STEP = "supper_feed_token";

/** Never logs or keeps the answer: the token in it opens the member's suppers and their addresses. */
export async function supperFeedLink(client: SupabaseClient): Promise<SupperFeedLink> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/supper-club/feed-token", { method: "POST" });
  } catch (error) {
    logError("Supper calendar link failed", error, { route: ROUTE, step: FEED_STEP });
    return { ok: false, message: failureMessage("make the link", "network") };
  }
  if (answer === "signedOut") return { ok: false, message: failureMessage("make the link", 401) };
  const token = answer.status === 200 ? field(answer.body, "token") : undefined;
  if (typeof token === "string" && token) {
    return { ok: true, url: webUrl(`/api/supper-club/feed.ics?token=${encodeURIComponent(token)}`) };
  }
  logError("Supper calendar link refused", { status: answer.status }, { route: ROUTE, step: FEED_STEP });
  return { ok: false, message: failureMessage("make the link", answer.status === 200 ? undefined : answer.status) };
}

export function createSupabaseSupper(client: SupabaseClient): SupperBackend {
  return {
    supperClubEnabled: (viewer, groupId) => supperClubEnabled(client, viewer, groupId),
    supperClub: (viewer, group) => readSupperClub(client, viewer, group),
    supperSignUp: (viewer, input) => supperSignUp(client, viewer, input),
    supperRemoveSignUp: (viewer, partyId) => supperRemoveSignUp(client, viewer, partyId),
    supperWithdraw: (viewer, partyId, label) => supperWithdraw(client, viewer, partyId, label),
    supperJoinWaitlist: (viewer, rotationId, partnerId) => supperJoinWaitlist(client, viewer, rotationId, partnerId),
    supperReply: (viewer, supperId, profileId, status) => supperReply(client, viewer, supperId, profileId, status),
    supperSaveBringList: (viewer, save) => supperSaveBringList(client, viewer, save),
    supperHostUnavailable: (viewer, supperId, value) => supperHostUnavailable(client, viewer, supperId, value),
    supperLength: (viewer, supperId, minutes) => supperLength(client, viewer, supperId, minutes),
    supperMove: (supperId, startsAt) => supperMove(client, supperId, startsAt),
    supperFeedLink: () => supperFeedLink(client),
    nextSupper: (viewer, groupId) => readNextSupper(client, viewer, groupId),
  };
}
