import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { logError, logWarn } from "@/lib/log";
import { unreadConversations, type ConversationCounts } from "@/lib/messages/links";

// Everything the web knows about Messages. Messages are end-to-end encrypted
// and read only in the phone app, so the web reads three things and nothing
// else: the church's switch, whether a group's, team's or event's chat is
// there, and each conversation's sequence numbers. It never reads a message, a device or a key.

/**
 * Whether Messages is on for the caller's church, read through the
 * cookie-bound request client, which returns only the caller's own
 * organizations row. A failed read or no row is off, the fail-closed value:
 * every Messages surface on the web then stays hidden.
 */
export const getMessagesOn = cache(async (): Promise<boolean> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("organizations").select("messages_enabled").maybeSingle();
  if (error) {
    logError("Failed to load the Messages setting", error);
    return false;
  }
  if (!data) {
    logWarn("No organization row visible for this request; Messages unknown");
    return false;
  }
  return data.messages_enabled === true;
});

/**
 * The caller's count of conversations with something new, or null when it
 * could not be read. conversation_list() runs as the caller, so row security
 * decides which conversations it counts.
 */
export const getUnreadConversations = cache(async (): Promise<number | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("conversation_list").select("last_seq, last_read_seq, muted");
  if (error) {
    logError("Failed to load the unread conversation count", error);
    return null;
  }
  return unreadConversations((data ?? []) as ConversationCounts[]);
});

/**
 * Whether a group's chat is on. A group with no settings row has its chat on;
 * a failed read is off, so no entry is offered for a chat that may be off.
 * The client is a parameter and so untyped as to privilege; `orgId` must be
 * the caller's already-validated org and both predicates are mandatory.
 */
export async function getGroupChatOn(supabase: SupabaseClient, orgId: string, groupId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("group_settings")
    .select("chat_enabled")
    .eq("org_id", orgId)
    .eq("group_id", groupId)
    .maybeSingle();
  if (error) {
    logError("Failed to load the group chat setting", error, { ids: { group: groupId } });
    return false;
  }
  return data?.chat_enabled ?? true;
}

/**
 * Whether the reader is in an event's chat, open or closed. Row security
 * returns the event's conversation only to the people in it, so this is their
 * answer only on the caller's own request client. A failed read is no, so no
 * card shows for a chat that may not be theirs. `orgId` must be the caller's
 * already-validated org and both predicates are mandatory.
 */
export async function getEventChatOpen(supabase: SupabaseClient, orgId: string, eventId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("conversations")
    .select("id")
    .eq("org_id", orgId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) {
    logError("Failed to load whether the event has a chat", error, { ids: { event: eventId } });
    return false;
  }
  return !!data;
}

export type TeamChat = { id: string; name: string };

/**
 * The person's own team chats in a group whose team page they can't open: a
 * team with signups off is a roster only, open to its lead and to people who
 * manage teams. Group Home links these instead, and shows no roster. A failed
 * read offers none. `orgId` must be the caller's already-validated org.
 */
export async function getTeamChatsWithoutPage(
  supabase: SupabaseClient,
  orgId: string,
  groupId: string,
  userId: string,
): Promise<TeamChat[]> {
  const { data: rows, error } = await supabase
    .from("team_members")
    .select("teams!inner(id, name, group_id, chat_enabled)")
    .eq("org_id", orgId)
    .eq("profile_id", userId)
    .eq("is_leader", false)
    .eq("teams.group_id", groupId)
    .eq("teams.chat_enabled", true);
  if (error) {
    logError("Failed to load the person's team chats", error, { ids: { group: groupId } });
    return [];
  }
  const teams = (rows ?? []).flatMap((row) => (row.teams ? [row.teams as unknown as TeamChat] : []));
  if (teams.length === 0) return [];

  const { data: open, error: openError } = await supabase
    .from("serving_team_settings")
    .select("team_id")
    .eq("org_id", orgId)
    .eq("enabled", true)
    .in(
      "team_id",
      teams.map((team) => team.id),
    );
  if (openError) {
    logError("Failed to load which teams have signups on", openError, { ids: { group: groupId } });
    return [];
  }
  const withPage = new Set((open ?? []).map((row) => row.team_id as string));
  return teams
    .filter((team) => !withPage.has(team.id))
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
