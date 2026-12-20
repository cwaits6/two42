import type { AnnouncementCommentSaved, AnnouncementResponsesBackend } from "@/data/announcementResponses";
import { commentText } from "@/data/announcementResponses";
import {
  singleEmoji,
  tallyReactions,
  UNNAMED_MEMBER,
  type AnnouncementCommentView,
} from "@/shared/announcementResponses";
import { failureMessage } from "@/shared/errorCopy";
import { displayName, hasName, type NameParts } from "@/shared/names";

const POTLUCK = "a1000000-0000-0000-0000-000000000001";
const PARKING = "a1000000-0000-0000-0000-000000000002";
const AVA = "a0000000-0000-0000-0000-000000000101";
const NOAH = "a0000000-0000-0000-0000-000000000102";
const MIA = "a0000000-0000-0000-0000-000000000105";
const CALEB = "a0000000-0000-0000-0000-000000000117";

type Reaction = { announcement_id: string; profile_id: string; emoji: string };
type Comment = { id: string; announcement_id: string; author_id: string; body: string; created_at: string; edited: boolean };

export type DemoAnnouncementWorld = {
  me(): string;
  /** The group of an announcement the signed-in member can read, or null. */
  readableGroup(announcementId: string): string | null;
  /** Whether the signed-in member manages the group's announcements. */
  manages(groupId: string): boolean;
  name(profileId: string): NameParts;
  /** Whether the person's account was deleted, which takes their reactions and comments. */
  gone(profileId: string): boolean;
  /** Whether the signed-in member blocked the writer and doesn't look after the group's announcements. */
  hidden?(profileId: string, groupId: string): boolean;
};

/** Reactions and comments on the demo announcements, under the rules the database keeps. */
export function createDemoAnnouncementResponses(
  world: DemoAnnouncementWorld,
): AnnouncementResponsesBackend & { announcementCommentAuthor(commentId: string): string | null } {
  const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const reactions: Reaction[] = [
    { announcement_id: POTLUCK, profile_id: AVA, emoji: "👍" },
    { announcement_id: POTLUCK, profile_id: NOAH, emoji: "👍" },
    { announcement_id: POTLUCK, profile_id: MIA, emoji: "❤️" },
    { announcement_id: PARKING, profile_id: CALEB, emoji: "👍" },
  ];
  const comments: Comment[] = [
    { id: "ac000000-0000-0000-0000-000000000001", announcement_id: POTLUCK, author_id: AVA, body: "We’ll bring a salad.", created_at: ago(20), edited: false },
    { id: "ac000000-0000-0000-0000-000000000002", announcement_id: PARKING, author_id: CALEB, body: "Thanks for the heads up.", created_at: ago(30), edited: false },
  ];
  // Deleting must never hand a later comment an id that is still in use.
  let serial = comments.length;

  const nameOf = (id: string) => {
    const name = world.name(id);
    return hasName(name) ? displayName(name) : UNNAMED_MEMBER;
  };
  const view = (c: Comment): AnnouncementCommentView => ({
    id: c.id,
    writer: nameOf(c.author_id),
    body: c.body,
    created_at: c.created_at,
    edited: c.edited,
    mine: c.author_id === world.me(),
  });
  const refused = (action: string) => ({ ok: false as const, message: failureMessage(action) });

  return {
    announcementCommentAuthor: (commentId) => comments.find((c) => c.id === commentId)?.author_id ?? null,
    async announcementResponses(_viewer, announcementId) {
      const groupId = world.readableGroup(announcementId);
      if (!groupId) return { reactions: [], comments: [] };
      const kept = <T,>(rows: T[], who: (row: T) => string) => rows.filter((row) => !world.gone(who(row)));
      return {
        reactions:
          tallyReactions(
            kept(reactions, (r) => r.profile_id).filter((r) => r.announcement_id === announcementId),
            world.me(),
            nameOf,
          )[announcementId] ?? [],
        comments: kept(comments, (c) => c.author_id)
          .filter((c) => c.announcement_id === announcementId && !world.hidden?.(c.author_id, groupId))
          .map(view),
      };
    },

    async setAnnouncementReaction(_viewer, announcementId, emoji, on) {
      const one = singleEmoji(emoji);
      if (!one) return { ok: false, message: "Choose one emoji." };
      const action = on ? "add your reaction" : "remove your reaction";
      if (!world.readableGroup(announcementId)) return refused(action);
      const at = reactions.findIndex(
        (r) => r.announcement_id === announcementId && r.profile_id === world.me() && r.emoji === one,
      );
      if (on) {
        if (at < 0) reactions.push({ announcement_id: announcementId, profile_id: world.me(), emoji: one });
        return { ok: true };
      }
      if (at < 0) return refused(action);
      reactions.splice(at, 1);
      return { ok: true };
    },

    async addAnnouncementComment(_viewer, announcementId, body): Promise<AnnouncementCommentSaved> {
      const text = commentText(body);
      if (!text || !world.readableGroup(announcementId)) return refused("post your comment");
      const comment: Comment = {
        id: `ac000000-0000-0000-0000-${String(++serial).padStart(12, "0")}`,
        announcement_id: announcementId,
        author_id: world.me(),
        body: text,
        created_at: new Date().toISOString(),
        edited: false,
      };
      comments.push(comment);
      return { ok: true, comment: view(comment) };
    },

    async saveAnnouncementComment(_viewer, commentId, body): Promise<AnnouncementCommentSaved> {
      const text = commentText(body);
      const comment = comments.find((c) => c.id === commentId);
      if (!text || !comment || comment.author_id !== world.me() || !world.readableGroup(comment.announcement_id)) {
        return refused("save your comment");
      }
      comment.edited = comment.edited || comment.body !== text;
      comment.body = text;
      return { ok: true, comment: view(comment) };
    },

    async deleteAnnouncementComment(_viewer, commentId) {
      const at = comments.findIndex((c) => c.id === commentId);
      const group = at < 0 ? null : world.readableGroup(comments[at].announcement_id);
      if (!group || (comments[at].author_id !== world.me() && !world.manages(group))) return refused("delete the comment");
      comments.splice(at, 1);
      return { ok: true };
    },
  };
}
