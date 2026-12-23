import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import {
  UNNAMED_MEMBER,
  tallyReactions,
  type AnnouncementResponsesView,
  type ReactionRow,
} from "@/lib/announcementResponses";
import { logError } from "@/lib/log";
import { fillPeople, hiddenById, type HiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { displayName, hasName, type NameParts } from "@/lib/names";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";

type CommentRow = {
  id: string;
  announcement_id: string;
  author_id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
};

const IN_CHUNK = 100;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += IN_CHUNK) out.push(items.slice(i, i + IN_CHUNK));
  return out;
}

/**
 * The reactions and comments on the given announcements, keyed by
 * announcement, as `viewerId` sees them. Pass the request client so row
 * security decides what is read; `orgId` must come from an anchor the caller
 * already validated, and `hidden` names the people it leaves out because they
 * are hidden from the directory. Null when any read fails, never a partial answer.
 */
export async function readAnnouncementResponses(
  client: SupabaseClient,
  orgId: string,
  viewerId: string,
  announcementIds: readonly string[],
  hidden: HiddenById,
): Promise<Record<string, AnnouncementResponsesView> | null> {
  const reactions: ReactionRow[] = [];
  const comments: CommentRow[] = [];
  for (const ids of chunks(announcementIds)) {
    const [reactionRead, commentRead] = await Promise.all([
      fetchAll<ReactionRow, PostgrestError>((from, to) =>
        client
          .from("announcement_reactions")
          .select("announcement_id, profile_id, emoji")
          .eq("org_id", orgId)
          .in("announcement_id", ids)
          .order("created_at")
          .order("id")
          .range(from, to)
          .returns<ReactionRow[]>(),
      ),
      fetchAll<CommentRow, PostgrestError>((from, to) =>
        client
          .from("announcement_comments")
          .select("id, announcement_id, author_id, body, created_at, edited_at")
          .eq("org_id", orgId)
          .in("announcement_id", ids)
          .order("created_at")
          .order("id")
          .range(from, to)
          .returns<CommentRow[]>(),
      ),
    ]);
    const error = reactionRead.error ?? commentRead.error;
    if (error) {
      logError("Failed to load", error, { step: "announcement_responses" });
      return null;
    }
    reactions.push(...(reactionRead.data ?? []));
    comments.push(...(commentRead.data ?? []));
  }

  const people = [...new Set([...reactions.map((r) => r.profile_id), ...comments.map((c) => c.author_id)])];
  const names = new Map<string, string>();
  for (const ids of chunks(people)) {
    const { data, error } = await client
      .from("profiles")
      .select("id, first_name, last_name, preferred_name, suffix")
      .eq("org_id", orgId)
      .in("id", ids)
      .returns<Array<NameParts & { id: string }>>();
    if (error) {
      logError("Failed to load", error, { step: "announcement_response_names" });
      return null;
    }
    for (const person of fillPeople(data ?? [], ids, hidden)) if (hasName(person)) names.set(person.id, displayName(person));
  }
  const nameOf = (id: string) => names.get(id) ?? UNNAMED_MEMBER;

  const tallies = tallyReactions(reactions, viewerId, nameOf);
  const out: Record<string, AnnouncementResponsesView> = {};
  for (const id of announcementIds) out[id] = { reactions: tallies[id] ?? [], comments: [] };
  for (const c of comments) {
    out[c.announcement_id]?.comments.push({
      id: c.id,
      writer: nameOf(c.author_id),
      body: c.body,
      created_at: c.created_at,
      edited: c.edited_at !== null,
      mine: c.author_id === viewerId,
    });
  }
  return out;
}

/**
 * The same for the signed-in person, with who they are. The org is the one
 * on their own profile, read under row security. Null when they are signed
 * out or any read fails.
 */
export async function loadAnnouncementResponses(announcementIds: readonly string[]): Promise<{
  viewerId: string;
  viewerName: string;
  byAnnouncement: Record<string, AnnouncementResponsesView>;
} | null> {
  const user = await getOptionalUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("org_id, first_name, last_name, preferred_name, suffix")
    .eq("id", user.id)
    .maybeSingle();
  if (error || !profile) {
    if (error) logError("Failed to load", error, { step: "announcement_responses_viewer" });
    return null;
  }
  const hiddenPeople = await readHiddenPeople();
  if (!hiddenPeople) return null;
  const byAnnouncement = await readAnnouncementResponses(
    supabase,
    profile.org_id,
    user.id,
    announcementIds,
    hiddenById(hiddenPeople),
  );
  if (!byAnnouncement) return null;
  return { viewerId: user.id, viewerName: hasName(profile) ? displayName(profile) : UNNAMED_MEMBER, byAnnouncement };
}
