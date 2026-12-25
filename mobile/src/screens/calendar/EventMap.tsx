import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { PixelRatio, Platform, Pressable, StyleSheet, View } from "react-native";

import { backend } from "@/services";
import { colors, radius, space } from "@/theme/tokens";

export const MAP_HEIGHT = 140;

/**
 * A picture of the map at an event's location, on an iPhone, drawn only once
 * it arrives. Text that is not a real address, no network and a server
 * without event locations set up all render nothing, with no frame held open.
 */
export function EventMap({ location, onPress }: { location: string; onPress: () => void }) {
  const [width, setWidth] = useState(0);
  const [picture, setPicture] = useState<{ location: string; uri: string } | null>(null);

  useEffect(() => {
    if (Platform.OS !== "ios" || width < 100) return;
    let live = true;
    const scale = Math.min(3, Math.max(1, Math.round(PixelRatio.get())));
    (async () => {
      try {
        const map = await backend.locationMap(location, { width, height: MAP_HEIGHT, scale });
        if (live && map) setPicture({ location, uri: `data:image/png;base64,${map}` });
      } catch {
        // No map is the same as no address found.
      }
    })();
    return () => {
      live = false;
    };
  }, [location, width]);

  if (Platform.OS !== "ios") return null;
  const shown = picture?.location === location ? picture : null;

  return (
    // Zero points high until the picture arrives, so the card looks as it does with no map.
    <View onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))} style={styles.measure} testID="event-map-measure">
      {shown ? (
        // The location text and Directions already say this, so VoiceOver skips the picture.
        <Pressable
          onPress={onPress}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.frame}
          testID="event-map"
        >
          <Image source={{ uri: shown.uri }} contentFit="cover" style={styles.picture} accessible={false} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  measure: { alignSelf: "stretch" },
  frame: {
    width: "100%",
    height: MAP_HEIGHT,
    marginTop: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
    overflow: "hidden",
  },
  picture: { width: "100%", height: "100%" },
});
