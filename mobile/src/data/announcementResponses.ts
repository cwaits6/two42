import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import {
  ANNOUNCEMENT_COMMENT_MAX,
  singleEmoji,
  tallyReactions,
  UNNAMED_MEMBER,
  type AnnouncementCommentView,
  type AnnouncementResponsesView,
  type ReactionRow,
} from "@/shared/announcementResponses";
import { failureMessage } from "@/shared/errorCopy";
import { fetchAll } from "@/shared/fetchAll";
import { displayName, hasName, type NameParts } from "@/shared/names";

import { ReadError, type WriteResult } from "./backend";
import { fetchHiddenPeople, fillPeople, hiddenById } from "./hiddenPeople";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/announcements/[id]";
const COMMENT_COLUMNS = "id, announcement_id, author_id, body, created_at, edited_at";
const IN_CHUNK = 100;
/** Postgres unique_violation: the member's reaction is already there. */
const ALREADY_THERE = "23505";

type CommentRow = {
  id: string;
  announcement_id: string;
  author_id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
};

/** A saved comment as the thread shows it, for the screen to place without reading again. */
export type AnnouncementCommentSaved = { ok: true; comment: AnnouncementCommentView } | { ok: false; message: string };

export type AnnouncementResponsesBackend = {
  /** One announcement's reactions and comments; row-level security returns them only to whoever can read it. */
  announcementResponses(viewer: Viewer, announcementId: string): Promise<AnnouncementResponsesView>;
  /** Adds the member's reaction, or removes it when `on` is false. */
  setAnnouncementReaction(viewer: Viewer, announcementId: string, emoji: string, on: boolean): Promise<WriteResult>;
  addAnnouncementComment(viewer: Viewer, announcementId: string, body: string): Promise<AnnouncementCommentSaved>;
  /** The comment's writer only. */
  saveAnnouncementComment(viewer: Viewer, commentId: string, body: string): Promise<AnnouncementCommentSaved>;
  /** The comment's writer, or whoever manages the group's announcements. */
  deleteAnnouncementComment(viewer: Viewer, commentId: string): Promise<WriteResult>;
};

/** The trimmed text if the database will hold it, counted in code points as it counts. */
export function commentText(body: string): string | null {
  const text = body.trim();
  return text && [...text].length <= ANNOUNCEMENT_COMMENT_MAX ? text : null;
}

function view(row: CommentRow, viewer: Viewer, writer: string): AnnouncementCommentView {
  return {
    id: row.id,
    writer,
    body: row.body,
    created_at: row.created_at,
    edited: row.edited_at !== null,
    mine: row.author_id === viewer.userId,
  };
}

const ownName = (viewer: Viewer): string => {
  const name = {
    first_name: viewer.firstName,
    last_name: viewer.lastName,
    preferred_name: viewer.preferredName,
    suffix: viewer.suffix,
  };
  return hasName(name) ? displayName(name) : UNNAMED_MEMBER;
};

export async function readAnnouncementResponses(
  client: SupabaseClient,
  viewer: Viewer,
  announcementId: string,
): Promise<AnnouncementResponsesView> {
  const [reactions, comments, hiddenPeople] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("announcement_reactions")
        .select("announcement_id, profile_id, emoji")
        .eq("org_id", viewer.orgId)
        .eq("announcement_id", announcementId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client
        .from("announcement_comments")
        .select(COMMENT_COLUMNS)
        .eq("org_id", viewer.orgId)
        .eq("announcement_id", announcementId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    fetchHiddenPeople(client),
  ]);
  const failure = reactions.error ?? comments.error ?? hiddenPeople.error;
  if (failure) {
    throw new ReadError(logError("Announcement responses read failed", failure, { route: ROUTE, step: "announcement_responses" }), failure);
  }
  const reactionRows = (reactions.data ?? []) as ReactionRow[];
  const commentRows = (comments.data ?? []) as CommentRow[];

  const people = [...new Set([...reactionRows.map((r) => r.profile_id), ...commentRows.map((c) => c.author_id)])];
  const hidden = hiddenById(hiddenPeople.data);
  const names = new Map<string, string>();
  for (let at = 0; at < people.length; at += IN_CHUNK) {
    const ids = people.slice(at, at + IN_CHUNK);
    const { data, error } = await client
      .from("profiles")
      .select("id, first_name, last_name, preferred_name, suffix")
      .eq("org_id", viewer.orgId)
      .in("id", ids);
    if (error) {
      throw new ReadError(logError("Announcement responses read failed", error, { route: ROUTE, step: "profiles" }), error);
    }
    for (const person of fillPeople((data ?? []) as (NameParts & { id: string })[], ids, hidden)) {
      if (hasName(person)) names.set(person.id, displayName(person));
    }
  }
  const nameOf = (id: string) => names.get(id) ?? UNNAMED_MEMBER;

  return {
    reactions: tallyReactions(reactionRows, viewer.userId, nameOf)[announcementId] ?? [],
    comments: commentRows.map((row) => view(row, viewer, nameOf(row.author_id))),
  };
}

function failed(what: string, action: string, step: string, error: unknown): { ok: false; message: string } {
  logError(what, error, { route: ROUTE, step });
  return { ok: false, message: failureMessage(action) };
}

/** The org and the person come from the columns' defaults: the signed-in member's own. */
export async function setAnnouncementReaction(
  client: SupabaseClient,
  viewer: Viewer,
  announcementId: string,
  emoji: string,
  on: boolean,
): Promise<WriteResult> {
  const action = on ? "add your reaction" : "remove your reaction";
  const step = on ? "announcement_reactions_insert" : "announcement_reactions_delete";
  const one = singleEmoji(emoji);
  if (!one) return { ok: false, message: "Choose one emoji." };
  try {
    // A write the row-level security policy filters out matches no rows and reports no error.
    const { data, error } = on
      ? await client.from("announcement_reactions").insert({ announcement_id: announcementId, emoji: one }).select("id")
      : await client
          .from("announcement_reactions")
          .delete()
          .eq("org_id", viewer.orgId)
          .eq("announcement_id", announcementId)
          .eq("profile_id", viewer.userId)
          .eq("emoji", one)
          .select("id");
    if (on && error?.code === ALREADY_THERE) return { ok: true };
    if (error || !data?.length) return failed("Announcement reaction failed", action, step, error ?? { code: "no_rows" });
    return { ok: true };
  } catch (error) {
    return failed("Announcement reaction failed", action, step, error);
  }
}

export async function addAnnouncementComment(
  client: SupabaseClient,
  viewer: Viewer,
  announcementId: string,
  body: string,
): Promise<AnnouncementCommentSaved> {
  const text = commentText(body);
  if (!text) return { ok: false, message: failureMessage("post your comment") };
  try {
    const { data, error } = await client
      .from("announcement_comments")
      .insert({ announcement_id: announcementId, body: text })
      .select(COMMENT_COLUMNS);
    const row = (data as CommentRow[] | null)?.[0];
    if (error || !row) {
      return failed("Announcement comment add failed", "post your comment", "announcement_comments_insert", error ?? { code: "no_rows" });
    }
    return { ok: true, comment: view(row, viewer, ownName(viewer)) };
  } catch (error) {
    return failed("Announcement comment add failed", "post your comment", "announcement_comments_insert", error);
  }
}

export async function saveAnnouncementComment(
  client: SupabaseClient,
  viewer: Viewer,
  commentId: string,
  body: string,
): Promise<AnnouncementCommentSaved> {
  const text = commentText(body);
  if (!text) return { ok: false, message: failureMessage("save your comment") };
  try {
    const { data, error } = await client
      .from("announcement_comments")
      .update({ body: text })
      .eq("org_id", viewer.orgId)
      .eq("id", commentId)
      .select(COMMENT_COLUMNS);
    const row = (data as CommentRow[] | null)?.[0];
    if (error || !row) {
      return failed("Announcement comment save failed", "save your comment", "announcement_comments_update", error ?? { code: "no_rows" });
    }
    return { ok: true, comment: view(row, viewer, ownName(viewer)) };
  } catch (error) {
    return failed("Announcement comment save failed", "save your comment", "announcement_comments_update", error);
  }
}

export async function deleteAnnouncementComment(
  client: SupabaseClient,
  viewer: Viewer,
  commentId: string,
): Promise<WriteResult> {
  try {
    const { data, error } = await client
      .from("announcement_comments")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("id", commentId)
      .select("id");
    if (error || !data?.length) {
      return failed("Announcement comment delete failed", "delete the comment", "announcement_comments_delete", error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Announcement comment delete failed", "delete the comment", "announcement_comments_delete", error);
  }
}
