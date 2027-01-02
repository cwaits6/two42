import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";

import { usePhotoLinkState } from "@/data/photoLinks";
import { SHAPE_RATIO, type Cover } from "@/shared/coverPhoto";
import { themedStyles } from "@/theme/themedStyles";

/** Below the two lines of text on every row that shows it, so a row is as tall with a photo as without one. */
export const THUMB_HEIGHT = 44;

/**
 * The small cover photo on an event's row: Wide as a square from its middle, Card whole in its own shape. The row
 * is one control, so its description goes in the row's own label.
 */
export function CoverThumb({ cover }: { cover: Cover }) {
  const styles = useStyles();
  const link = usePhotoLinkState(cover.url);
  if (link === null) return null;
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.thumb, { width: cover.shape === "wide" ? THUMB_HEIGHT : THUMB_HEIGHT * SHAPE_RATIO.card }]}
      testID={`cover-thumb-${cover.shape}`}
    >
      {link ? <Image source={{ uri: link }} recyclingKey={cover.url} contentFit="cover" accessible={false} style={StyleSheet.absoluteFill} /> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    thumb: { height: THUMB_HEIGHT, flexShrink: 0, borderRadius: 8, overflow: "hidden", backgroundColor: colors.panel },
  }),
);
