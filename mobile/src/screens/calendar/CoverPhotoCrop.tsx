import { Image } from "expo-image";
import { useContext, useState } from "react";
import { Modal, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from "react-native-gesture-handler";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { logError } from "@/log";
import { cropToJpeg, type CroppedPhoto, type PickedPhoto } from "@/screens/pickPhoto";
import { COVER_EDGE, COVER_UPLOAD_FAILED, SHAPE_CHOICES, SHAPE_LABEL, SHAPE_RATIO, startingShape, type CoverShape } from "@/shared/coverPhoto";
import { clampToFrame, coverScale, INITIAL_CROP, MAX_ZOOM, outputSize, sourceArea, zoomInFrame, type CropState, type Frame } from "@/shared/photoCrop";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

import { curly } from "./curly";

// Both fit a window 320 points wide, and Card one that is 390 points high, a phone on its side.
const FRAMES: Record<CoverShape, Frame> = {
  wide: { width: 288, height: 288 / SHAPE_RATIO.wide },
  card: { width: 336 * SHAPE_RATIO.card, height: 336 },
};
/** The most the event-images bucket takes. */
const MAX_BYTES = 1024 * 1024;
const MOVE_STEP = 32;
const ZOOM_STEP = 0.25;
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/** What VoiceOver offers in place of a drag; each moves the photo the way it says. */
const MOVES: Record<string, { label: string; x: number; y: number }> = {
  left: { label: "Move left", x: -MOVE_STEP, y: 0 },
  right: { label: "Move right", x: MOVE_STEP, y: 0 },
  up: { label: "Move up", x: 0, y: -MOVE_STEP },
  down: { label: "Move down", x: 0, y: MOVE_STEP },
};

/** The crop step for a picked cover photo, starting on the shape closer to it. Nothing is uploaded here. */
export function CoverPhotoCrop({
  photo,
  onSave,
  onClose,
}: {
  photo: PickedPhoto;
  onSave: (cropped: CroppedPhoto, shape: CoverShape) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  // Read without the hook, which throws where no provider is above.
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [shape, setShape] = useState<CoverShape>(() => startingShape(photo.width, photo.height));
  const [crop, setCrop] = useState<CropState>(INITIAL_CROP);
  const [saving, setSaving] = useState(false);
  // A new object for each failure, so the same words are read out again.
  const [failed, setFailed] = useState<object | null>(null);
  useReadOutOnAndroid(failed && curly(COVER_UPLOAD_FAILED), failed);
  const { width: w, height: h } = photo;
  const frame = FRAMES[shape];

  const move = (dx: number, dy: number) => setCrop((from) => clampToFrame(frame, { ...from, x: from.x + dx, y: from.y + dy }, w, h));
  const zoomBy = (change: (zoom: number) => number) => setCrop((from) => zoomInFrame(frame, from, change(from.zoom), w, h));

  // On the JS thread, since the crop's rules are shared with the web app and can't run on the UI thread.
  const pan = usePanGesture({ runOnJS: true, enabled: !saving, minDistance: 1, onUpdate: (e) => move(e.changeX, e.changeY) });
  const pinch = usePinchGesture({ runOnJS: true, enabled: !saving, onUpdate: (e) => zoomBy((zoom) => zoom * e.scaleChange) });
  const gesture = useSimultaneousGestures(pan, pinch);

  async function save() {
    setSaving(true);
    setFailed(null);
    try {
      const area = sourceArea(frame, w, h, crop);
      onSave(await cropToJpeg(photo, area, outputSize(area, COVER_EDGE), MAX_BYTES), shape);
    } catch (error) {
      logError("Cover photo crop failed", error, { route: "/g/[groupId]/calendar/[id]/edit", step: "crop_photo" });
      setFailed({});
      setSaving(false);
    }
  }

  const scale = coverScale(frame, w, h, crop.zoom);
  const shown = { width: w * scale, height: h * scale };
  const beside = windowWidth > windowHeight;
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      supportedOrientations={["portrait", "portrait-upside-down", "landscape"]}
      onRequestClose={() => {
        if (!saving) onClose();
      }}
    >
      <GestureHandlerRootView style={styles.fill}>
        <View
          accessibilityViewIsModal
          style={[
            styles.page,
            beside && styles.beside,
            {
              paddingTop: insets.top + space.md,
              paddingBottom: insets.bottom + space.md,
              paddingLeft: insets.left + space.lg,
              paddingRight: insets.right + space.lg,
            },
          ]}
          testID="cover-crop"
        >
          {/* Outside the scrolling part, where a drag on the photo would scroll the page. */}
          <GestureDetector gesture={gesture}>
            <View
              collapsable={false}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Photo position"
              accessibilityHint="Swipe up or down to zoom."
              accessibilityValue={{ text: `Zoom ${Math.round(crop.zoom * 100)}%` }}
              accessibilityActions={[
                { name: "increment" },
                { name: "decrement" },
                ...Object.entries(MOVES).map(([name, { label }]) => ({ name, label })),
              ]}
              onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                if (saving) return;
                const step = MOVES[actionName];
                if (step) move(step.x, step.y);
                else if (actionName === "increment") zoomBy((zoom) => Math.min(MAX_ZOOM, zoom + ZOOM_STEP));
                else if (actionName === "decrement") zoomBy((zoom) => zoom - ZOOM_STEP);
              }}
              style={[styles.frame, frame]}
              testID={`cover-crop-${shape}`}
            >
              <Image
                source={{ uri: photo.uri }}
                contentFit="fill"
                accessible={false}
                style={[
                  styles.photo,
                  shown,
                  { left: (frame.width - shown.width) / 2 + crop.x, top: (frame.height - shown.height) / 2 + crop.y },
                ]}
                testID="cover-crop-photo"
              />
            </View>
          </GestureDetector>
          <ScrollView style={styles.controls} contentContainerStyle={styles.controlsContent} alwaysBounceVertical={false}>
            <Text variant="heading">Crop photo</Text>
            <Text variant="callout" color={colors.subtle}>
              Drag the photo to move it. Pinch to zoom.
            </Text>
            <View style={styles.shape}>
              <Text variant="label" color={colors.subtle}>
                {SHAPE_LABEL}
              </Text>
              <Segmented
                options={SHAPE_CHOICES}
                value={shape}
                disabled={saving}
                onChange={(next) => {
                  if (next === shape) return;
                  setShape(next);
                  setCrop(INITIAL_CROP);
                }}
              />
            </View>
            {failed ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="cover-crop-failure">
                {curly(COVER_UPLOAD_FAILED)}
              </Text>
            ) : null}
            <Button label={saving ? "Saving…" : "Save photo"} busy={saving} onPress={() => void save()} testID="cover-crop-save" />
            <Button kind="plain" label="Cancel" disabled={saving} onPress={onClose} testID="cover-crop-cancel" />
          </ScrollView>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    page: { flex: 1, alignItems: "center", gap: space.lg, backgroundColor: colors.paper },
    beside: { flexDirection: "row", justifyContent: "center", gap: space.xl },
    frame: { overflow: "hidden", borderRadius: radius.md, backgroundColor: colors.panel },
    photo: { position: "absolute" },
    controls: { flexGrow: 0, flexShrink: 1, width: "100%", maxWidth: 420 },
    controlsContent: { gap: space.md },
    shape: { gap: space.xs },
  }),
);
