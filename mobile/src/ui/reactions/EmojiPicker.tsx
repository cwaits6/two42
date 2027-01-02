import { useContext, useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Text } from "@/ui/Text";

import { inTone, searchEmoji, SKIN_TONES, type EmojiCategory, type PickerEmoji, type SkinTone } from "./emojiList";
import { loadEmoji } from "./loadEmoji";

const GLYPH_SIZE = 28;
// Glyphs stop growing here so a row still holds several at the largest text sizes.
const GLYPH_MAX_SCALE = 1.5;
const GUTTER = space.lg;
const LIST_FAILED = "The emoji list couldn’t load.";

type Load = { status: "loading" } | { status: "failed" } | { status: "ready"; categories: EmojiCategory[] };

/**
 * Every emoji the phone can draw, by category, with search. A sheet over the
 * screen that opened it; it knows nothing of what is being reacted to.
 */
export function EmojiPicker({
  open,
  onClose,
  onSelect,
  skinTone,
  onSkinToneChange,
  load = loadEmoji,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (emoji: string) => void;
  /** Applied to every emoji that comes in skin tones. */
  skinTone: SkinTone;
  onSkinToneChange: (tone: SkinTone) => void;
  load?: () => Promise<EmojiCategory[]>;
}) {
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      accessibilityViewIsModal
    >
      {/* Mounted only while open, so the search and category start fresh each time. */}
      {open ? (
        <Sheet onClose={onClose} onSelect={onSelect} tone={skinTone} onTone={onSkinToneChange} load={load} />
      ) : null}
    </Modal>
  );
}

function Sheet({
  onClose,
  onSelect,
  tone,
  onTone,
  load,
}: {
  onClose: () => void;
  onSelect: (emoji: string) => void;
  tone: SkinTone;
  onTone: (tone: SkinTone) => void;
  load: () => Promise<EmojiCategory[]>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const window = useWindowDimensions();
  // Android shows the sheet full screen, under its bars and a display cutout. Read without the hook, which throws
  // where no provider is above.
  const insets = useContext(SafeAreaInsetsContext);
  const clear = Platform.OS === "android" && insets ? insets : null;
  // The sheet is narrower than the window on a wide screen, so the grid measures itself.
  const [measured, setMeasured] = useState<number | null>(null);
  const [state, setState] = useState<Load>({ status: "loading" });
  useReadOutOnAndroid(state.status === "failed" ? LIST_FAILED : null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    load().then(
      (categories) => {
        if (live) setState({ status: "ready", categories });
      },
      () => {
        if (live) setState({ status: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [load, attempt]);

  const categories = state.status === "ready" ? state.categories : null;
  const category = categories?.find((c) => c.key === chosen) ?? categories?.[0] ?? null;
  const searching = query.trim().length > 0;
  const shown = useMemo<PickerEmoji[]>(
    () =>
      (!categories ? [] : searching ? searchEmoji(categories, query) : (category?.emoji ?? [])).map((e) =>
        inTone(e, tone),
      ),
    [categories, category, searching, query, tone],
  );

  const cell = Math.max(MIN_TARGET + 4, Math.ceil(GLYPH_SIZE * Math.min(window.fontScale, GLYPH_MAX_SCALE)) + space.lg);
  const width = (measured ?? window.width) - GUTTER * 2;
  const columns = Math.max(1, Math.floor(width / cell));
  const size = Math.floor(width / columns);

  return (
    <View style={[styles.sheet, { paddingTop: clear?.top ?? 0 }, clear && { paddingLeft: clear.left, paddingRight: clear.right }]} testID="emoji-picker">
      <View style={styles.header}>
        <Text variant="heading" style={styles.title}>
          React with an emoji
        </Text>
        <Button kind="plain" label="Close" onPress={onClose} testID="emoji-close" />
      </View>
      <View style={styles.search}>
        <Field
          label="Search emoji"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="while-editing"
          testID="emoji-search"
        />
      </View>
      {categories ? (
        <View style={styles.tones} testID="emoji-skin-tones">
          {SKIN_TONES.map((choice) => (
            <Pressable
              key={choice.tone}
              accessibilityRole="button"
              accessibilityLabel={choice.name}
              accessibilityState={{ selected: choice.tone === tone }}
              onPress={() => onTone(choice.tone)}
              style={({ pressed }) => [styles.category, choice.tone === tone && styles.categoryOn, pressed && styles.dim]}
              testID={`emoji-skin-tone-${choice.tone}`}
            >
              <Text variant="body" maxFontSizeMultiplier={GLYPH_MAX_SCALE}>
                {choice.swatch}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {categories && !searching ? (
        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.categories}
          >
            {categories.map((c) => (
              <Pressable
                key={c.key}
                accessibilityRole="button"
                accessibilityLabel={c.name}
                accessibilityState={{ selected: c === category }}
                onPress={() => setChosen(c.key)}
                style={({ pressed }) => [styles.category, c === category && styles.categoryOn, pressed && styles.dim]}
                testID={`emoji-category-${c.key}`}
              >
                <Text variant="body" maxFontSizeMultiplier={GLYPH_MAX_SCALE}>
                  {c.icon}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {state.status === "loading" ? (
        <Text variant="body" color={colors.muted} style={styles.note}>
          Loading…
        </Text>
      ) : null}
      {state.status === "failed" ? (
        <View style={styles.note}>
          <Text variant="body" accessibilityRole="alert">
            {LIST_FAILED}
          </Text>
          <Button
            kind="secondary"
            label="Try again"
            onPress={() => {
              setState({ status: "loading" });
              setAttempt((n) => n + 1);
            }}
          />
        </View>
      ) : null}
      {categories ? (
        <View style={styles.grid} onLayout={(event) => setMeasured(event.nativeEvent.layout.width)}>
          <FlatList
            // A list can't change its column count in place.
            key={`${columns}-${searching ? "search" : category?.key}`}
            data={shown}
            numColumns={columns}
            keyExtractor={(item) => item.emoji}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            // Counted in rows, not cells.
            initialNumToRender={10}
            getItemLayout={(_, index) => ({ length: size, offset: size * index, index })}
            contentContainerStyle={[styles.cells, clear && { paddingBottom: space.xxl + clear.bottom }]}
            ListHeaderComponent={
              <Text variant="label" color={colors.subtle} accessibilityRole="header" style={styles.heading}>
                {searching ? "Search results" : (category?.name ?? "")}
              </Text>
            }
            ListEmptyComponent={
              <Text variant="body" color={colors.muted}>
                No emoji found.
              </Text>
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.name}
                onPress={() => onSelect(item.emoji)}
                style={({ pressed }) => [styles.cell, { width: size, height: size }, pressed && styles.pressed]}
                testID={`emoji-${item.emoji}`}
              >
                <Text variant="body" maxFontSizeMultiplier={GLYPH_MAX_SCALE} style={styles.glyph}>
                  {item.emoji}
                </Text>
              </Pressable>
            )}
          />
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: colors.paper },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.md,
      paddingHorizontal: GUTTER,
      paddingTop: space.md,
    },
    title: { flexShrink: 1 },
    search: { paddingHorizontal: GUTTER, paddingBottom: space.sm },
    categories: { gap: space.xs, paddingHorizontal: GUTTER, paddingBottom: space.sm },
    tones: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: space.xs,
      paddingHorizontal: GUTTER,
      paddingBottom: space.sm,
    },
    category: {
      minHeight: MIN_TARGET,
      minWidth: MIN_TARGET,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: "transparent",
    },
    categoryOn: { borderColor: colors.clay, backgroundColor: colors.clayTint },
    dim: { opacity: 0.6 },
    note: { gap: space.md, paddingHorizontal: GUTTER, paddingVertical: space.lg, alignItems: "flex-start" },
    grid: { flex: 1 },
    cells: { paddingHorizontal: GUTTER, paddingBottom: space.xxl },
    heading: { paddingVertical: space.sm },
    cell: { minHeight: MIN_TARGET, minWidth: MIN_TARGET, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
    pressed: { backgroundColor: colors.clayTint },
    glyph: { fontSize: GLYPH_SIZE, lineHeight: GLYPH_SIZE + 6 },
  }),
);
