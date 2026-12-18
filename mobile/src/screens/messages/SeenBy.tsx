import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";

import type { ChatPerson } from "@/data/messages/types";
import { colors, radius, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { nameInitials } from "./people";

/** Who has seen the viewer's latest message in a group's or team's chat. Null keeps the sheet closed. */
export function SeenBy({ people, onClose }: { people: readonly ChatPerson[] | null; onClose: () => void }) {
  return (
    <Modal visible={!!people} transparent animationType="fade" onRequestClose={onClose} accessibilityViewIsModal>
      {people ? (
        <View style={styles.fill}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.backdrop} testID="seen-by-close" />
          <View style={styles.sheet} testID="seen-by">
            <Text variant="title" accessibilityRole="header">
              Seen by
            </Text>
            <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
              <RowGroup>
                {people.map((person) => (
                  <Row
                    key={person.id}
                    label={person.name}
                    leading={<Avatar initials={person.deleted ? "" : nameInitials(person.name)} size={40} photo={person.photo} />}
                    testID={`seen-by-${person.id}`}
                  />
                ))}
              </RowGroup>
            </ScrollView>
            <Button kind="plain" label="Close" onPress={onClose} />
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  sheet: {
    maxHeight: "80%",
    gap: space.lg,
    padding: space.xl,
    paddingBottom: space.xxl,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.paper,
  },
  list: { flexGrow: 0 },
  listContent: { paddingBottom: space.sm },
});
