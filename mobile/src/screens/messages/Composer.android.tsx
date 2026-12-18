import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import type { ChatPerson } from "@/data/messages/types";
import { fonts, radius, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { ANDROID_TARGET } from "@/ui/material";
import { Text } from "@/ui/Text";

import { insertMention, mentionedIds, mentionQuery, mentionSuggestions } from "./mentions";
import { MaterialButton, useMaterial } from "./parts.android";
import { nameInitials } from "./people";

export const MESSAGE_MAX = 4000;

/** The people an open @-word could mean; tapping one puts their name in the text. */
export function MentionList({ people, onChoose }: { people: readonly ChatPerson[]; onChoose: (person: ChatPerson) => void }) {
  const { values, roles } = useMaterial();
  if (people.length === 0) return null;
  return (
    <View style={[styles.mentions, { backgroundColor: roles.surfaceContainer, borderColor: roles.outlineVariant }]} testID="mention-list">
      {people.map((person) => (
        <Pressable
          key={person.id}
          accessibilityRole="button"
          accessibilityLabel={`Mention ${person.name}`}
          onPress={() => onChoose(person)}
          android_ripple={{ color: roles.secondaryContainer }}
          style={styles.mention}
          testID={`mention-${person.id}`}
        >
          <Avatar initials={nameInitials(person.name)} size={32} color={values.clayTint} textColor={values.clayDeep} photo={person.photo} />
          <Text variant="body" color={roles.onSurface}>
            {person.name}
          </Text>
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
  /** For an edit, resolves to whether it saved; the text stays in the box until it has. */
  onSend: (text: string, mentions: string[]) => void | Promise<boolean>;
  onCancelEdit: () => void;
  onTyping: () => void;
}) {
  const { values, roles } = useMaterial();
  const [text, setText] = useState(editing?.text ?? "");
  const [caret, setCaret] = useState(text.length);
  const [saving, setSaving] = useState(false);
  const open = mentionQuery(text, Math.min(caret, text.length));
  const suggestions = open ? mentionSuggestions(people, open.query) : [];
  const blank = text.trim().length === 0;

  function change(next: string) {
    // The caret follows the text until the selection event arrives, so the @-word is read at the right place.
    setCaret((held) => Math.max(0, held + next.length - text.length));
    setText(next);
    if (next.trim()) onTyping();
  }

  async function send() {
    if (blank || saving) return;
    const body = text.trim();
    const sent = onSend(body, mentionedIds(body, people));
    if (editing) {
      setSaving(true);
      const saved = await sent;
      setSaving(false);
      if (!saved) return;
    }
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
            // The box's length limit doesn't cover text set here, and the send would cut the name short.
            if (next.text.length > MESSAGE_MAX) return;
            setText(next.text);
            setCaret(next.caret);
          }}
        />
      ) : null}
      {editing ? (
        <View style={styles.editing}>
          <Text variant="label" color={values.subtle} style={styles.grow}>
            Editing message
          </Text>
          <MaterialButton kind="text" label="Cancel" onPress={onCancelEdit} testID="composer-cancel-edit" />
        </View>
      ) : null}
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Message"
          placeholder="Message"
          placeholderTextColor={roles.onSurfaceVariant}
          value={text}
          onChangeText={change}
          onSelectionChange={(event) => setCaret(event.nativeEvent.selection.end)}
          multiline
          maxLength={MESSAGE_MAX}
          autoFocus={!!editing}
          cursorColor={values.clay}
          selectionColor={values.clayTint}
          style={[styles.input, { backgroundColor: roles.surfaceContainer, color: roles.onSurface }]}
          testID="composer-input"
        />
        <MaterialButton label={editing ? "Save" : "Send"} disabled={blank || saving} onPress={() => void send()} maxFontSizeMultiplier={1.4} testID="composer-send" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm },
  row: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  input: {
    flex: 1,
    minHeight: ANDROID_TARGET,
    maxHeight: 160,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    fontFamily: fonts.body,
    fontSize: 17,
    textAlignVertical: "center",
  },
  editing: { flexDirection: "row", alignItems: "center", paddingLeft: space.sm },
  grow: { flex: 1 },
  mentions: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  mention: { minHeight: ANDROID_TARGET, flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.md },
});
