import { Icon } from "@/ui/Icon";
import { StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { PressableCard } from "@/ui/Card";
import { useWide } from "@/ui/ListDetail";
import { Text } from "@/ui/Text";

import { tileAge, type HomeOpen, type NewTile } from "./groupHome";

function Eyebrow({ text }: { text: string }) {
  const colors = useColors();
  return (
    <Text variant="eyebrow" color={colors.marigoldText}>
      {text.toUpperCase()}
    </Text>
  );
}

function Tile({ tile, zone, now, onOpen }: { tile: NewTile; zone: string; now: Date; onOpen: (open: HomeOpen) => void }) {
  const colors = useColors();
  const styles = useStyles();
  const wide = useWide();
  const age = tileAge(tile.at, zone, now);
  const open = () => onOpen(tile.open);
  const testID = `home-new-${tile.kind}`;

  switch (tile.kind) {
    case "lesson":
      return (
        <PressableCard onPress={open} accessibilityHint="Opens the lesson" testID={testID}>
          <AdaptiveRow style={styles.lesson}>
            <View style={styles.play}>
              <Icon name="play" size={24} tintColor={colors.clayText} />
            </View>
            <View style={styles.text}>
              <Eyebrow text="Lesson" />
              <Text variant="heading">{tile.title}</Text>
              {tile.detail ? (
                <Text variant="callout" color={colors.muted}>
                  {tile.detail}
                </Text>
              ) : null}
            </View>
          </AdaptiveRow>
        </PressableCard>
      );
    case "announcement":
      return (
        <PressableCard onPress={open} accessibilityHint="Opens the announcement" testID={testID}>
          <Eyebrow text={`Announcement · ${age}`} />
          <Text variant="heading">{tile.title}</Text>
          {/* The web shows the first lines only where the page is wide. */}
          {wide && tile.text ? (
            <Text variant="callout" color={colors.muted} numberOfLines={2}>
              {tile.text}
            </Text>
          ) : null}
        </PressableCard>
      );
    case "prayer":
      return (
        <PressableCard onPress={open} accessibilityHint="Opens Prayer" testID={testID}>
          <AdaptiveRow style={styles.answered}>
            <Icon name="checkCircleFilled" size={16} tintColor={colors.success} />
            <Eyebrow text={`Prayer answered · ${age}`} />
          </AdaptiveRow>
          <Text variant="heading" numberOfLines={2}>
            {tile.body}
          </Text>
          {tile.name ? (
            <Text variant="callout" color={colors.muted}>
              {tile.name}
            </Text>
          ) : null}
        </PressableCard>
      );
    case "joined":
      return (
        <PressableCard onPress={open} accessibilityHint="Opens the Directory" testID={testID}>
          <Eyebrow text={`New to the group · ${age}`} />
          <Text variant="heading">{`${tile.names} joined`}</Text>
        </PressableCard>
      );
  }
}

/** The newest things in the group: lessons, announcements, answered prayers and people who joined. */
export function NewTiles({
  tiles,
  zone,
  now,
  onOpen,
}: {
  tiles: NewTile[];
  zone: string;
  now: Date;
  onOpen: (open: HomeOpen) => void;
}) {
  return (
    <>
      {tiles.map((tile) => (
        <Tile key={tile.key} tile={tile} zone={zone} now={now} onOpen={onOpen} />
      ))}
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    lesson: { gap: space.md },
    play: {
      width: 64,
      height: 64,
      borderRadius: radius.sm,
      backgroundColor: colors.panel,
      alignItems: "center",
      justifyContent: "center",
    },
    text: { ...adaptiveText, gap: 2 },
    answered: { gap: space.xs },
  }),
);
