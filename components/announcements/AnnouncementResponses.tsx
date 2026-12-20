"use client";

import { useMemo, useRef, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { CommentForm } from "@/components/comments/CommentForm";
import { CommentThread } from "@/components/comments/CommentThread";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ContentMenu } from "@/components/moderation/ContentMenu";
import { ReportDialog, type ReportTarget } from "@/components/moderation/ReportDialog";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { Button } from "@/components/ui/button";
import {
  ANNOUNCEMENT_COMMENT_MAX,
  singleEmoji,
  toggleReaction,
  type AnnouncementCommentView,
  type AnnouncementResponsesView,
} from "@/lib/announcementResponses";
import { failureMessage } from "@/lib/errorCopy";
import { timeAgo } from "@/lib/prayer/wallRow";
import { reportTitle, wherePosted } from "@/lib/reports/copy";
import { createClient } from "@/lib/supabase/client";

type SavedComment = { id: string; body: string; created_at: string; edited_at: string | null };
const COMMENT_COLUMNS = "id, body, created_at, edited_at";
/** Postgres unique_violation: the viewer's reaction is already there. */
const ALREADY_THERE = "23505";

export function AnnouncementResponses({
  announcementId,
  announcementTitle,
  groupName,
  viewerId,
  viewerName,
  canDeleteAny,
  timeZone,
  initial,
}: {
  announcementId: string;
  announcementTitle: string;
  /** For a report's "where it was posted" line. */
  groupName: string;
  viewerId: string;
  /** How the viewer's own new comment is signed until the page is read again. */
  viewerName: string;
  /** The viewer manages this group's announcements, so may delete anyone's comment. */
  canDeleteAny: boolean;
  timeZone: string;
  initial: AnnouncementResponsesView;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [reactions, setReactions] = useState(initial.reactions);
  const [comments, setComments] = useState(initial.comments);
  const [reacting, setReacting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // Counts editor openings, so a save that finishes late can tell its editor from a later one.
  const editSession = useRef(0);
  const [deleting, setDeleting] = useState<AnnouncementCommentView | null>(null);
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const menuButton = useRef<HTMLElement | null>(null);

  /** True once this call added or removed the reaction; false when it was already there. */
  async function toggle(raw: string): Promise<boolean> {
    const emoji = singleEmoji(raw);
    if (!emoji) {
      toast.error("That emoji can't be used as a reaction. Choose another.");
      return false;
    }
    if (reacting) return false;
    const mine = reactions.some((t) => t.emoji === emoji && t.mine);
    setReacting(true);
    try {
      // A write row security filters out reports no error, so each asks for its row back.
      const { data, error } = mine
        ? await supabase
            .from("announcement_reactions")
            .delete()
            .eq("announcement_id", announcementId)
            .eq("profile_id", viewerId)
            .eq("emoji", emoji)
            .select("id")
        : await supabase
            .from("announcement_reactions")
            .insert({ announcement_id: announcementId, emoji })
            .select("id");
      if ((error && !(error.code === ALREADY_THERE && !mine)) || (!error && !data?.length)) {
        toast.error(failureMessage(mine ? "remove your reaction" : "add your reaction"));
        return false;
      }
      setReactions((current) => {
        const stillMine = current.some((t) => t.emoji === emoji && t.mine);
        return stillMine === mine ? toggleReaction(current, emoji) : current;
      });
      // Another tab already added it and counted it toward most used.
      return !error;
    } catch {
      toast.error(failureMessage(mine ? "remove your reaction" : "add your reaction", "network"));
      return false;
    } finally {
      setReacting(false);
    }
  }

  async function addComment(body: string): Promise<boolean> {
    try {
      const { data, error } = await supabase
        .from("announcement_comments")
        .insert({ announcement_id: announcementId, body })
        .select(COMMENT_COLUMNS)
        .returns<SavedComment[]>();
      const saved = data?.[0];
      if (error || !saved) {
        toast.error(failureMessage("post your comment"));
        return false;
      }
      setComments((current) => [
        ...current,
        { id: saved.id, writer: viewerName, body: saved.body, created_at: saved.created_at, edited: false, mine: true },
      ]);
      return true;
    } catch {
      toast.error(failureMessage("post your comment", "network"));
      return false;
    }
  }

  async function saveComment(comment: AnnouncementCommentView, body: string): Promise<boolean> {
    if (body === comment.body) return true;
    try {
      const { data, error } = await supabase
        .from("announcement_comments")
        .update({ body })
        .eq("id", comment.id)
        .select(COMMENT_COLUMNS)
        .returns<SavedComment[]>();
      const saved = data?.[0];
      if (error || !saved) {
        toast.error(failureMessage("save your comment"));
        return false;
      }
      setComments((current) =>
        current.map((c) => (c.id === saved.id ? { ...c, body: saved.body, edited: saved.edited_at !== null } : c)),
      );
      return true;
    } catch {
      toast.error(failureMessage("save your comment", "network"));
      return false;
    }
  }

  function startEditing(id: string) {
    editSession.current += 1;
    setEditing(id);
  }

  async function deleteComment(comment: AnnouncementCommentView) {
    try {
      const { data, error } = await supabase
        .from("announcement_comments")
        .delete()
        .eq("id", comment.id)
        .select("id");
      if (error || !data?.length) {
        toast.error(failureMessage("delete the comment"));
        return;
      }
      setComments((current) => current.filter((c) => c.id !== comment.id));
      setDeleting(null);
    } catch {
      toast.error(failureMessage("delete the comment", "network"));
    }
  }

  return (
    <section aria-label={`Reactions and comments on ${announcementTitle}`} className="mt-6 border-t border-border pt-4">
      <ReactionRow tallies={reactions} personId={viewerId} busy={reacting} onToggle={toggle} />
      <CommentThread
        className="mt-4"
        comments={comments.map((c) => ({
          id: c.id,
          writer: c.writer,
          mine: c.mine,
          time: `${timeAgo(c.created_at, timeZone)}${c.edited ? " · Edited" : ""}`,
          body: c.body,
          editor: editing === c.id && (
            <CommentForm
              max={ANNOUNCEMENT_COMMENT_MAX}
              initialBody={c.body}
              label="Edit your comment"
              submitLabel="Save comment"
              submittingLabel="Saving…"
              onPost={async (body) => {
                const session = editSession.current;
                const ok = await saveComment(c, body);
                if (ok && editSession.current === session) setEditing(null);
                return ok;
              }}
              onCancel={() => setEditing(null)}
            />
          ),
          actions: (
            <>
              {c.mine && (
                <Button variant="outline" size="sm" onClick={() => startEditing(c.id)}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
              )}
              {(c.mine || canDeleteAny) && (
                <Button variant="outline" size="sm" onClick={() => setDeleting(c)}>
                  <Trash2 aria-hidden="true" />
                  Delete
                </Button>
              )}
              <ContentMenu returnFocus={menuButton}
                items={
                  c.mine
                    ? []
                    : [
                        {
                          label: "Report comment",
                          onSelect: () =>
                            setReporting({
                              kind: "announcement_comment",
                              id: c.id,
                              title: reportTitle("announcement_comment"),
                              where: wherePosted("announcement_comment", { groupName, parentTitle: announcementTitle }),
                              writer: c.writer,
                              text: c.body,
                            }),
                        },
                      ]
                }
              />
            </>
          ),
        }))}
        form={(close) => (
          <CommentForm
            max={ANNOUNCEMENT_COMMENT_MAX}
            onPost={async (body) => {
              const ok = await addComment(body);
              if (ok) close();
              return ok;
            }}
            onCancel={close}
          />
        )}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this comment?"
        description="It's gone for good, for you and for everyone in the group."
        confirmLabel="Delete comment"
        pendingLabel="Deleting…"
        onConfirm={async () => {
          if (deleting) await deleteComment(deleting);
        }}
      />
      <ReportDialog target={reporting} onClose={() => setReporting(null)} finalFocus={menuButton} />
    </section>
  );
}
