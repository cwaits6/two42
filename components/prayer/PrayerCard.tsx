"use client";

import { useRef, useState } from "react";
import { Check, HandHeart, Trash2, UserRound } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PrayerThread } from "@/components/prayer/PrayerThread";
import { ContentMenu } from "@/components/moderation/ContentMenu";
import { ReportDialog, type ReportTarget } from "@/components/moderation/ReportDialog";
import { reportTitle, wherePosted } from "@/lib/reports/copy";
import { initials } from "@/lib/names";
import { prayerAuthorLabel, timeAgo } from "@/lib/prayer/wallRow";
import { cn } from "@/lib/utils";
import type { NewPrayerComment, PrayerCommentView } from "@/lib/prayer/comments";
import type { PrayerWallRow } from "@/lib/types";

export function PrayerCard({
  row,
  prayPending,
  onPray,
  onToggleAnswered,
  onDelete,
  comments,
  onComment,
  onDeleteComment,
  timeZone,
  groupName,
}: {
  row: PrayerWallRow;
  prayPending: boolean;
  onPray: () => void;
  onToggleAnswered: () => void;
  onDelete: () => void;
  /** Null when the comments couldn't be read. */
  comments: PrayerCommentView[] | null;
  onComment: (draft: NewPrayerComment) => Promise<boolean>;
  onDeleteComment: (comment: PrayerCommentView) => void;
  /** The church's zone; older requests show the date there. */
  timeZone: string;
  /** The group the board is in, for a report's "where it was posted" line. */
  groupName: string;
}) {
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const menuButton = useRef<HTMLElement | null>(null);
  const hasName = row.first_name || row.last_name || row.preferred_name;
  const showAvatar = !row.is_anonymous && hasName;
  // A prayer-team request's lead moderates it through its comments only.
  const canDelete = row.mine || (row.can_moderate && row.audience === "group");

  return (
    <article
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-card p-5",
        row.is_answered ? "border-brand-success/40" : "border-border",
      )}
    >
      {row.is_answered && (
        <div aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-brand-success" />
      )}

      <div className="flex items-center gap-3">
        {showAvatar ? (
          <Avatar size="lg" className="shrink-0">
            {row.avatar_url && <AvatarImage src={row.avatar_url} alt="" />}
            <AvatarFallback className="bg-brand-warm font-semibold text-brand-primary-text">
              {initials(row)}
            </AvatarFallback>
          </Avatar>
        ) : (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/40 bg-background text-muted-foreground">
            <UserRound className="h-5 w-5" aria-hidden="true" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold text-foreground">{prayerAuthorLabel(row)}</span>
            {row.mine && <Badge variant="secondary">You</Badge>}
            {row.audience === "prayer_team" && <Badge variant="outline">Prayer team</Badge>}
            {row.is_answered && (
              <Badge variant="outline">
                <Check className="text-brand-success" aria-hidden="true" />
                Answered
              </Badge>
            )}
          </div>
          <div className="text-sm text-muted-foreground">{timeAgo(row.created_at, timeZone)}</div>
        </div>
      </div>

      <p className="mt-3 whitespace-pre-wrap text-base leading-relaxed text-foreground">{row.body}</p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={row.i_am_praying ? "default" : "secondary"}
            onClick={onPray}
            disabled={prayPending}
            aria-pressed={row.i_am_praying}
          >
            <HandHeart aria-hidden="true" />
            {row.i_am_praying ? "You're praying" : "I'm praying"}
          </Button>

          {row.mine && (
            <Button variant="outline" onClick={onToggleAnswered} aria-pressed={row.is_answered}>
              <Check aria-hidden="true" />
              {row.is_answered ? "Answered" : "Mark answered"}
            </Button>
          )}

          {canDelete && (
            <Button variant="outline" onClick={onDelete}>
              <Trash2 aria-hidden="true" />
              Delete
            </Button>
          )}

          <ContentMenu returnFocus={menuButton}
            items={
              row.mine
                ? []
                : [
                    {
                      label: "Report request",
                      onSelect: () =>
                        setReporting({
                          kind: "prayer_request",
                          id: row.id,
                          title: reportTitle("prayer_request"),
                          where: wherePosted("prayer_request", { groupName }),
                          writer: prayerAuthorLabel(row),
                          text: row.body,
                        }),
                    },
                  ]
            }
          />
        </div>
        <span className="text-base text-muted-foreground">
          <strong className="font-semibold text-foreground">{row.praying_count}</strong> praying
        </span>
      </div>

      <PrayerThread
        row={row}
        comments={comments}
        onComment={onComment}
        onDeleteComment={onDeleteComment}
        timeZone={timeZone}
        groupName={groupName}
      />
      <ReportDialog target={reporting} onClose={() => setReporting(null)} finalFocus={menuButton} />
    </article>
  );
}
