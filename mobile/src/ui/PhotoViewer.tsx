import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useContext, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  useCompetingGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { usePhotoLink } from "@/data/photoLinks";
import { MIN_TARGET, space } from "@/theme/tokens";
import { viewer } from "@/theme/viewer";

import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";
import {
  MIN_SCALE,
  clampScale,
  clampTranslation,
  doubleTapScale,
  dragOpacity,
  fittedSize,
  shouldDismiss,
  translationAbout,
} from "./photoZoom";

export type ViewerPhoto = (
  | {
      /** The stored value from the row; the viewer signs it the way every other photo is signed. */
      stored: string;
      link?: undefined;
    }
  | {
      /** A signed link of its own, for a photo the phone must not keep: it is shown without caching. */
      link: string;
      stored?: undefined;
    }
) & {
  /** What the photo shows, read by VoiceOver, e.g. "Photo of Henry Mockingham". VoiceOver skips a photo without one. */
  label?: string | null;
};

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/** One photo that zooms with a pinch or a double tap, moves while zoomed, and closes on a drag down. */
function ZoomablePhoto({ photo, onDismiss }: { photo: ViewerPhoto; onDismiss: () => void }) {
  const signed = usePhotoLink(photo.stored);
  const link = photo.link ?? signed;
  // A photo with its own link is downloaded again on every opening, so that can take a while or fail.
  const [download, setDownload] = useState<"waiting" | "done" | "failed">(photo.link ? "waiting" : "done");
  const { width, height } = useWindowDimensions();
  const scale = useSharedValue(MIN_SCALE);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const pinching = useSharedValue(false);
  // The photo's own size, from its load; 0 until then, when it is taken to fill the frame.
  const natural = useSharedValue({ width: 0, height: 0 });

  // The limits come from the photo as fitted, since a photo with another shape than the frame leaves bands.
  const clampX = (translation: number, to: number) => {
    "worklet";
    const fitted = fittedSize(natural.get().width, natural.get().height, width, height);
    return clampTranslation(translation, to, fitted.width, width);
  };
  const clampY = (translation: number, to: number) => {
    "worklet";
    const fitted = fittedSize(natural.get().width, natural.get().height, width, height);
    return clampTranslation(translation, to, fitted.height, height);
  };

  // A turned device changes the limits, and a photo placed for the old frame can sit outside the new one.
  useEffect(() => {
    x.set(clampX(x.get(), scale.get()));
    y.set(clampY(y.get(), scale.get()));
  });

  const pinch = usePinchGesture({
    onActivate: () => {
      pinching.set(true);
    },
    onUpdate: (e) => {
      const from = scale.get();
      const to = clampScale(from * e.scaleChange);
      x.set(clampX(translationAbout(e.focalX - width / 2, x.get(), from, to), to));
      y.set(clampY(translationAbout(e.focalY - height / 2, y.get(), from, to), to));
      scale.set(to);
    },
    onFinalize: () => {
      pinching.set(false);
      if (scale.get() <= MIN_SCALE) {
        x.set(withTiming(0));
        y.set(withTiming(0));
      }
    },
  });

  // Moves by each event's change, not the total, so the fingers of a pinch that began mid-drag don't make the photo jump.
  const pan = usePanGesture({
    maxPointers: 2,
    onUpdate: (e) => {
      if (pinching.get()) return;
      if (scale.get() > MIN_SCALE) {
        x.set(clampX(x.get() + e.changeX, scale.get()));
        y.set(clampY(y.get() + e.changeY, scale.get()));
      } else {
        y.set(y.get() + e.changeY);
      }
    },
    onDeactivate: (e) => {
      if (scale.get() > MIN_SCALE) return;
      if (!e.canceled && shouldDismiss(y.get(), e.velocityY)) scheduleOnRN(onDismiss);
      else y.set(withSpring(0));
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    // Nothing here answers a single tap, so a slow second tap can count; the default of 200 misses unhurried taps.
    maxDelay: 500,
    onActivate: (e) => {
      const from = scale.get();
      const to = doubleTapScale(from);
      scale.set(withTiming(to));
      x.set(withTiming(clampX(translationAbout(e.x - width / 2, x.get(), from, to), to)));
      y.set(withTiming(clampY(translationAbout(e.y - height / 2, y.get(), from, to), to)));
    },
  });

  const moving = useSimultaneousGestures(pinch, pan);
  const gesture = useCompetingGestures(doubleTap, moving);

  const backdrop = useAnimatedStyle(() => ({ opacity: scale.get() > MIN_SCALE ? 1 : dragOpacity(y.get()) }));
  const placed = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdrop]} />
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={StyleSheet.absoluteFill} testID="photo-viewer-frame">
          <Animated.View style={[StyleSheet.absoluteFill, placed]}>
            {link && download !== "failed" ? (
              <Image
                testID="photo-viewer-photo"
                source={{ uri: link }}
                recyclingKey={photo.stored ?? photo.link}
                cachePolicy={photo.link ? "none" : undefined}
                contentFit="contain"
                onLoad={(e) => {
                  natural.set({ width: e.source.width, height: e.source.height });
                  setDownload("done");
                }}
                onError={photo.link ? () => setDownload("failed") : undefined}
                accessible={!!photo.label}
                accessibilityElementsHidden={!photo.label}
                importantForAccessibility={photo.label ? "yes" : "no-hide-descendants"}
                accessibilityRole="image"
                accessibilityLabel={photo.label ?? undefined}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {download === "failed" ? (
              <View style={[StyleSheet.absoluteFill, styles.center]}>
                <Text variant="body" color={viewer.onBackdrop} accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.failed}>
                  This photo isn&apos;t available.
                </Text>
              </View>
            ) : !link || download === "waiting" ? (
              <View style={[StyleSheet.absoluteFill, styles.center]}>
                <ActivityIndicator color={viewer.onBackdrop} accessibilityLabel="Loading photo" />
              </View>
            ) : null}
          </Animated.View>
        </View>
      </GestureDetector>
    </>
  );
}

function Control({
  icon,
  label,
  onPress,
  disabled,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.control, (pressed || disabled) && styles.dim]}
    >
      <Icon name={icon} size={20} tintColor={viewer.onBackdrop} />
    </Pressable>
  );
}

function Viewer({ photos, startIndex, onClose }: { photos: ViewerPhoto[]; startIndex: number; onClose: () => void }) {
  // Read without the hook, which throws where no provider is above; the buttons then sit at the edge.
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS;
  const last = photos.length - 1;
  const [at, setIndex] = useState(Math.max(startIndex, 0));
  // Bounded on every render, since the list can get shorter while the viewer is open.
  const index = Math.min(at, last);
  return (
    <GestureHandlerRootView style={styles.fill}>
      <View style={styles.fill} accessibilityViewIsModal onAccessibilityEscape={onClose} testID="photo-viewer">
        <StatusBar style="light" />
        {/* Keyed so each photo starts at rest, not at the last one's zoom, also when another takes its place in the list. */}
        <ZoomablePhoto key={`${index}:${photos[index].stored ?? photos[index].link}`} photo={photos[index]} onDismiss={onClose} />
        <View style={[styles.top, { top: insets.top + space.sm, right: insets.right + space.lg }]}>
          <Control icon="close" label="Close" onPress={onClose} testID="photo-viewer-close" />
        </View>
        {photos.length > 1 ? (
          <View style={[styles.steps, { bottom: insets.bottom + space.lg }]}>
            <Control
              icon="chevronLeft"
              label="Previous photo"
              disabled={index === 0}
              onPress={() => setIndex(index - 1)}
              testID="photo-viewer-previous"
            />
            <Control
              icon="chevronRight"
              label="Next photo"
              disabled={index === last}
              onPress={() => setIndex(index + 1)}
              testID="photo-viewer-next"
            />
          </View>
        ) : null}
      </View>
    </GestureHandlerRootView>
  );
}

/**
 * Photos full screen on black, one at a time: pinch or double tap to zoom, swipe down or Close to
 * dismiss. Takes a list and a start index so a set of photos can share it.
 */
export function PhotoViewer({
  photos,
  startIndex = 0,
  visible,
  onClose,
}: {
  photos: ViewerPhoto[];
  startIndex?: number;
  visible: boolean;
  onClose: () => void;
}) {
  const open = visible && photos.length > 0;
  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={["portrait", "portrait-upside-down", "landscape"]}
      onRequestClose={onClose}
    >
      {/* Mounted only while open, so every opening starts at rest. */}
      {open ? <Viewer photos={photos} startIndex={startIndex} onClose={onClose} /> : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: viewer.backdrop },
  center: { alignItems: "center", justifyContent: "center" },
  failed: { textAlign: "center", paddingHorizontal: space.xl },
  top: { position: "absolute" },
  steps: { position: "absolute", left: 0, right: 0, flexDirection: "row", justifyContent: "center", gap: space.xl },
  control: {
    width: MIN_TARGET,
    height: MIN_TARGET,
    borderRadius: MIN_TARGET / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: viewer.control,
  },
  dim: { opacity: 0.5 },
});
