import { StyleSheet, View } from "react-native";

import { REPLY_BY_HELP, REPLY_BY_LABEL, SPOT_LIMIT_HELP, SPOT_LIMIT_LABEL, type SpotDraft } from "@/shared/spots";
import { isoToLocalInput, localToUTCISO } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { curly } from "./curly";
import { firstReplyBy } from "./eventFormRows";

/** The most attendees a date takes, and until when it takes replies. Shown while Ask for RSVPs is on. */
export function SpotFields({
  value,
  onChange,
  repeats,
  start,
  zone,
  errors,
  disabled,
}: {
  value: SpotDraft;
  onChange: (value: SpotDraft) => void;
  /** A repeating event takes no reply-by date. */
  repeats: boolean;
  /** The event's start as typed, which a reply-by date just turned on is set before. */
  start: string;
  zone: string;
  errors: { spot_limit?: string; reply_by?: string };
  disabled: boolean;
}) {
  const colors = useColors();
  return (
    <View style={styles.stack}>
      <Field
        label={SPOT_LIMIT_LABEL}
        hint={SPOT_LIMIT_HELP}
        value={value.limit}
        onChangeText={(limit) => onChange({ ...value, limit })}
        keyboardType="number-pad"
        maxLength={6}
        error={errors.spot_limit}
        editable={!disabled}
        testID="event-spot-limit"
      />
      {repeats ? null : (
        <>
          {/* The picker always holds a date, so a switch says whether there is one. */}
          <SwitchRow
            label={REPLY_BY_LABEL}
            detail={curly(REPLY_BY_HELP)}
            value={value.replyBy !== ""}
            onChange={(on) => onChange({ ...value, replyBy: on ? firstReplyBy(start, zone) : "" })}
            disabled={disabled}
            testID="event-reply-by"
          />
          {value.replyBy ? (
            <DatePicker
              testID="event-reply-by-date"
              accessibilityLabel={REPLY_BY_LABEL}
              value={new Date(localToUTCISO(value.replyBy, zone))}
              mode="datetime"
              display="compact"
              timeZoneName={zone}
              disabled={disabled}
              onValueChange={(_e, picked) => onChange({ ...value, replyBy: isoToLocalInput(picked.toISOString(), zone) })}
            />
          ) : null}
          {errors.reply_by ? (
            <Text variant="caption" color={colors.danger} accessibilityRole="alert">
              {errors.reply_by}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ stack: { gap: space.md } });
