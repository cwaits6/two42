import { Linking, StyleSheet, View } from "react-native";

import { CALL, CONTACT_LABEL, dialable, GETTING_THERE, shownFields, TEXT, type GettingThere as GettingThereRead } from "@/shared/gettingThere";
import { formatPhone } from "@/shared/sanitize";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

/** Parking, entrance, accessibility and the contact on the day; nothing when the event has none of them. */
export function GettingThere({ there }: { there: GettingThereRead | null }) {
  const colors = useColors();
  const shown = shownFields(there);
  if (!shown) return null;
  const { texts, contact } = shown;
  return (
    <Card testID="getting-there">
      <Text variant="heading">{GETTING_THERE}</Text>
      {texts.map(({ label, text }) => (
        <View key={label}>
          <Text variant="eyebrow" color={colors.marigoldText}>
            {label.toUpperCase()}
          </Text>
          <Text variant="body" selectable>
            {text}
          </Text>
        </View>
      ))}
      {contact ? (
        <View>
          <Text variant="eyebrow" color={colors.marigoldText}>
            {CONTACT_LABEL.toUpperCase()}
          </Text>
          <Text variant="body">{contact.name}</Text>
          {contact.phone ? (
            <Text variant="body" selectable testID="getting-there-phone">
              {formatPhone(contact.phone)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {contact?.phone ? (
        <View style={styles.actions}>
          <Button
            kind="secondary"
            label={CALL}
            onPress={() => void Linking.openURL(`tel:${dialable(contact.phone!)}`)}
            style={styles.action}
          />
          <Button
            kind="secondary"
            label={TEXT}
            onPress={() => void Linking.openURL(`sms:${dialable(contact.phone!)}`)}
            style={styles.action}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  action: { flexGrow: 1 },
});
