import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { reportable } from "@/data/messages/reportRequest";
import { REMOVED_BY_CHURCH, deletedLine, type ChatMessage, type ChatPerson, type ChatPhoto } from "@/data/messages/types";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

import { mentionRuns } from "./mentions";
import { nameInitials } from "./people";
import { repliesLabel } from "./timeline";

/** Opens a photo's file; null when it can't be fetched or opened. */
export type LoadPhoto = (photoId: string) => Promise<string | null>;

/** The message a reply answers, as its faint copy shows it. */
export type ReplyOriginal = { name: string; text: string } | null;

/** The one line a faint copy or a list shows for a message. */
export function messageLine(message: Pick<ChatMessage, "text" | "deleted" | "removedByChurch" | "photos" | "removedBy">): string {
  const gone = goneLine(message);
  if (gone) return gone;
  if (message.text) return message.text;
  return message.photos.length === 1 ? "Photo" : `${message.photos.length} photos`;
}

function usePhotoUri(load: LoadPhoto, photoId: string): { uri: string | null; failed: boolean } {
  const [state, setState] = useState<{
    id: string;
    uri: string | null;
    failed: boolean;
  }>({ id: photoId, uri: null, failed: false });
  useEffect(() => {
    let live = true;
    void load(photoId).then(
      (uri) => live && setState({ id: photoId, uri, failed: uri === null }),
      () => live && setState({ id: photoId, uri: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [load, photoId]);
  return state.id === photoId ? state : { uri: null, failed: false };
}

const GRID = 232;

function PhotoTile({
  photo,
  single,
  load,
  onOpen,
  index,
  count,
}: {
  photo: ChatPhoto;
  single: boolean;
  load: LoadPhoto;
  onOpen: (uri: string) => void;
  index: number;
  count: number;
}) {
  const { uri, failed } = usePhotoUri(load, photo.id);
  // One photo keeps its shape within limits; several are squares.
  const ratio = single ? Math.min(Math.max(photo.w / photo.h, 0.6), 1.8) : 1;
  const size = single ? { width: GRID, height: GRID / ratio } : { width: (GRID - space.xs) / 2, height: (GRID - space.xs) / 2 };
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={count === 1 ? "Photo" : `Photo ${index + 1} of ${count}`}
      accessibilityHint={uri ? "Opens the photo" : undefined}
      accessibilityState={{ disabled: !uri, busy: !uri && !failed }}
      disabled={!uri}
      onPress={() => uri && onOpen(uri)}
      style={[styles.tile, size]}
      testID={`message-photo-${photo.id}`}
    >
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" accessibilityIgnoresInvertColors />
      ) : failed ? (
        <Text variant="caption" color={colors.muted} style={styles.tileText}>
          Photo unavailable
        </Text>
      ) : (
        <ActivityIndicator color={colors.muted} />
      )}
    </Pressable>
  );
}

/** The faint outlined copy of the message a reply answers, when other messages came between. */
export function ReplyCopy({ original, mine, onPress }: { original: ReplyOriginal; mine: boolean; onPress: () => void }) {
  return (
    <View style={[styles.copyRow, mine && styles.copyRowMine]}>
      <View style={[styles.curve, mine ? styles.curveMine : styles.curveTheirs]} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={original ? `Reply to ${original.name}: ${original.text}` : "Reply to an earlier message"}
        accessibilityHint="Shows this conversation"
        onPress={onPress}
        style={({ pressed }) => [styles.copy, pressed && styles.dim]}
        testID="message-reply-copy"
      >
        <Text variant="caption" color={colors.muted} numberOfLines={2}>
          {original ? `${original.name}: ${original.text}` : "Earlier message"}
        </Text>
      </Pressable>
    </View>
  );
}

/** "N replies" with the faces of who replied, under a message others answered. */
export function RepliesLink({
  count,
  people,
  mine,
  onPress,
}: {
  count: number;
  people: readonly Pick<ChatPerson, "id" | "name" | "photo">[];
  mine: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={repliesLabel(count)}
      accessibilityHint="Shows this conversation"
      onPress={onPress}
      style={({ pressed }) => [styles.replies, mine && styles.repliesMine, pressed && styles.dim]}
      testID="message-replies"
    >
      <View style={styles.faces}>
        {people.slice(0, 3).map((person, index) => (
          <View key={person.id} style={[styles.face, index > 0 && styles.faceOverlap]}>
            <Avatar initials={nameInitials(person.name)} size={24} photo={person.photo} />
          </View>
        ))}
      </View>
      <Text variant="label" color={colors.clayText}>
        {repliesLabel(count)}
      </Text>
    </Pressable>
  );
}

/** The line under one of the viewer's own messages that hasn't reached the server. */
export function statusLine(message: Pick<ChatMessage, "status">, waitingFor: string | null): string | null {
  switch (message.status) {
    case "sending":
      return "Sending…";
    case "waiting":
      return waitingFor ? `Waiting for ${waitingFor} to open Messages` : "Waiting to send";
    case "failed":
      return "Not sent. Tap to try again";
    default:
      return null;
  }
}

/** What stands in for a message whose text is gone; null for one that still has it. */
export function goneLine(message: Pick<ChatMessage, "deleted" | "removedByChurch" | "removedBy">): string | null {
  if (message.removedByChurch) return REMOVED_BY_CHURCH;
  return message.deleted ? deletedLine(message.removedBy) : null;
}

export function bubbleLabel(message: ChatMessage, senderName: string, time: string, replyTo: string | null = null): string {
  const gone = goneLine(message);
  const photos = gone || message.photos.length === 0 ? null : message.photos.length === 1 ? "1 photo" : `${message.photos.length} photos`;
  const text = gone ?? (message.text || null);
  const reactions = message.reactions.map((r) => `${r.emoji} ${r.count}`).join(", ");
  return [
    message.mine ? "You" : senderName,
    replyTo ? `replying to ${replyTo}` : null,
    photos,
    text,
    time,
    message.edited && !gone ? "Edited" : null,
    reactions || null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** One message: the bubble, the reactions in use under it, and its status. */
export function MessageBubble({
  message,
  readOnly = false,
  senderName,
  showSender,
  time,
  mentionable,
  waitingFor,
  seen,
  onSeen,
  replyToName = null,
  loadPhoto,
  onOpenPhoto,
  onPress,
  onLongPress,
  onRetry,
  onReact,
}: {
  message: ChatMessage;
  /** The chat has closed: press and hold only reports, and nothing else can be changed. */
  readOnly?: boolean;
  senderName: string;
  /** In a chat, the sender's name leads their run of messages. */
  showSender: boolean;
  /** The message's time, for VoiceOver. */
  time: string;
  /** The people a mention in the text can name. */
  mentionable: readonly ChatPerson[];
  waitingFor: string | null;
  seen: boolean;
  /** In a shared chat: shows who has seen the message. */
  onSeen?: () => void;
  /** Whose message this one answers, for VoiceOver. */
  replyToName?: string | null;
  loadPhoto?: LoadPhoto;
  onOpenPhoto?: (uri: string) => void;
  /** A tap; with Reduce Motion on it shows the time. */
  onPress?: () => void;
  onLongPress: () => void;
  onRetry: () => void;
  onReact: (emoji: string) => void;
}) {
  const mine = message.mine;
  const status = !mine ? null : readOnly && message.status !== "sent" ? "Not sent" : statusLine(message, waitingFor);
  const failed = message.status === "failed";
  const textColor = mine ? colors.white : colors.espresso;
  const gone = goneLine(message);
  const holds = !gone && (!readOnly || reportable(message));
  const hint = !holds ? undefined : readOnly ? "Press and hold to report" : "Press and hold to react or reply";
  return (
    <View style={[styles.wrap, mine ? styles.right : styles.left]} testID={`message-${message.id}`}>
      {showSender && !mine ? (
        <Text variant="caption" color={colors.subtle} style={styles.sender}>
          {senderName}
        </Text>
      ) : null}
      {!gone && message.photos.length > 0 && loadPhoto && onOpenPhoto ? (
        <View style={[styles.grid, mine && styles.gridMine]} testID={`message-photos-${message.id}`}>
          {message.photos.map((photo, index) => (
            <PhotoTile
              key={photo.id}
              photo={photo}
              single={message.photos.length === 1}
              load={loadPhoto}
              onOpen={onOpenPhoto}
              index={index}
              count={message.photos.length}
            />
          ))}
        </View>
      ) : null}
      {gone || message.text ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bubbleLabel(message, senderName, time, replyToName)}
          accessibilityHint={hint}
          onPress={onPress}
          onLongPress={holds ? onLongPress : undefined}
          delayLongPress={300}
          style={({ pressed }) => [styles.bubble, mine ? styles.mine : styles.theirs, pressed && styles.dim]}
          testID={`message-bubble-${message.id}`}
        >
          {gone ? (
            <Text variant="body" color={mine ? colors.white : colors.muted} style={styles.deleted}>
              {gone}
            </Text>
          ) : (
            <Text variant="body" color={textColor}>
              {mentionRuns(message.text, mentionable).map((run, index) =>
                run.mention ? (
                  <Text key={index} variant="bodyStrong" color={mine ? colors.white : colors.clayText}>
                    {run.text}
                  </Text>
                ) : (
                  run.text
                ),
              )}
            </Text>
          )}
        </Pressable>
      ) : (
        // Photos alone: the label, the tap and press and hold go on a strip under them.
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bubbleLabel(message, senderName, time, replyToName)}
          accessibilityHint={hint}
          onPress={onPress}
          onLongPress={holds ? onLongPress : undefined}
          delayLongPress={300}
          style={styles.photoHandle}
          testID={`message-bubble-${message.id}`}
        />
      )}
      {message.reactions.length > 0 && !gone ? (
        <View style={[styles.reactions, mine && styles.reactionsRight]}>
          {message.reactions.map((reaction) => (
            <Pressable
              key={reaction.emoji}
              accessibilityRole="button"
              accessibilityLabel={`${reaction.emoji} ${reaction.count}, ${reaction.mine ? "remove your reaction" : "add your reaction"}`}
              accessibilityState={{ selected: reaction.mine, disabled: readOnly }}
              disabled={readOnly}
              onPress={() => onReact(reaction.emoji)}
              style={({ pressed }) => [styles.chip, reaction.mine && styles.chipMine, pressed && styles.dim]}
              testID={`message-reaction-${message.id}-${reaction.emoji}`}
            >
              <Text variant="label" maxFontSizeMultiplier={1.5}>{`${reaction.emoji} ${reaction.count}`}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {message.edited && !gone ? (
        <Text variant="caption" color={colors.muted}>
          Edited
        </Text>
      ) : null}
      {status && failed && !readOnly ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status}
          onPress={onRetry}
          style={styles.retry}
          testID={`message-retry-${message.id}`}
        >
          <Text variant="caption" color={colors.danger}>
            {status}
          </Text>
        </Pressable>
      ) : status ? (
        <Text variant="caption" color={failed ? colors.danger : colors.muted} testID={`message-status-${message.id}`}>
          {status}
        </Text>
      ) : null}
      {seen && onSeen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Seen"
          accessibilityHint="Shows who has seen it"
          onPress={onSeen}
          style={({ pressed }) => [styles.seen, pressed && styles.dim]}
          testID={`message-seen-${message.id}`}
        >
          <Text variant="caption" color={colors.clayText}>
            Seen
          </Text>
        </Pressable>
      ) : seen ? (
        <Text variant="caption" color={colors.muted}>
          Seen
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, width: GRID },
  gridMine: { justifyContent: "flex-end" },
  tile: {
    borderRadius: radius.sm,
    overflow: "hidden",
    backgroundColor: colors.sunken,
    alignItems: "center",
    justifyContent: "center",
  },
  tileText: { textAlign: "center", padding: space.sm },
  photoHandle: { width: GRID, height: MIN_TARGET },
  copyRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.xs,
    maxWidth: "100%",
  },
  copyRowMine: { flexDirection: "row-reverse" },
  curve: {
    width: 14,
    height: 22,
    borderColor: colors.hairline,
    marginBottom: -8,
  },
  curveTheirs: {
    borderLeftWidth: 2,
    borderTopWidth: 2,
    borderTopLeftRadius: 12,
  },
  curveMine: {
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderTopRightRadius: 12,
  },
  copy: {
    flexShrink: 1,
    minHeight: MIN_TARGET,
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.hairline,
    opacity: 0.85,
  },
  replies: {
    minHeight: MIN_TARGET,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  repliesMine: { flexDirection: "row-reverse" },
  faces: { flexDirection: "row" },
  face: { borderRadius: 13, borderWidth: 1, borderColor: colors.paper },
  faceOverlap: { marginLeft: -8 },
  wrap: { maxWidth: "84%", gap: 2, marginVertical: 2 },
  left: { alignSelf: "flex-start", alignItems: "flex-start" },
  right: { alignSelf: "flex-end", alignItems: "flex-end" },
  sender: { paddingHorizontal: space.sm },
  bubble: {
    minHeight: MIN_TARGET,
    justifyContent: "center",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.md,
  },
  mine: { backgroundColor: colors.clay },
  theirs: {
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
  },
  deleted: { fontStyle: "italic" },
  dim: { opacity: 0.7 },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  reactionsRight: { justifyContent: "flex-end" },
  chip: {
    minHeight: MIN_TARGET,
    minWidth: MIN_TARGET,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.sunken,
  },
  chipMine: { backgroundColor: colors.clayTint },
  retry: { minHeight: MIN_TARGET, justifyContent: "center" },
  seen: { minHeight: MIN_TARGET, minWidth: MIN_TARGET, justifyContent: "center", alignItems: "flex-end" },
});
