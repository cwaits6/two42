import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { listingChoice, samePersonBody, samePersonTitle } from "@/shared/samePerson";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import type { SamePersonAnswer, SamePersonQuestion } from "./useSamePerson";

/** Which of several people a household lists the member is; a system alert can't hold the list. */
export function SamePersonSheet({
  question: { member, householdName, matches },
  open,
  onAnswer,
  onDismissed,
}: {
  question: SamePersonQuestion;
  open: boolean;
  onAnswer: (answer: SamePersonAnswer) => void;
  /** iOS: the sheet has finished closing. */
  onDismissed: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={() => onAnswer(null)}
      onDismiss={onDismissed}
      accessibilityViewIsModal
    >
      <View style={styles.fill}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => onAnswer(null)} style={styles.backdrop} />
        <View style={styles.sheet} testID="same-person">
          {/* At the largest text the list and buttons are taller than the phone. */}
          <ScrollView contentContainerStyle={styles.content}>
            <Text variant="heading" accessibilityRole="header">
              {samePersonTitle(member)}
            </Text>
            <Text variant="body">{samePersonBody(matches, householdName)}</Text>
            <RowGroup>
              {matches.map((listing) => (
                <Row
                  key={listing.id}
                  label={listingChoice(listing)}
                  selected={picked === listing.id}
                  onPress={() => setPicked(listing.id)}
                  trailing={picked === listing.id ? <Icon name="check" size={20} tintColor={colors.clayText} /> : <View />}
                  testID={`same-person-${listing.id}`}
                />
              ))}
            </RowGroup>
            <Button label="Same person" disabled={!picked} onPress={() => picked && onAnswer({ listingId: picked })} />
            <Button kind="secondary" label="Different person" onPress={() => onAnswer("different")} />
            <Button kind="plain" label="Cancel" onPress={() => onAnswer(null)} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  sheet: {
    maxHeight: "88%",
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: colors.paper,
  },
  content: { gap: space.lg, padding: space.xl, paddingBottom: space.xxl },
});
