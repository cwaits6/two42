import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { NewPrayerComment, PrayerComment, PrayerWallRow } from "@/data/types";
import { prayerAuthorLabel, timeAgo } from "@/shared/prayer";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

/** The web app's limit, counted in characters as a person sees them; a UTF-16 maxLength never passes it. */
const COMMENT_TEXT_MAX = 500;

/** A hidden-name comment shows Anonymous to everyone, its writer included; they also see "You". */
export function commentWriterLabel(comment: PrayerComment): string {
  return prayerAuthorLabel({ ...comment, is_anonymous: comment.hide_name });
}

/** Who a private comment reaches, named only when the request is by name. */
export function askerLabel(row: PrayerWallRow): string {
  const label = prayerAuthorLabel(row);
  return row.is_anonymous || label === "A member" ? "the person who asked" : label;
}

export function PrayerThread({
  request,
  comments,
  zone,
  onComment,
}: {
  request: PrayerWallRow;
  /** Null when the comments couldn't be read: none are shown and none can be added. */
  comments: PrayerComment[] | null;
  zone: string;
  onComment: (comment: NewPrayerComment) => Promise<WriteResult>;
}) {
  if (comments === null) {
    return (
      <Text variant="callout" color={colors.muted}>
        Comments couldn’t load.
      </Text>
    );
  }
  return (
    <View style={styles.thread}>
      {comments.length === 0 ? (
        <Text variant="callout" color={colors.muted}>
          No comments yet.
        </Text>
      ) : null}
      {comments.map((comment) => (
        <View key={comment.id} style={styles.comment} testID="prayer-comment">
          <View style={styles.meta}>
            <Text variant="bodyStrong">{commentWriterLabel(comment)}</Text>
            {comment.mine ? <Badge label="You" /> : null}
            {comment.only_asker ? <Badge label="Private" /> : null}
            <Text variant="caption" color={colors.muted}>
              {timeAgo(comment.created_at, zone)}
            </Text>
          </View>
          <Text variant="body" selectable>
            {comment.body}
          </Text>
        </View>
      ))}
      {/* Keyed to the request, so a draft never carries over to another one. */}
      <CommentForm key={request.id} request={request} onComment={onComment} />
    </View>
  );
}

function Badge({ label }: { label: string }) {
  return (
    <View style={styles.badge}>
      <Text variant="caption" color={colors.subtle}>
        {label}
      </Text>
    </View>
  );
}

function CommentForm({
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
  const [body, setBody] = useState("");
  const [onlyAsker, setOnlyAsker] = useState(false);
  const [hideName, setHideName] = useState(ownAnonymous);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post() {
    const text = body.trim();
    if (!text) {
      setError("Write your comment first.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await onComment({ body: text, only_asker: !ownRequest && onlyAsker, hide_name: hideName });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setBody("");
    setOnlyAsker(false);
    setHideName(ownAnonymous);
  }

  return (
    <View style={styles.form}>
      <Field
        label="Add a comment"
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={COMMENT_TEXT_MAX}
        editable={!busy}
        error={error}
      />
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
      <Button label="Post comment" busy={busy} onPress={post} testID="prayer-comment-post" />
    </View>
  );
}

const styles = StyleSheet.create({
  thread: { gap: space.md },
  comment: { gap: space.xs, padding: space.md, borderRadius: radius.md, backgroundColor: colors.paper },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  badge: {
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
  },
  form: { gap: space.sm, paddingTop: space.sm },
});
