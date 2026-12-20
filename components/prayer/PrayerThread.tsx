"use client";

import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { CommentThread } from "@/components/comments/CommentThread";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PrayerCommentForm } from "@/components/prayer/PrayerCommentForm";
import { ContentMenu } from "@/components/moderation/ContentMenu";
import { ReportDialog, type ReportTarget } from "@/components/moderation/ReportDialog";
import { reportTitle, wherePosted } from "@/lib/reports/copy";
import { prayerAuthorLabel, timeAgo } from "@/lib/prayer/wallRow";
import type { NewPrayerComment, PrayerCommentView } from "@/lib/prayer/comments";
import type { PrayerWallRow } from "@/lib/types";

/** A hidden-name comment shows Anonymous to everyone, its writer included; they also see the You badge. */
export function commentWriterLabel(comment: PrayerCommentView): string {
  return prayerAuthorLabel({ ...comment, is_anonymous: comment.hide_name });
}

/** Who a private comment reaches, named only when the request is by name. */
export function askerLabel(row: PrayerWallRow): string {
  const label = prayerAuthorLabel(row);
  return row.is_anonymous || label === "A member" ? "the person who asked" : label;
}

export function PrayerThread({
  row,
  comments,
  onComment,
  onDeleteComment,
  timeZone,
  groupName,
}: {
  row: PrayerWallRow;
  /** Null when the comments couldn't be read: none are shown and none can be added. */
  comments: PrayerCommentView[] | null;
  onComment: (draft: NewPrayerComment) => Promise<boolean>;
  onDeleteComment: (comment: PrayerCommentView) => void;
  timeZone: string;
  groupName: string;
}) {
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const menuButton = useRef<HTMLElement | null>(null);
  return (
    <>
    <CommentThread
      comments={
        comments &&
        comments.map((c) => ({
          id: c.id,
          writer: commentWriterLabel(c),
          mine: c.mine,
          time: timeAgo(c.created_at, timeZone),
          body: c.body,
          badges: c.only_asker && <Badge variant="outline">Private</Badge>,
          actions: (c.can_delete || !c.mine) && (
            <>
              {c.can_delete && (
                <Button variant="outline" size="sm" onClick={() => onDeleteComment(c)}>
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
                              kind: "prayer_comment",
                              id: c.id,
                              title: reportTitle("prayer_comment"),
                              where: wherePosted("prayer_comment", { groupName }),
                              writer: commentWriterLabel(c),
                              text: c.body,
                            }),
                        },
                      ]
                }
              />
            </>
          ),
        }))
      }
      form={(close) => (
        <PrayerCommentForm
          askerLabel={askerLabel(row)}
          ownRequest={row.mine}
          ownAnonymousRequest={row.mine && row.is_anonymous}
          onPost={async (draft) => {
            const ok = await onComment(draft);
            if (ok) close();
            return ok;
          }}
          onCancel={close}
        />
      )}
    />
    <ReportDialog target={reporting} onClose={() => setReporting(null)} finalFocus={menuButton} />
    </>
  );
}
