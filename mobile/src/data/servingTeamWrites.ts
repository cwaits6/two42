import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { emailSentCopy } from "@/shared/emailTeam";
import { failureMessage } from "@/shared/errorCopy";
import { TEAM_REQUEST_COPY, answerFailure, approvedLine, askFailure, cancelFailure, isNotWaiting } from "@/shared/teamRequests";

import { callWeb, type WebAnswer } from "./householdWrites";
import type {
  ServingLinkMode,
  ServingSettingsInput,
  ServingTeamRow,
  ServingWriteResult,
  TeamFormInput,
  TeamRequestAnswer,
} from "./servingBackend";
import type { Viewer } from "./types";

const TEAM_ROUTE = "/g/[groupId]/group/serving/[teamId]";
const TEAMS_ROUTE = "/g/[groupId]/group/settings/teams";

// A fetch that never got an answer comes back from PostgREST with status 0.
const failure = (status: number): number | "network" => (status === 0 ? "network" : status);

export { emailSentCopy };

// The web confirms a lead change or a move only by showing it, so those answer with no words.
const done = (message: string): ServingWriteResult => ({ ok: true, message });
const refused = (message: string): ServingWriteResult => ({ ok: false, message });

// Every write selects the rows it touched: a write row-level security filters to nothing reports success.

/** Puts a person on a team or takes them off it, in the web's words. */
export async function setTeamMember(
  client: SupabaseClient,
  person: { id: string; name: string },
  team: { id: string; name: string },
  member: boolean,
): Promise<ServingWriteResult> {
  if (member) {
    const { data, error, status } = await client
      .from("team_members")
      .insert({ profile_id: person.id, team_id: team.id })
      .select("profile_id");
    if (error || !data?.length) {
      return refused(
        failureMessage(`add ${person.name} to ${team.name}`, error ? failure(status) : undefined, {
          409: `${person.name} is already on ${team.name}.`,
        }),
      );
    }
    return done(`Added ${person.name} to ${team.name}.`);
  }
  const { data, error, status } = await client
    .from("team_members")
    .delete()
    .eq("profile_id", person.id)
    .eq("team_id", team.id)
    .select("profile_id");
  if (error || !data?.length) {
    return refused(failureMessage(`remove ${person.name} from ${team.name}`, error ? failure(status) : undefined));
  }
  return done(`Removed ${person.name} from ${team.name}.`);
}

export async function setTeamLead(client: SupabaseClient, teamId: string, profileId: string, lead: boolean): Promise<ServingWriteResult> {
  const { data, error } = await client
    .from("team_members")
    .update({ is_leader: lead })
    .eq("profile_id", profileId)
    .eq("team_id", teamId)
    .select("profile_id");
  if (error || !data?.length) return refused(failureMessage("change the team lead"));
  return done("");
}

export async function saveTeamSettings(
  client: SupabaseClient,
  viewer: Viewer,
  teamId: string,
  input: ServingSettingsInput,
): Promise<ServingWriteResult> {
  const { data, error } = await client
    .from("serving_team_settings")
    .upsert({
      team_id: teamId,
      enabled: input.enabled,
      reminder_days: input.reminder_days,
      schedule: input.schedule,
      window_weeks: input.window_weeks,
      date_from: input.schedule === "set" ? input.date_from : null,
      date_to: input.schedule === "set" ? input.date_to : null,
      extra_weeks: input.extra_weeks,
      send_hour: input.send_hour,
      updated_by: viewer.userId,
    })
    .select("team_id");
  if (error || !data?.length) return refused(failureMessage("save the team settings"));
  return done("Team settings saved.");
}

/** Through the server's function, which admits a team lead; the policy on the table's own updates admits none. */
export async function setTeamChat(client: SupabaseClient, teamId: string, on: boolean): Promise<ServingWriteResult> {
  const { error } = await client.rpc("team_chat_set", { _team_id: teamId, _on: on });
  if (error) {
    logError("Team chat save failed", error, { route: TEAM_ROUTE, step: "team_chat_set" });
    return refused("Couldn’t change Team chat. Try again.");
  }
  return done("");
}

/** Through the server's function: the column takes no direct write from a team lead. */
export async function setTeamRequests(client: SupabaseClient, teamId: string, on: boolean): Promise<ServingWriteResult> {
  const { error } = await client.rpc("team_requests_set", { _team_id: teamId, _on: on });
  if (error) {
    logError("Team requests setting save failed", error, { route: TEAM_ROUTE, step: "team_requests_set" });
    return refused(failureMessage(`change ${TEAM_REQUEST_COPY.setting}`));
  }
  return done("");
}

export async function askToJoin(client: SupabaseClient, teamId: string): Promise<ServingWriteResult> {
  const { error } = await client.rpc("team_join_request_ask", { _team_id: teamId });
  if (error) {
    logError("Ask to join failed", error, { route: TEAM_ROUTE, step: "team_join_request_ask" });
    return refused(askFailure(error));
  }
  // The page shows Request sent in place of the button, which is the confirmation.
  return done("");
}

export async function cancelRequest(client: SupabaseClient, teamId: string, askedAt: string): Promise<ServingWriteResult> {
  const { error } = await client.rpc("team_join_request_cancel", { _team_id: teamId, _asked_at: askedAt });
  if (error) {
    logError("Cancel request failed", error, { route: TEAM_ROUTE, step: "team_join_request_cancel" });
    return refused(cancelFailure(error));
  }
  return done(TEAM_REQUEST_COPY.cancelled);
}

export async function answerRequest(
  client: SupabaseClient,
  request: { id: string; name: string },
  approve: boolean,
): Promise<TeamRequestAnswer> {
  const { error } = await client.rpc("team_join_request_answer", { _request_id: request.id, _approve: approve });
  if (error) {
    logError("Team request answer failed", error, { route: TEAM_ROUTE, step: "team_join_request_answer" });
    return { ...refused(answerFailure(error)), gone: isNotWaiting(error) };
  }
  return done(approve ? approvedLine(request.name) : TEAM_REQUEST_COPY.declined);
}

/**
 * Asks the team through the web app's route, which sends the open dates to
 * each person's phone or by email. The app never sends them itself.
 */
export async function emailTeam(client: SupabaseClient, teamId: string, message: string): Promise<ServingWriteResult> {
  let answer: WebAnswer;
  try {
    // The route's `groupId` is the team's id.
    answer = await callWeb(client, "/api/serving/broadcast", {
      method: "POST",
      body: JSON.stringify({ groupId: teamId, message: message.trim() || undefined }),
    });
  } catch (error) {
    logError("Ask the team failed", error, { route: TEAM_ROUTE, step: "broadcast" });
    return refused(failureMessage("ask the team", "network"));
  }
  if (answer === "signedOut") return refused(failureMessage("ask the team", 401));
  const body = answer.body && typeof answer.body === "object" ? (answer.body as { sent?: unknown; queued?: unknown; unsent?: unknown; unconfirmed?: unknown }) : {};
  const sent = body.sent;
  const queued = typeof body.queued === "number" ? body.queued : 0;
  const unsent = typeof body.unsent === "number" ? body.unsent : 0;
  if (answer.status === 200 && typeof sent === "number") return done(emailSentCopy(sent, queued, unsent, body.unconfirmed === true));
  if (answer.status === 200) {
    logError("Ask the team answered with another page", { status: 200 }, { route: TEAM_ROUTE, step: "broadcast" });
    return refused(failureMessage("ask the team"));
  }
  return refused(failureMessage("ask the team", answer.status));
}

function teamPayload(form: TeamFormInput) {
  return {
    name: form.name.trim(),
    description: form.description.trim() || null,
    color: form.color || null,
    icon: form.icon || null,
    is_serving_role: form.is_serving_role,
  };
}

export async function saveTeam(
  client: SupabaseClient,
  groupId: string,
  teamId: string | null,
  form: TeamFormInput,
  nextOrder: number,
): Promise<ServingWriteResult> {
  if (!form.name.trim()) return refused("Team name is required.");
  if (teamId) {
    const { data, error } = await client
      .from("teams")
      .update(teamPayload(form))
      .eq("id", teamId)
      .eq("group_id", groupId)
      .select("id");
    if (error || !data?.length) return refused(failureMessage("save the team"));
    return done("Team updated.");
  }
  const { data, error } = await client
    .from("teams")
    .insert({ ...teamPayload(form), group_id: groupId, display_order: nextOrder })
    .select("id");
  if (error || !data?.length) {
    if (error) logError("Add team failed", error, { route: TEAMS_ROUTE, step: "insert" });
    return refused(failureMessage("add the team"));
  }
  return done("Team added.");
}

/** Deletes the team; its roster, settings and sign-ups go with it, as on the web. */
export async function deleteTeam(client: SupabaseClient, groupId: string, teamId: string): Promise<ServingWriteResult> {
  const { data, error } = await client.from("teams").delete().eq("id", teamId).eq("group_id", groupId).select("id");
  if (error || !data?.length) return refused(failureMessage("delete the team"));
  return done("Team deleted.");
}

export async function moveTeam(
  client: SupabaseClient,
  groupId: string,
  team: ServingTeamRow,
  other: ServingTeamRow,
): Promise<ServingWriteResult> {
  // Each row is written only while it holds the place this move read. The two writes share no transaction, as on the web, so one can land alone.
  const [first, second] = await Promise.all([
    client
      .from("teams")
      .update({ display_order: other.display_order })
      .eq("id", team.id)
      .eq("group_id", groupId)
      .eq("display_order", team.display_order)
      .select("id"),
    client
      .from("teams")
      .update({ display_order: team.display_order })
      .eq("id", other.id)
      .eq("group_id", groupId)
      .eq("display_order", other.display_order)
      .select("id"),
  ]);
  if (first.error || second.error || !first.data?.length || !second.data?.length) {
    return refused(failureMessage("reorder teams"));
  }
  return done("");
}

export async function saveLinkMode(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  mode: ServingLinkMode,
): Promise<ServingWriteResult> {
  const { data, error } = await client
    .from("group_settings")
    .upsert({ group_id: groupId, serving_link_mode: mode, updated_by: viewer.userId, updated_at: new Date().toISOString() })
    .select("group_id");
  if (error || !data?.length) return refused(failureMessage("save the email setting"));
  return done("Email setting saved.");
}
