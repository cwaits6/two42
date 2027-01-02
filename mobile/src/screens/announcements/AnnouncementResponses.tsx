import { useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { useGroup } from "@/member/GroupContext";
import { CommentForm, CommentThread } from "@/screens/CommentThread";
import { useBlockChanges } from "@/screens/messages/blocks";
import { announcementCommentWhere, useOpenReport } from "@/screens/reportTarget";
import { backend } from "@/services";
import {
  ANNOUNCEMENT_COMMENT_MAX,
  toggleReaction,
  type AnnouncementCommentView,
} from "@/shared/announcementResponses";
import { timeAgo } from "@/shared/prayer";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { ReactionRow } from "@/ui/reactions/ReactionRow";
import { Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { managesAnnouncements } from "./managesAnnouncements";

/** One announcement's reactions and comments, under its text. `title` names it on a report. */
export function AnnouncementResponses({ announcementId, title }: { announcementId: string; title?: string }) {
  const { viewer, group } = useGroup();
  const canDeleteAny = managesAnnouncements(group);
  const openReport = useOpenReport();
  const { state, reload, updateData, reread, readNow } = useKeptLoad(
    "announcementResponses",
    () => backend.announcementResponses(viewer, announcementId),
    [announcementId],
    "/g/[groupId]/announcements/[id]",
  );
  const [reacting, setReacting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // The comment whose editor waits for the latest text, and whether that read failed.
  const [opening, setOpening] = useState<{ id: string; failed: boolean } | null>(null);
  // Counts editor openings, so a save that finishes late can tell its editor from a later one.
  const editSession = useRef(0);
  useBlockChanges(reread);

  if (state.status === "loading") {
    return (
      <Text variant="callout" color={colors.muted}>
        Loading reactions and comments…
      </Text>
    );
  }
  if (state.status === "failed") {
    return (
      <View style={styles.section}>
        <Text variant="callout" color={colors.muted}>
          Reactions and comments couldn’t load.
        </Text>
        <Button kind="plain" label="Try again" onPress={reload} style={styles.start} />
      </View>
    );
  }
  const { reactions, comments } = state.data;

  async function toggle(emoji: string): Promise<WriteResult> {
    const mine = reactions.some((t) => t.emoji === emoji && t.mine);
    setReacting(true);
    const result = await backend.setAnnouncementReaction(viewer, announcementId, emoji, !mine);
    setReacting(false);
    if (!result.ok) {
      Alert.alert("Not saved", result.message);
      return result;
    }
    updateData((data) =>
      data.reactions.some((t) => t.emoji === emoji && t.mine) === mine
        ? { ...data, reactions: toggleReaction(data.reactions, emoji) }
        : data,
    );
    return result;
  }

  async function add(body: string): Promise<WriteResult> {
    const result = await backend.addAnnouncementComment(viewer, announcementId, body);
    if (!result.ok) return result;
    // A read that started after the comment was stored may already have brought it.
    updateData((data) =>
      data.comments.some((c) => c.id === result.comment.id) ? data : { ...data, comments: [...data.comments, result.comment] },
    );
    return { ok: true };
  }

  async function save(comment: AnnouncementCommentView, body: string): Promise<WriteResult> {
    const session = editSession.current;
    if (body !== comment.body) {
      const result = await backend.saveAnnouncementComment(viewer, comment.id, body);
      if (!result.ok) return result;
      updateData((data) => ({
        ...data,
        comments: data.comments.map((c) => (c.id === comment.id ? result.comment : c)),
      }));
    }
    if (editSession.current === session) setEditing(null);
    return { ok: true };
  }

  /** Opens on the comment as it is now, or not at all when it has gone. */
  async function startEditing(id: string) {
    const session = (editSession.current += 1);
    setEditing(null);
    setOpening({ id, failed: false });
    const landed = await readNow();
    if (editSession.current !== session) return;
    setOpening(landed ? null : { id, failed: true });
    if (landed) setEditing(id);
  }

  function confirmDelete(comment: AnnouncementCommentView) {
    Alert.alert("Delete this comment?", "It’s gone for good, for you and for everyone in the group.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete comment",
        style: "destructive",
        onPress: () => {
          void backend.deleteAnnouncementComment(viewer, comment.id).then((result) => {
            if (!result.ok) {
              Alert.alert("Not deleted", result.message);
              return;
            }
            updateData((data) => ({ ...data, comments: data.comments.filter((c) => c.id !== comment.id) }));
          });
        },
      },
    ]);
  }

  return (
    <View style={styles.section}>
      <ReactionRow tallies={reactions} personId={viewer.userId} busy={reacting} onToggle={toggle} />
      <Text variant="heading">Comments</Text>
      <CommentThread
        testID="announcement-comment"
        comments={comments.map((comment) => ({
          id: comment.id,
          writer: comment.writer,
          mine: comment.mine,
          time: `${timeAgo(comment.created_at, viewer.timeZone)}${comment.edited ? " · Edited" : ""}`,
          body: comment.body,
          menu: comment.mine
            ? undefined
            : [
                {
                  label: "Report comment",
                  run: () =>
                    openReport({
                      kind: "announcement_comment",
                      id: comment.id,
                      writer: comment.writer,
                      text: comment.body,
                      where: announcementCommentWhere(title, group.name),
                    }),
                },
              ],
          editor:
            editing === comment.id ? (
              <CommentForm
                label="Edit your comment"
                submitLabel="Save comment"
                initialBody={comment.body}
                max={ANNOUNCEMENT_COMMENT_MAX}
                onPost={(body) => save(comment, body)}
                onCancel={() => setEditing(null)}
                autoFocus
                inputTestID="announcement-comment-edit-input"
                postTestID="announcement-comment-save"
              />
            ) : opening?.id === comment.id && !opening.failed ? (
              <Loading rows={1} label="Loading your comment" />
            ) : undefined,
          actions:
            comment.mine || canDeleteAny ? (
              <View style={styles.actions}>
                {opening?.id === comment.id && opening.failed ? (
                  <>
                    <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite">
                      Reactions and comments couldn’t load.
                    </Text>
                    <Button
                      kind="plain"
                      label="Try again"
                      onPress={() => void startEditing(comment.id)}
                      testID="announcement-comment-edit-retry"
                    />
                  </>
                ) : comment.mine ? (
                  <Button
                    kind="plain"
                    label="Edit"
                    accessibilityLabel="Edit comment"
                    onPress={() => void startEditing(comment.id)}
                    testID="announcement-comment-edit"
                  />
                ) : null}
                <Button
                  kind="plain"
                  label="Delete"
                  accessibilityLabel="Delete comment"
                  onPress={() => confirmDelete(comment)}
                  testID="announcement-comment-delete"
                />
              </View>
            ) : null,
        }))}
      >
        {/* Keyed to the announcement, so a draft never carries over to another one. */}
        <CommentForm
          key={announcementId}
          max={ANNOUNCEMENT_COMMENT_MAX}
          onPost={add}
          inputTestID="announcement-comment-input"
          postTestID="announcement-comment-post"
        />
      </CommentThread>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.sm },
  start: { alignSelf: "flex-start" },
});
