import { StyleSheet } from "react-native";

import {
  ACCESSIBILITY_LABEL,
  chosenContact,
  CONTACT_LABEL,
  contactItems,
  ENTRANCE_LABEL,
  EVERY_DATE_LINE,
  NO_CONTACT,
  NO_CONTACT_VALUE,
  PARKING_LABEL,
  type ContactPerson,
} from "@/shared/gettingThere";
import { MIN_TARGET } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { showActionSheet } from "@/ui/actionSheet";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import type { EventFormValues } from "./eventFormRows";

type Value = Pick<EventFormValues, "parking" | "entrance" | "accessibility" | "contactId">;

const TEXTS = [
  { key: "parking", label: PARKING_LABEL },
  { key: "entrance", label: ENTRANCE_LABEL },
  { key: "accessibility", label: ACCESSIBILITY_LABEL },
] as const;

/** An event's parking, entrance, accessibility and contact on the day, on Add event and Edit event. */
export function GettingThereFields({
  value,
  onChange,
  choices,
  repeats,
  disabled,
}: {
  value: Value;
  onChange: (change: Partial<Value>) => void;
  /** The event's hosts; null when they couldn't be read, and then a save leaves the contact as it is. */
  choices: ContactPerson[] | null;
  /** The event repeats, so the form says the four are saved for every date. */
  repeats: boolean;
  disabled: boolean;
}) {
  const colors = useColors();
  const items = contactItems(choices ?? []);
  const chosen = chosenContact(value.contactId, choices ?? []) ?? NO_CONTACT_VALUE;
  const pick = () =>
    showActionSheet(
      {
        title: CONTACT_LABEL,
        options: [...items.map((item) => item.label), "Cancel"],
        cancelButtonIndex: items.length,
        selectedIndex: items.findIndex((item) => item.value === chosen),
      },
      (index) => {
        if (index < items.length) onChange({ contactId: items[index].value === NO_CONTACT_VALUE ? null : items[index].value });
      },
    );
  return (
    <>
      {TEXTS.map(({ key, label }) => (
        <Field
          key={key}
          label={label}
          value={value[key]}
          onChangeText={(text) => onChange({ [key]: text })}
          editable={!disabled}
          multiline
          style={styles.text}
          testID={`event-${key}`}
        />
      ))}
      {choices ? (
        <RowGroup>
          <Row
            label={CONTACT_LABEL}
            detail={items.find((item) => item.value === chosen)?.label ?? NO_CONTACT}
            disabled={disabled}
            onPress={pick}
            testID="event-contact"
          />
        </RowGroup>
      ) : (
        <>
          <Text variant="bodyStrong">{CONTACT_LABEL}</Text>
          <Text variant="callout" color={colors.danger} testID="event-contact-unavailable">
            Couldn’t load the hosts to choose from.
          </Text>
        </>
      )}
      {repeats ? (
        <Text variant="caption" color={colors.muted}>
          {EVERY_DATE_LINE}
        </Text>
      ) : null}
    </>
  );
}

// Two lines to start with, so the three don't push the rest of the form down a screen.
const styles = StyleSheet.create({ text: { minHeight: MIN_TARGET + 32 } });
