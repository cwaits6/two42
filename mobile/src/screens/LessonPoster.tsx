import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { thumbnailFailed } from "@/shared/lessons";
import { colors, radius } from "@/theme/tokens";

const PLAY = 56;

/**
 * The lesson's picture with a play mark over it, or a book when there is no
 * picture or YouTube has none to show. Pressing it does what the button beside
 * it does, so it is left out of the accessibility tree.
 */
export function LessonPoster({ thumbnail, onPress }: { thumbnail: string | null; onPress: () => void }) {
  // Keyed by source so a different picture gets its own attempt.
  const [failed, setFailed] = useState<string | null>(null);
  const shown = thumbnail && failed !== thumbnail ? thumbnail : null;
  return (
    <Pressable
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      onPress={onPress}
      style={styles.poster}
      testID="lesson-poster"
    >
      {shown ? (
        <Image
          testID="lesson-thumbnail"
          source={{ uri: shown }}
          recyclingKey={shown}
          contentFit="cover"
          accessible={false}
          onLoad={({ source }) => {
            if (thumbnailFailed({ naturalWidth: source.width, naturalHeight: source.height })) setFailed(shown);
          }}
          onError={() => setFailed(shown)}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <SymbolView name="book" size={40} tintColor={colors.clayText} style={styles.book} />
      )}
      <View style={styles.play}>
        <SymbolView name="play.fill" size={24} tintColor={colors.white} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  poster: {
    aspectRatio: 16 / 9,
    width: "100%",
    borderRadius: radius.md,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: colors.clayTint,
    alignItems: "center",
    justifyContent: "center",
  },
  // Clear of the play mark, which sits in the middle.
  book: { position: "absolute", top: "12%" },
  play: {
    width: PLAY,
    height: PLAY,
    borderRadius: PLAY / 2,
    backgroundColor: colors.clay,
    alignItems: "center",
    justifyContent: "center",
  },
});
