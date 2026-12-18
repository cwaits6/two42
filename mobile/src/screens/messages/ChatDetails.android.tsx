import { StyleSheet, View } from "react-native";

import type { ConversationView, OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { displayName, initials } from "@/shared/names";
import { useStore } from "@/shared/store";
import { radius, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Icon } from "@/ui/Icon";
import { MATERIAL_ITEM } from "@/ui/material";
import { Text } from "@/ui/Text";

import { useMaterial } from "./parts.android";
import { nameInitials } from "./people";

export function leaveTitle(view: Pick<ConversationView, "name">): string {
  return view.name ? `Leave ${view.name}?` : "Leave this chat?";
}

/** Who is in the conversation, and that it is encrypted. */
export function ChatDetails({ viewer, conversation }: { viewer: Viewer; conversation: OpenConversation }) {
  const view = useStore(conversation);
  const { values, roles } = useMaterial();
  const own = { first_name: viewer.firstName, preferred_name: viewer.preferredName, last_name: viewer.lastName, suffix: viewer.suffix };
  const people = [
    { id: viewer.userId, name: `${displayName(own)} (you)`, initials: initials(own), photo: viewer.avatarUrl ?? null, testID: "details-you" },
    ...view.people.map((person) => ({
      id: person.id,
      name: person.name,
      initials: person.deleted ? "" : nameInitials(person.name),
      photo: person.photo,
      testID: `details-person-${person.id}`,
    })),
  ];
  return (
    <View style={styles.stack}>
      {view.name ? (
        <Text variant="title" color={roles.onSurface}>
          {view.name}
        </Text>
      ) : null}
      <View style={styles.encrypted} testID="details-encrypted">
        <Icon name="lock" size={16} tintColor={values.subtle} />
        <Text variant="callout" color={values.subtle} style={styles.grow}>
          End-to-end encrypted. Only the people here can read these messages. two42 sees who is here and when each message was sent, never what it says.
        </Text>
      </View>
      <View style={styles.group}>
        <Text variant="eyebrow" color={values.marigoldText} style={styles.title} accessibilityRole="header">
          {view.kind === "chat" ? "CHAT MEMBERS" : "PEOPLE"}
        </Text>
        <View style={[styles.card, { backgroundColor: roles.surfaceContainer, borderColor: roles.outlineVariant }]}>
          {people.map((person) => (
            <View key={person.id} style={styles.row} testID={person.testID}>
              <Avatar initials={person.initials} size={40} color={values.clayTint} textColor={values.clayDeep} photo={person.photo} />
              <Text variant="body" color={roles.onSurface} style={styles.grow}>
                {person.name}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  encrypted: { flexDirection: "row", alignItems: "center", gap: space.sm },
  grow: { flex: 1 },
  group: { gap: space.sm },
  title: { paddingHorizontal: space.xs },
  card: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: { minHeight: MATERIAL_ITEM, flexDirection: "row", alignItems: "center", gap: space.lg, paddingHorizontal: space.lg, paddingVertical: space.sm },
});
