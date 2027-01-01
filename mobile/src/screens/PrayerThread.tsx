import { useState } from "react";
import { StyleSheet } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { NewPrayerComment, PrayerComment, PrayerWallRow } from "@/data/types";
import { timeAgo } from "@/shared/prayer";
import { COMMENT_TEXT_MAX } from "@/shared/prayerComments";
import { askerLabel, commentWriterLabel } from "@/shared/prayerThread";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { CommentForm, CommentThread } from "./CommentThread";

export function PrayerThread({
  request,
  comments,
  zone,
  onComment,
  onDeleteComment,
  onReportComment,
}: {
  request: PrayerWallRow;
  /** Null when the comments couldn't be read: none are shown and none can be added. */
  comments: PrayerComment[] | null;
  zone: string;
  onComment: (comment: NewPrayerComment) => Promise<WriteResult>;
  /** Offered only on a comment the route says the viewer may delete. */
  onDeleteComment: (comment: PrayerComment) => void;
  /** Offered on every comment that isn't the viewer's own. */
  onReportComment?: (comment: PrayerComment) => void;
}) {
  const colors = useColors();
  if (comments === null) {
    return (
      <Text variant="callout" color={colors.muted}>
        Comments couldn’t load.
      </Text>
    );
  }
  return (
    <CommentThread
      testID="prayer-comment"
      comments={comments.map((comment) => ({
        id: comment.id,
        writer: commentWriterLabel(comment),
        mine: comment.mine,
        time: timeAgo(comment.created_at, zone),
        body: comment.body,
        badges: comment.only_asker ? ["Private"] : undefined,
        menu: !comment.mine && onReportComment ? [{ label: "Report comment", run: () => onReportComment(comment) }] : undefined,
        actions: comment.can_delete ? (
          <Button
            kind="plain"
            label="Delete"
            accessibilityLabel="Delete comment"
            onPress={() => onDeleteComment(comment)}
            style={styles.delete}
            testID="prayer-comment-delete"
          />
        ) : null,
      }))}
    >
      {/* Keyed to the request, so a draft never carries over to another one. */}
      <PrayerCommentForm key={request.id} request={request} onComment={onComment} />
    </CommentThread>
  );
}

function PrayerCommentForm({
  request,
  onComment,
}: {
  request: PrayerWallRow;
  onComment: (comment: NewPrayerComment) => Promise<WriteResult>;
}) {
  // A private comment on the viewer's own request would reach no one else, so the choice is not offered.
  const ownRequest = request.mine;
  // The viewer asked anonymously: a named reply would reveal who asked, so the name starts hidden.
  const ownAnonymous = request.mine && request.is_anonymous;
  const [onlyAsker, setOnlyAsker] = useState(false);
  const [hideName, setHideName] = useState(ownAnonymous);

  return (
    <CommentForm
      max={COMMENT_TEXT_MAX}
      inputTestID="prayer-comment-input"
      postTestID="prayer-comment-post"
      onPost={async (body) => {
        const result = await onComment({ body, only_asker: !ownRequest && onlyAsker, hide_name: hideName });
        if (result.ok) {
          setOnlyAsker(false);
          setHideName(ownAnonymous);
        }
        return result;
      }}
      extras={(busy) => (
        <>
          {ownRequest ? null : (
            <SwitchRow
              label={`Only ${askerLabel(request)} can see this`}
              detail="Others in the group won’t see your comment."
              value={onlyAsker}
              onChange={setOnlyAsker}
              disabled={busy}
            />
          )}
          <SwitchRow
            label="Hide my name"
            detail={
              ownAnonymous
                ? "Your request is anonymous. Turn this off and your name shows on this comment."
                : "Your comment shows as Anonymous to everyone."
            }
            value={hideName}
            onChange={setHideName}
            disabled={busy}
          />
        </>
      )}
    />
  );
}

const styles = StyleSheet.create({
  delete: { alignSelf: "flex-end" },
});
