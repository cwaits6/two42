import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import type { ChatPerson } from "@/data/messages/types";
import { colors, fonts, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { insertMention, mentionedIds, mentionQuery, mentionSuggestions } from "./mentions";
import { nameInitials } from "./people";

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

/**
 * The text box and Send. `editing` holds the text of the message being
 * changed; the parent remounts the composer (by key) when it starts or ends.
 */
export function Composer({
  people,
  editing,
  onSend,
  onCancelEdit,
  onTyping,
}: {
  /** The people a mention can name. */
  people: readonly ChatPerson[];
  editing: { text: string } | null;
  onSend: (text: string, mentions: string[]) => void;
  onCancelEdit: () => void;
  onTyping: () => void;
}) {
  const [text, setText] = useState(editing?.text ?? "");
  const [caret, setCaret] = useState(text.length);
  const open = mentionQuery(text, Math.min(caret, text.length));
  const suggestions = open ? mentionSuggestions(people, open.query) : [];
  const blank = text.trim().length === 0;

  function change(next: string) {
    // The caret follows the text until the selection event arrives, so the @-word is read at the right place.
    setCaret((held) => Math.max(0, held + next.length - text.length));
    setText(next);
    if (next.trim()) onTyping();
  }

  function send() {
    if (blank) return;
    const body = text.trim();
    onSend(body, mentionedIds(body, people));
    setText("");
    setCaret(0);
  }

  return (
    <View style={styles.wrap}>
      {open ? (
        <MentionList
          people={suggestions}
          onChoose={(person) => {
            const next = insertMention(text, Math.min(caret, text.length), open, person);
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
          <Button kind="plain" label="Cancel" onPress={onCancelEdit} testID="composer-cancel-edit" />
        </View>
      ) : null}
      <View style={styles.row}>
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
          testID="composer-input"
        />
        <Button
          label={editing ? "Save" : "Send"}
          disabled={blank}
          onPress={send}
          style={styles.send}
          maxFontSizeMultiplier={1.4}
          testID="composer-send"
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
  editing: { flexDirection: "row", alignItems: "center" },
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
