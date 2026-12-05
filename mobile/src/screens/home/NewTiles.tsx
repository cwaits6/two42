import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";

import { colors, radius, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { PressableCard } from "@/ui/Card";
import { useWide } from "@/ui/ListDetail";
import { Text } from "@/ui/Text";

import { tileAge, type HomeOpen, type NewTile } from "./groupHome";

function Eyebrow({ text }: { text: string }) {
  return (
    <Text variant="eyebrow" color={colors.marigoldText}>
      {text.toUpperCase()}
    </Text>
  );
}

function Tile({ tile, zone, now, onOpen }: { tile: NewTile; zone: string; now: Date; onOpen: (open: HomeOpen) => void }) {
  const wide = useWide();
  const age = tileAge(tile.at, zone, now);
  const open = () => onOpen(tile.open);
  const testID = `home-new-${tile.kind}`;

  switch (tile.kind) {
    case "lesson":
      return (
        <PressableCard onPress={open} accessibilityHint="Opens the lesson on the web" testID={testID}>
          <AdaptiveRow style={styles.lesson}>
            <View style={styles.play}>
              <SymbolView name="play.fill" size={24} tintColor={colors.clayText} />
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
            <SymbolView name="checkmark.circle.fill" size={16} tintColor={colors.success} />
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

const styles = StyleSheet.create({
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
});
