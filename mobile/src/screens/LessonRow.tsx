import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import type { LessonItem } from "./lessonLibrary";

/** One lesson in a list: its title, description and meta line. The whole row opens the lesson. */
export function LessonRow({
  lesson,
  selected,
  onPress,
}: {
  lesson: LessonItem;
  selected?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={lesson.meta ? `${lesson.title}, ${lesson.meta}` : lesson.title}
      accessibilityHint="Opens the lesson"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, (pressed || selected) && styles.pressed]}
    >
      <View style={styles.text}>
        <Text variant="bodyStrong">{lesson.title}</Text>
        {lesson.description ? (
          <Text variant="callout" color={colors.subtle} numberOfLines={2}>
            {lesson.description}
          </Text>
        ) : null}
        {lesson.meta ? (
          <Text variant="caption" color={colors.muted}>
            {lesson.meta}
          </Text>
        ) : null}
      </View>
      <Icon name="playCircle" size={24} tintColor={colors.clayText} />
    </Pressable>
  );
}

/** Lessons on one card, each opening its own page. */
export function LessonRows({
  lessons,
  selected,
  onOpen,
}: {
  lessons: LessonItem[];
  selected?: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <RowGroup>
      {lessons.map((lesson) => (
        <LessonRow key={lesson.id} lesson={lesson} selected={lesson.id === selected} onPress={() => onOpen(lesson.id)} />
      ))}
    </RowGroup>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TARGET + 8,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    pressed: { backgroundColor: colors.panel },
    text: { flexGrow: 1, flexShrink: 1, gap: 2 },
  }),
);
