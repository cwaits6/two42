import { useContext, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { listingChoice, samePersonBody, samePersonTitle } from "@/shared/samePerson";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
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
  const colors = useColors();
  const styles = useStyles();
  const [picked, setPicked] = useState<string | null>(null);
  const android = Platform.OS === "android";
  const under = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={() => onAnswer(null)}
      onDismiss={onDismissed}
      accessibilityViewIsModal
      // Otherwise the page shows undimmed behind Android's bars.
      {...(android && { statusBarTranslucent: true, navigationBarTranslucent: true })}
    >
      <View style={styles.fill}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => onAnswer(null)} style={styles.backdrop} />
        <View style={styles.sheet} testID="same-person">
          {/* At the largest text the list and buttons are taller than the phone. */}
          <ScrollView contentContainerStyle={[styles.content, android && { paddingBottom: space.xxl + under }]}>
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

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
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
  }),
);
