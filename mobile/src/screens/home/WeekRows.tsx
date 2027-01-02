import { Pressable, StyleSheet, View } from "react-native";

import type { RsvpStatus } from "@/data/types";
import { AnswerPlace, SpotFacts } from "@/screens/calendar/AnswerStatus";
import { themedStyles } from "@/theme/themedStyles";
import { fonts, MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Card } from "@/ui/Card";
import { CoverThumb } from "@/ui/CoverThumb";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import type { CelebrationRow, HomeOpen, WeekReply, WeekRow } from "./groupHome";
import { ReplyButtons } from "./ReplyButtons";

/** The key a row's reply is saved and matched under. */
export const replyId = (reply: Pick<WeekReply, "eventId" | "date">) => `${reply.eventId}|${reply.date}`;

function WeekRowCard({
  row,
  saving,
  onOpen,
  onReply,
}: {
  row: WeekRow;
  saving: boolean;
  onOpen: (open: HomeOpen) => void;
  onReply: (reply: WeekReply, status: RsvpStatus) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const stacked = useStacked();
  const where = [row.time, row.place].filter(Boolean).join(" · ");
  const detail = [where, row.serving ? "You’re serving" : ""].filter(Boolean).join(" · ");
  const { reply } = row;
  return (
    <Card testID={`home-week-${row.key}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[`${row.weekday} ${row.day}`, row.title, detail, row.cover?.description].filter(Boolean).join(", ")}
        accessibilityHint={row.time === null ? "Opens the team’s serving dates" : "Opens the event"}
        onPress={() => onOpen(row.open)}
        style={({ pressed }) => [styles.row, adaptiveRowStyle(stacked), pressed && styles.pressed]}
      >
        <View style={styles.leading}>
          <View style={styles.tile}>
            <Text variant="eyebrow" color={colors.clayText} maxFontSizeMultiplier={1.3}>
              {row.weekday.toUpperCase()}
            </Text>
            <Text variant="heading" maxFontSizeMultiplier={1.3}>
              {row.day}
            </Text>
          </View>
          {stacked && row.cover ? <CoverThumb cover={row.cover} /> : null}
        </View>
        <View style={styles.text}>
          <Text variant="bodyStrong">{row.title}</Text>
          {detail ? (
            <Text variant="callout" color={colors.muted}>
              {where}
              {where && row.serving ? " · " : ""}
              {row.serving ? (
                <Text variant="callout" color={colors.marigoldText} style={styles.serving}>
                  You’re serving
                </Text>
              ) : null}
            </Text>
          ) : null}
        </View>
        {!stacked && row.cover ? <CoverThumb cover={row.cover} /> : null}
      </Pressable>
      {reply ? (
        <>
          <SpotFacts spots={reply.spots} />
          <ReplyButtons
            status={reply.status}
            saving={saving}
            off={reply.off}
            onChoose={(status) => onReply(reply, status)}
            testID={`home-reply-${reply.eventId}`}
          />
          <AnswerPlace lines={reply.place} />
        </>
      ) : null}
    </Card>
  );
}

/** This week's dates, each with its reply buttons where the event asks, then the week's birthdays and anniversaries. */
export function WeekRows({
  rows,
  celebrations,
  savingReplies,
  onOpen,
  onReply,
}: {
  rows: WeekRow[];
  celebrations: CelebrationRow[];
  /** The replyId() of each reply being saved. */
  savingReplies: ReadonlySet<string>;
  onOpen: (open: HomeOpen) => void;
  onReply: (reply: WeekReply, status: RsvpStatus) => void;
}) {
  return (
    <>
      {rows.map((row) => (
        <WeekRowCard
          key={row.key}
          row={row}
          saving={!!row.reply && savingReplies.has(replyId(row.reply))}
          onOpen={onOpen}
          onReply={onReply}
        />
      ))}
      {celebrations.length > 0 ? (
        <RowGroup>
          {celebrations.map((row) => (
            <Row
              key={row.kind}
              icon={row.kind === "birthday" ? "birthday" : "heart"}
              label={row.title}
              detail={row.names}
              accessibilityHint="Opens the Directory"
              onPress={() => onOpen(row.open)}
              testID={`home-${row.kind}`}
            />
          ))}
        </RowGroup>
      ) : null}
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { gap: space.md, minHeight: MIN_TARGET },
    pressed: { opacity: 0.7 },
    leading: { flexDirection: "row", alignItems: "center", gap: space.md },
    tile: {
      minWidth: 52,
      paddingVertical: space.xs,
      borderRadius: radius.sm,
      backgroundColor: colors.panel,
      alignItems: "center",
    },
    text: { ...adaptiveText, gap: 2 },
    serving: { fontFamily: fonts.semibold },
  }),
);
