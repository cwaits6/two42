import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Icon } from "@/ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import type { SearchBarCommands } from "react-native-screens";

import { useMember, useViewer } from "@/member/MemberContext";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { US_TIME_ZONES, type TimeZoneOption } from "@/shared/timeZones";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { KeyboardSpace } from "@/ui/KeyboardSpace";
import { Empty } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { showDialog } from "./dialog";
import { filterTimeZones, timeZoneOptions } from "./timeZoneOptions";
import { useHoldBack } from "./useHoldBack";
import { useSearchColors } from "./useSearchColors";

function ZoneRow({ option, chosen, disabled, onPress }: { option: TimeZoneOption; chosen: boolean; disabled: boolean; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={option.label}
      accessibilityState={{ selected: chosen, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`time-zone-${option.value}`}
    >
      <Text variant="body" style={styles.label}>
        {option.label}
      </Text>
      {chosen ? <Icon name="check" size={18} tintColor={colors.clayText} /> : null}
    </Pressable>
  );
}

function Picker() {
  const styles = useStyles();
  const viewer = useViewer();
  const { reload: reloadMember } = useMember();
  const searchColors = useSearchColors();
  const router = useRouter();
  const { current } = useLocalSearchParams<{ current?: string }>();
  const zone = current || viewer.timeZone;
  const options = useMemo(() => timeZoneOptions(zone), [zone]);
  const [query, setQuery] = useState("");
  // The native field keeps its text unless told; "Clear search" clears both.
  const searchBar = useRef<SearchBarCommands>(null);
  const clearSearch = () => {
    searchBar.current?.clearText();
    setQuery("");
  };
  const [saving, setSaving] = useState<string | null>(null);
  useHoldBack(saving !== null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const shown = filterTimeZones(options, query);
  const usCount = shown.filter((o) => US_TIME_ZONES.includes(o.value)).length;

  async function choose(next: string) {
    if (next === zone) {
      router.back();
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(next);
    const result = await backend.saveTimeZone(viewer, next).catch(() => ({ ok: false as const, message: failureMessage("save the time zone") }));
    inFlight.current = false;
    // Event times read the zone off the viewer, so it is read again even when this page has closed.
    if (result.ok) reloadMember();
    // Gone already: going back again would close the page under it.
    if (!mounted.current) return;
    setSaving(null);
    if (!result.ok) {
      showDialog(result.message);
      return;
    }
    router.back();
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: "Time zone",
          // A save finishing goes back, so leaving first would close Church settings too.
          gestureEnabled: saving === null,
          headerBackVisible: saving === null,
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "City or region",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
            ref: searchBar,
          },
        }}
      />
      <KeyboardSpace>
        <FlatList
          style={styles.page}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          data={shown}
          keyExtractor={(option) => option.value}
          initialNumToRender={20}
          ListEmptyComponent={<Empty message="No time zones match that search." action={{ label: "Clear search", onPress: clearSearch }} />}
          renderItem={({ item, index }) => (
            <View>
              {index === 0 && usCount > 0 ? <Heading title="United States" /> : null}
              {index === usCount ? <Heading title="Other time zones" /> : null}
              <ZoneRow option={item} chosen={(saving ?? zone) === item.value} disabled={saving !== null} onPress={() => void choose(item.value)} />
            </View>
          )}
        />
      </KeyboardSpace>
    </>
  );
}

function Heading({ title }: { title: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Text variant="eyebrow" color={colors.marigoldText} style={styles.heading} accessibilityRole="header">
      {title.toUpperCase()}
    </Text>
  );
}

/** The church's time zone, chosen from a searchable list; picking one saves it and goes back. */
export function TimeZonePicker() {
  return (
    <AdminOnly>
      <Picker />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.paper },
    heading: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm },
    row: {
      minHeight: MIN_TARGET + 8,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      backgroundColor: colors.card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    label: { flex: 1 },
    pressed: { backgroundColor: colors.panel },
  }),
);
