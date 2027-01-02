import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { usePhotoLinkState } from "@/data/photoLinks";
import { SHAPE_RATIO, VIEW_COVER, type Cover } from "@/shared/coverPhoto";
import { themedStyles } from "@/theme/themedStyles";
import { radius } from "@/theme/tokens";
import { PhotoViewer } from "@/ui/PhotoViewer";

/** Wider than any phone held upright, so a Card photo is only held back on an iPad, where it would fill the screen. */
const CARD_MAX_WIDTH = 440;

/**
 * The cover photo at the top of the event's page, whole. The button lies over the photo and not around it, which
 * would hide the photo's description from VoiceOver. Shows nothing when the photo can't be shown.
 */
export function CoverPhoto({ cover }: { cover: Cover }) {
  const styles = useStyles();
  const link = usePhotoLinkState(cover.url);
  const [failed, setFailed] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  if (link === null || (link && failed === link)) {
    // Ends the viewing, or the photo's return would open the viewer with no press.
    if (viewing) setViewing(false);
    return null;
  }
  return (
    <View style={[styles.frame, { aspectRatio: SHAPE_RATIO[cover.shape] }, cover.shape === "card" && styles.card]} testID="cover-photo">
      {link ? (
        <>
          <Image
            source={{ uri: link }}
            recyclingKey={cover.url}
            contentFit="contain"
            accessible={!!cover.description}
            accessibilityElementsHidden={!cover.description}
            importantForAccessibility={cover.description ? "yes" : "no-hide-descendants"}
            accessibilityRole="image"
            accessibilityLabel={cover.description ?? undefined}
            onError={() => setFailed(link)}
            style={StyleSheet.absoluteFill}
            testID="cover-photo-image"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={VIEW_COVER}
            onPress={() => setViewing(true)}
            style={StyleSheet.absoluteFill}
            testID="cover-photo-view"
          />
        </>
      ) : null}
      <PhotoViewer photos={[{ stored: cover.url, label: cover.description }]} visible={viewing} onClose={() => setViewing(false)} />
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    frame: { width: "100%", borderRadius: radius.md, overflow: "hidden", backgroundColor: colors.panel },
    card: { maxWidth: CARD_MAX_WIDTH, alignSelf: "center" },
  }),
);
