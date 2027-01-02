import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, View, type HostInstance } from "react-native";

import type { LocationSuggestion } from "@/data/eventLocations";
import { backend } from "@/services";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 250;
/** Longer than the form takes to scroll the field into place, so the list is measured where it rests. */
const SETTLE_MS = 400;
/** Below one row and the credit, a bound would hide the list; the form scrolls instead. */
const LEAST_ROOM = 96;

/**
 * The Location field of an event, with address suggestions under it on an
 * iPhone. The typed text is always the value, so "Room 242" saves as written
 * and the field works the same when the suggestions can't be had; they only
 * ever add to it.
 */
export function LocationField({
  value,
  onChangeText,
  editable = true,
  onOpen,
  page,
}: {
  value: string;
  onChangeText: (text: string) => void;
  editable?: boolean;
  /** The list opened: `top` is the field's place in its parent, for the form to scroll the list clear of the keyboard. */
  onOpen?: (top: number) => void;
  /** The scrolling page the field is on, which reaches the bottom of the screen: the list is kept above the keyboard on it. */
  page?: RefObject<HostInstance | null>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const suggests = Platform.OS === "ios";
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestEdit = useRef(0);
  const latestRequest = useRef(0);
  // One id groups a host's typing and their choice into one billed session.
  const session = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (debounce.current) clearTimeout(debounce.current);
      latestEdit.current += 1;
      latestRequest.current += 1;
    },
    [],
  );

  // Also drops any request still on its way, so a late answer can't reopen the list.
  const close = () => {
    if (debounce.current) clearTimeout(debounce.current);
    latestRequest.current += 1;
    setSuggestions([]);
  };

  const fetchSuggestions = async (input: string, request: number) => {
    let found: LocationSuggestion[] = [];
    try {
      session.current ??= randomUUID();
      found = await backend.suggestLocations(input, session.current);
    } catch {
      // The field is a plain text field without them.
    }
    if (request === latestRequest.current) setSuggestions(found);
  };

  const handleType = (next: string) => {
    onChangeText(next);
    latestEdit.current += 1;
    if (debounce.current) clearTimeout(debounce.current);
    const request = ++latestRequest.current;
    if (next.trim().length < MIN_QUERY_LENGTH) {
      close();
      return;
    }
    debounce.current = setTimeout(() => void fetchSuggestions(next, request), DEBOUNCE_MS);
  };

  const pick = async (suggestion: LocationSuggestion) => {
    const edit = ++latestEdit.current;
    const asked = session.current ?? randomUUID();
    session.current = null;
    close();
    onChangeText(suggestion.text);
    try {
      const address = await backend.locationAddress(suggestion.id, asked);
      if (address && edit === latestEdit.current) onChangeText(address);
    } catch {
      // The suggestion's own text is already in the field, and it is a usable address.
    }
  };

  const open = suggests && editable && suggestions.length > 0;
  const top = useRef(0);
  const opened = useRef(onOpen);
  useEffect(() => {
    opened.current = onOpen;
  });
  useEffect(() => {
    if (open) opened.current?.(top.current);
  }, [open]);

  // The list never runs under the keyboard: past the room above it, the rows scroll and the credit stays in view.
  const list = useRef<HostInstance>(null);
  const [room, setRoom] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    // A sheet measures from its own top and the keyboard from the screen's, so the keyboard's edge is found from the page's foot.
    const fit = () =>
      page?.current?.measureInWindow((_x, pageTop, _width, pageHeight) =>
        list.current?.measureInWindow((_listX, listTop) => {
          const keyboard = Keyboard.metrics();
          const above =
            keyboard && keyboard.height > 0 ? Math.floor(pageTop + pageHeight - keyboard.height - listTop - space.sm) : null;
          setRoom(above !== null && above >= LEAST_ROOM ? above : null);
        }),
      );
    const settled = setTimeout(fit, SETTLE_MS);
    const shown = Keyboard.addListener("keyboardDidShow", fit);
    return () => {
      clearTimeout(settled);
      shown.remove();
    };
  }, [open, page]);

  // One tree with and without the list: a field that moved in the tree would be mounted again and lose the keyboard.
  return (
    <View style={styles.wrap} onLayout={(event) => (top.current = event.nativeEvent.layout.y)}>
      <Field
        label="Location"
        value={value}
        onChangeText={suggests ? handleType : onChangeText}
        onBlur={suggests ? close : undefined}
        editable={editable}
        textContentType="fullStreetAddress"
        testID="event-location"
      />
      {open ? (
        <View
          ref={list}
          style={[styles.list, room !== null && { maxHeight: room }]}
          accessibilityLabel="Suggested addresses"
          testID="location-suggestions"
        >
          <ScrollView style={styles.rows} bounces={false} keyboardShouldPersistTaps="handled">
            {suggestions.map((suggestion, index) => (
              <Pressable
                key={`${suggestion.id}-${index}`}
                accessibilityRole="button"
                onPress={() => void pick(suggestion)}
                style={({ pressed }) => [styles.row, index > 0 && styles.divided, pressed && styles.pressed]}
                testID="location-suggestion"
              >
                <Text variant="body">{suggestion.main}</Text>
                {suggestion.secondary ? (
                  <Text variant="caption" color={colors.muted}>
                    {suggestion.secondary}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </ScrollView>
          {/* Google's terms require this wherever its suggestions appear without its map. */}
          <Text variant="caption" color={colors.muted} style={styles.credit} testID="location-credit">
            Google Maps
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    wrap: { gap: space.xs },
    list: {
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      overflow: "hidden",
    },
    rows: { flexGrow: 0, flexShrink: 1 },
    row: { minHeight: 48, justifyContent: "center", paddingHorizontal: space.md, paddingVertical: space.sm },
    divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.panel },
    credit: {
      textAlign: "right",
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
  }),
);
