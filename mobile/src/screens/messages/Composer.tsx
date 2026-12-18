import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, Pressable, StyleSheet, TextInput, View } from "react-native";

import { PHOTOS_MAX } from "@/data/messages/content";
import type { ChatPerson, PickedPhoto } from "@/data/messages/types";
import { colors, fonts, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import { insertMention, mentionedIds, mentionQuery, mentionSuggestions } from "./mentions";
import { nameInitials } from "./people";
import { choosePhotos, discardPicked, takePhoto, type Picked } from "./pickPhotos";

export const MESSAGE_MAX = 4000;

/** The people an open @-word could mean; tapping one puts their name in the text. */
export function MentionList({ people, onChoose }: { people: readonly ChatPerson[]; onChoose: (person: ChatPerson) => void }) {
  if (people.length === 0) return null;
  return (
    <View style={styles.mentions} testID="mention-list">
      {people.map((person) => (
        <Pressable
          key={person.id}
          accessibilityRole="button"
          accessibilityLabel={`Mention ${person.name}`}
          onPress={() => onChoose(person)}
          style={({ pressed }) => [styles.mention, pressed && styles.dim]}
          testID={`mention-${person.id}`}
        >
          <Avatar initials={nameInitials(person.name)} size={32} photo={person.photo} />
          <Text variant="body">{person.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** What a photo pick added, as a line to show; null when there is nothing to say. */
export function pickedNotice(picked: Picked): { title: string; message: string } | null {
  if ("denied" in picked) return { title: "Allow two42 to use the camera", message: "Turn on Camera for two42 in Settings, then try again." };
  if (picked.failed) {
    return {
      title: picked.failed === 1 ? "A photo couldn’t be added" : `${picked.failed} photos couldn’t be added`,
      message: "Try again, or choose a different photo.",
    };
  }
  if (picked.tooLarge === 0) return null;
  return {
    title: picked.tooLarge === 1 ? "A photo is too large to send" : `${picked.tooLarge} photos are too large to send`,
    message: "Choose a different photo.",
  };
}

/**
 * The text box, photos and Send. `editing` holds the text of the message being
 * changed; the parent remounts the composer (by key) when it starts or ends.
 */
export function Composer({
  people,
  editing,
  replyingTo = null,
  photos: photosAllowed = true,
  idPrefix = "composer",
  onSend,
  onCancelEdit,
  onCancelReply,
  onTyping,
}: {
  /** The people a mention can name. */
  people: readonly ChatPerson[];
  editing: { text: string } | null;
  /** The sender of the message being answered. */
  replyingTo?: { name: string } | null;
  /** Whether photos can be added: not while editing. */
  photos?: boolean;
  /** Starts every testID, so two composers on screen can be told apart. */
  idPrefix?: string;
  onSend: (text: string, mentions: string[], photos: PickedPhoto[]) => void;
  onCancelEdit: () => void;
  onCancelReply?: () => void;
  onTyping: () => void;
}) {
  const [text, setText] = useState(editing?.text ?? "");
  const [caret, setCaret] = useState(text.length);
  const [tray, setTray] = useState<PickedPhoto[]>([]);
  const [picking, setPicking] = useState(false);
  const open = mentionQuery(text, Math.min(caret, text.length));
  const suggestions = open ? mentionSuggestions(people, open.query) : [];
  const blank = text.trim().length === 0 && tray.length === 0;
  const room = PHOTOS_MAX - tray.length;
  const canAddPhotos = photosAllowed && !editing;
  // The prepared copies are this composer's until Send hands them on; whatever it drops is deleted.
  const trayRef = useRef(tray);
  useEffect(() => {
    trayRef.current = tray;
  }, [tray]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discardPicked(trayRef.current);
    };
  }, []);

  async function add(pick: () => Promise<Picked>) {
    setPicking(true);
    const picked = await pick().catch((): Picked => ({ photos: [], tooLarge: 0, failed: 1 }));
    if (!mounted.current) {
      if ("photos" in picked) discardPicked(picked.photos);
      return;
    }
    setPicking(false);
    if ("photos" in picked) {
      const kept = [...trayRef.current, ...picked.photos].slice(0, PHOTOS_MAX);
      discardPicked(picked.photos.filter((photo) => !kept.includes(photo)));
      setTray(kept);
    }
    const notice = pickedNotice(picked);
    if (!notice) return;
    if ("denied" in picked) {
      Alert.alert(notice.title, notice.message, [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", onPress: () => void Linking.openSettings() },
      ]);
    } else Alert.alert(notice.title, notice.message);
  }

  function offerPhotos() {
    Alert.alert("Add photos", room === 1 ? "You can add 1 more photo." : `You can add up to ${room} photos.`, [
      { text: "Choose photos", onPress: () => void add(() => choosePhotos(room)) },
      { text: "Take photo", onPress: () => void add(takePhoto) },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  function change(next: string) {
    // The caret follows the text until the selection event arrives, so the @-word is read at the right place.
    setCaret((held) => Math.max(0, held + next.length - text.length));
    setText(next);
    if (next.trim()) onTyping();
  }

  function send() {
    // A photo still being prepared would land in the next message instead of this one.
    if (blank || picking) return;
    const body = text.trim();
    onSend(body, mentionedIds(body, people), tray);
    setText("");
    setCaret(0);
    setTray([]);
  }

  return (
    <View style={styles.wrap}>
      {open ? (
        <MentionList
          people={suggestions}
          onChoose={(person) => {
            const next = insertMention(text, Math.min(caret, text.length), open, person);
            // The box's length limit doesn't cover text set here, and a longer message can't be sent.
            if (next.text.length > MESSAGE_MAX) return;
            setText(next.text);
            setCaret(next.caret);
          }}
        />
      ) : null}
      {editing ? (
        <View style={styles.editing}>
          <Text variant="label" color={colors.subtle} style={styles.grow}>
            Editing message
          </Text>
          <Button kind="plain" label="Cancel" onPress={onCancelEdit} testID={`${idPrefix}-cancel-edit`} />
        </View>
      ) : null}
      {replyingTo && !editing ? (
        <View style={styles.editing} testID={`${idPrefix}-replying`}>
          <Icon name="reply" size={16} tintColor={colors.subtle} />
          <Text variant="label" color={colors.subtle} style={styles.grow} numberOfLines={1}>
            {`Replying to ${replyingTo.name}`}
          </Text>
          <Button kind="plain" label="Cancel" onPress={onCancelReply} testID={`${idPrefix}-cancel-reply`} />
        </View>
      ) : null}
      {tray.length > 0 ? (
        <View style={styles.tray} testID={`${idPrefix}-photos`}>
          {tray.map((photo, index) => (
            <View key={`${photo.uri}-${index}`} style={styles.thumbWrap}>
              <Image source={{ uri: photo.uri }} style={styles.thumb} contentFit="cover" accessibilityIgnoresInvertColors />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove photo ${index + 1}`}
                onPress={() => {
                  discardPicked([photo]);
                  setTray((held) => held.filter((_, i) => i !== index));
                }}
                style={({ pressed }) => [styles.removePhoto, pressed && styles.dim]}
                testID={`${idPrefix}-remove-photo-${index}`}
              >
                <View style={styles.removeDot}>
                  <Icon name="close" size={12} tintColor={colors.white} />
                </View>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        {canAddPhotos ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add photos"
            accessibilityState={{ disabled: room === 0 || picking, busy: picking }}
            disabled={room === 0 || picking}
            onPress={offerPhotos}
            style={({ pressed }) => [styles.photoButton, (pressed || room === 0 || picking) && styles.dim]}
            testID={`${idPrefix}-photo`}
          >
            <Icon name="photo" size={24} tintColor={colors.clayText} />
          </Pressable>
        ) : null}
        <TextInput
          accessibilityLabel="Message"
          placeholder="Message"
          placeholderTextColor={colors.muted}
          value={text}
          onChangeText={change}
          onSelectionChange={(event) => setCaret(event.nativeEvent.selection.end)}
          multiline
          maxLength={MESSAGE_MAX}
          autoFocus={!!editing}
          style={styles.input}
          testID={`${idPrefix}-input`}
        />
        <Button
          label={editing ? "Save" : "Send"}
          disabled={blank || picking}
          onPress={send}
          style={styles.send}
          maxFontSizeMultiplier={1.4}
          testID={`${idPrefix}-send`}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm },
  row: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  input: {
    flex: 1,
    minHeight: MIN_TARGET + 8,
    maxHeight: 160,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.field,
    paddingHorizontal: space.md,
    paddingTop: space.md,
    paddingBottom: space.md,
    fontFamily: fonts.body,
    fontSize: 17,
    color: colors.espresso,
  },
  send: { paddingHorizontal: space.lg },
  editing: { flexDirection: "row", alignItems: "center", gap: space.sm },
  tray: { flexDirection: "row", gap: space.sm },
  thumbWrap: { width: 64, height: 64 },
  thumb: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.sunken },
  // Inside the thumbnail, which clips touches to its own bounds.
  removePhoto: { position: "absolute", top: 0, right: 0, width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  removeDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.espresso,
  },
  photoButton: { width: MIN_TARGET, height: MIN_TARGET + 8, alignItems: "center", justifyContent: "center" },
  grow: { flex: 1 },
  mentions: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
    backgroundColor: colors.card,
    overflow: "hidden",
  },
  mention: { minHeight: MIN_TARGET + 4, flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.md },
  dim: { opacity: 0.7 },
});
